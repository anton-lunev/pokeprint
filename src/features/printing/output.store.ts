import { toast } from 'sonner';
import type { CardAsset, PaperMargins, PdfExportMode, PrintSettings, SheetPlan } from '@/shared/types';
import { cancelPrintJob, holdPrintJob, sendPrintJob, withPrinterOperation } from '@/features/printer/api';
import { desktop } from '@/shared/desktop';
import { errorMessage, plural } from '@/shared/format';
import { jobLabel, parseJobId } from '@/features/printer/queue';
import { batchStore, dispatchBatch, remainingBackSheets, type BatchSnapshot, type SubmitOutcome } from './batch.store';
import { getWorkspace, type Workspace } from '@/features/workspace/workspace';
import {
  freezePrintTarget,
  resolveDirectPrint,
  restorePrintTarget,
  type DirectPrintTarget,
} from '@/features/printer/printer';
import { getPaperPreset } from '@/features/sheets/presets';
import { outputTrimProblems, PAGE_MARGINS, targetMargins } from '@/features/sheets/printableArea';
import { fetchImageBytes, folderBoundImageUrl, prepareCardImageBytes } from './imageProcessing';
import { openQueueWindow, pollNow, queueStore } from '@/features/printer/printQueue.store';
import { createStore } from '@/shared/store';
import { splitPdfPages } from './pdfSplit';
import { NO_INK } from './ink';
import { coverageStore } from './inkData.store';
import { sheetInkCoverage } from './inkEstimate';
import { isSheetFinal, sheetEntries, type PrintRun, type RunMode, type RunSheet } from './printRun';
import {
  reconcileRemovedRun,
  runActive,
  runStore,
  setCancelRequested,
  setRunPaused,
  startRun,
  updateSheet,
} from './printRun.store';
import { showPrintStage } from './printStage.store';

type OutputAction = 'print' | 'export';

interface OutputState {
  /** Which output is being made, e.g. "fronts-print"; one at a time. */
  busy: string | null;
  /** Shown while a PDF is on its way to the printer. */
  sendingLabel: string | null;
}

export const outputStore = createStore<OutputState>({ busy: null, sendingLabel: null });

let releasePrintDialog: (() => void) | undefined;

/** Opens the browser's print dialog for a PDF without leaving the page. */
function printPdf(blob: Blob): void {
  releasePrintDialog?.();
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  let started: ReturnType<typeof setTimeout> | undefined;
  // Some built-in PDF viewers don't forward afterprint. Release on confirmation,
  // navigation or timeout in those browsers.
  const timeout = setTimeout(() => release(), 10 * 60_000);
  const finalize = () => {
    if (batchStore.get().stage !== 'confirm') release();
  };
  const unsubscribe = batchStore.subscribe(finalize);
  const release = () => {
    if (releasePrintDialog !== release) return;
    clearTimeout(timeout);
    clearTimeout(started);
    frame.onload = null;
    window.removeEventListener('afterprint', release);
    window.removeEventListener('pagehide', release);
    unsubscribe();
    frame.remove();
    URL.revokeObjectURL(url);
    releasePrintDialog = undefined;
  };
  releasePrintDialog = release;
  window.addEventListener('afterprint', release, { once: true });
  window.addEventListener('pagehide', release, { once: true });
  frame.onload = () => {
    frame.onload = null;
    started = setTimeout(() => {
      try {
        const target = frame.contentWindow;
        if (!target) throw new Error('Print frame unavailable');
        try {
          target.addEventListener('afterprint', release, { once: true });
        } catch {
          // The built-in PDF viewer may have an isolated document.
        }
        target.focus();
        target.print();
      } catch {
        if (!window.open(url, '_blank')) {
          release();
          toast.error('Could not open the browser print dialog.');
        }
      }
    }, 250);
  };
  frame.src = url;
  document.body.appendChild(frame);
}

/** Saves a PDF: a Save dialog in the desktop app, a download in a browser. */
async function savePdf(blob: Blob, filename: string): Promise<void> {
  if (desktop) {
    let saved: string | null;
    try {
      saved = await desktop.savePdf(new Uint8Array(await blob.arrayBuffer()), filename);
    } catch (err) {
      toast.error('Could not save the PDF', { description: errorMessage(err) });
      return;
    }
    if (!saved) return;
    toast.success('PDF saved', {
      description: saved.split('/').pop(),
      action: { label: 'Show in Finder', onClick: () => void desktop?.revealSavedFile(saved) },
    });
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  toast.success('PDF downloaded', { description: filename });
}

const EXPORT_LABELS: Record<PdfExportMode, string> = {
  duplex: 'fronts and backs',
  fronts: 'fronts',
  backs: 'backs',
};

/** E.g. "PokéPrint – 6 cards – fronts and backs – 2026-11-29.pdf". */
function exportFilename(mode: PdfExportMode, cardCount: number): string {
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  return `PokéPrint – ${plural(cardCount, 'card')} – ${EXPORT_LABELS[mode]} – ${date}.pdf`;
}

/** Opens the PDF in Preview (desktop) or the print dialog (browser); false if that failed. */
async function openFallback(blob: Blob, filename: string): Promise<boolean> {
  if (!desktop) {
    printPdf(blob);
    return true;
  }
  try {
    await desktop.openPdf(new Uint8Array(await blob.arrayBuffer()), filename);
    return true;
  } catch (err) {
    toast.error('Could not open the PDF', { description: errorMessage(err) });
    return false;
  }
}

type RunResult = SubmitOutcome | 'exported' | false;

let nextBatchId = Date.now();

function snapshotNow(ws: Workspace, directTarget: DirectPrintTarget | null): BatchSnapshot {
  return {
    id: ++nextBatchId,
    key: ws.batchKey,
    entries: ws.liveQueue.map((q) => ({ ...q })),
    hasBack: ws.back !== null,
    cardsDir: ws.cardsDir,
    plan: {
      sheets: ws.sheets.map((sheet) => ({ ...sheet, cardIds: [...sheet.cardIds] })),
      settings: { ...ws.settings },
      target: directTarget && freezePrintTarget(directTarget),
      backUrl: ws.back?.url ?? null,
    },
  };
}

interface PrintJobPlan {
  mode: RunMode;
  sheets: SheetPlan[];
  snapshot: BatchSnapshot;
  settings: PrintSettings;
  directTarget: DirectPrintTarget | null;
  cardsById: Record<string, CardAsset>;
  back: CardAsset | null;
  refeed?: boolean;
}

/** The run's sheets, each with the cards it finishes and the ink it should take. */
function runSheets(plan: PrintJobPlan): RunSheet[] {
  const { settings, cardsById, back } = plan;
  const coverage = coverageStore.get();
  const isCalibration = plan.mode === 'calibration';
  const inkSide = plan.mode === 'backs' ? 'back' : 'front';
  return plan.sheets.map((sheet) => ({
    sheetIndex: sheet.sheetIndex,
    cardIds: sheet.cardIds,
    entries: isCalibration ? [] : sheetEntries(sheet.cardIds),
    jobId: null,
    state: 'sending',
    startedAt: null,
    finishedAt: null,
    coverage: isCalibration ? NO_INK : sheetInkCoverage(sheet.cardIds, inkSide, settings, cardsById, back, coverage),
  }));
}

async function sendSheets(
  runId: number,
  printer: string,
  name: string,
  options: Record<string, string>,
  pages: Uint8Array[]
) {
  let sent = 0;
  for (const [i, page] of pages.entries()) {
    const result = await withPrinterOperation(async () => {
      const run = runStore.get().current;
      const sheet = run?.id === runId && run.finishedAt === null ? run.sheets[i] : undefined;
      if (!run || run.cancelRequested || sheet?.state !== 'sending') return 'skipped' as const;
      try {
        const jobId = parseJobId(
          await sendPrintJob(new Blob([page as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), {
            printer,
            title: `${name}-sheet-${sheet.sheetIndex + 1}`,
            options,
            hold: run.paused,
          })
        );
        if (!jobId) throw new Error('The printer did not return a job ID. Check the output tray before retrying.');
        updateSheet(runId, sheet.sheetIndex, (s) => ({ ...s, jobId, state: run.paused ? 'held' : 'queued' }));
        return 'sent' as const;
      } catch (error) {
        // Stop submitting after a failure, so a retry can use the same feed order.
        const finishedAt = Date.now();
        runStore.get().current?.sheets.forEach((s) => {
          if (s.state === 'sending') updateSheet(runId, s.sheetIndex, (x) => ({ ...x, state: 'failed', finishedAt }));
        });
        return { error };
      }
    });
    if (result === 'skipped') continue;
    if (result !== 'sent') return { sent, error: result.error };
    if (++sent === 1) pollNow();
  }
  return { sent, error: null };
}

/**
 * `name` is the print job's name (e.g. "pokemon-cards-fronts"); its label comes from it, and so does
 * the file name unless `exportName` gives one. `onOutcome` hears how the print left the app as soon as
 * that is known (before all sheets are sent).
 */
async function run(
  key: string,
  name: string,
  action: OutputAction,
  make: () => Promise<Uint8Array>,
  plan: PrintJobPlan,
  { exportName, onOutcome }: { exportName?: string; onOutcome?: (outcome: SubmitOutcome) => void } = {}
): Promise<RunResult> {
  const filename = exportName ?? `${name}.pdf`;
  const label = jobLabel(name, 0);
  // One output at a time, whoever asks (buttons, the app menu).
  if (outputBlocked(action)) return false;
  const { directTarget, settings } = plan;
  outputStore.set({
    busy: key,
    sendingLabel: action === 'print' && directTarget ? `${label} · ${plural(plan.sheets.length, 'sheet')}` : null,
  });
  try {
    let bytes: Uint8Array;
    try {
      bytes = await make();
    } catch (err) {
      toast.error('Could not create the PDF', { description: errorMessage(err) });
      return false;
    }
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });

    if (action === 'export') {
      await savePdf(blob, filename);
      return 'exported';
    }
    if (!directTarget) {
      if (!(await openFallback(blob, filename))) return false;
      onOutcome?.('dialog');
      return 'dialog';
    }

    let pages: Uint8Array[];
    try {
      pages = await splitPdfPages(bytes);
    } catch (err) {
      toast.error('Could not create the PDF', { description: errorMessage(err) });
      return false;
    }
    const printer = directTarget.printer.name;
    const status = queueStore.get().printQueue?.status;
    if (pages.length !== plan.sheets.length) {
      toast.error('The PDF page count does not match the print plan.');
      return false;
    }
    const runId = plan.snapshot.id;
    startRun({
      id: runId,
      mode: plan.mode,
      label,
      printer,
      printerLabel: directTarget.displayName,
      settings,
      snapshot: plan.snapshot,
      sheets: runSheets(plan),
      createdAt: Date.now(),
      finishedAt: null,
      paused: false,
      refeed: plan.refeed,
      inkBefore: status?.name === printer ? status.ink.map((i) => i.level) : null,
    });
    showPrintStage(true);
    onOutcome?.('tracking');
    const { sent, error } = await sendSheets(runId, printer, name, directTarget.options, pages);
    if (error) {
      toast.error(
        sent === 0
          ? 'Could not confirm submission to the printer'
          : `Only ${sent} of ${pages.length} sheets reached the printer`,
        {
          description: errorMessage(error),
        }
      );
    }
    pollNow();
    if (sent > 0 && settings.openQueueOnPrint) void openQueueWindow(true, printer);
    return 'tracking';
  } finally {
    outputStore.set({ busy: null, sendingLabel: null });
  }
}

/** The print buttons, menu and calibration tests all share this guard. */
function printAvailable(): boolean {
  if (runActive()) {
    toast('Wait for the current print run to finish.');
    return false;
  }
  if (batchStore.get().pending) {
    toast('Confirm the results of the previous print first.');
    return false;
  }
  return true;
}

function outputBlocked(action: OutputAction): boolean {
  return outputStore.get().busy !== null || (action === 'print' && !printAvailable());
}

function preflight(
  settings: PrintSettings,
  sheets: SheetPlan[],
  mode: PdfExportMode,
  margins: PaperMargins | null,
  action: OutputAction
): boolean {
  const clipped = outputTrimProblems(settings, sheets, mode, PAGE_MARGINS);
  if (clipped.length > 0) {
    toast.error('Cards extend outside the PDF page', {
      description: 'Reduce the gap, card size or back shift before printing or exporting.',
    });
    return false;
  }
  if (!margins || outputTrimProblems(settings, sheets, mode, margins).length === 0) return true;
  return window.confirm(
    `Card edges reach into your printer’s unprintable margins and may be clipped. ${action === 'print' ? 'Print' : 'Export'} anyway?`
  );
}

function verifyFrontPassTarget(ws: Workspace, snapshot: BatchSnapshot): DirectPrintTarget | null | undefined {
  const target = snapshot.plan?.target;
  if (target === null) {
    const plan = snapshot.plan!;
    const paper = getPaperPreset(plan.settings.paperPresetId);
    const flip = plan.settings.flipEdge === 'long' ? 'long' : 'short';
    return window.confirm(
      `Use the same printer, paper tray and ${paper.shortLabel.split(' ·')[0]} paper as the fronts. ` +
        `Feed the sheets in the order shown, turned over on the ${flip} edge, and print at 100% scale. Continue?`
    )
      ? null
      : undefined;
  }
  const current = target && restorePrintTarget(target, ws.queuePrinter);
  if (!current) {
    toast.error('The fronts printer or feed is unavailable', {
      description:
        'Select the printer used for the fronts and check that it still supports the original paper and tray.',
    });
    return undefined;
  }
  return current;
}

/** Prints a pass or exports the requested sides. Menu actions use this same entry point. */
export async function output(mode: PdfExportMode, action: OutputAction): Promise<void> {
  if (outputBlocked(action)) return;
  if (action === 'print' && mode === 'duplex') return;
  const ws = getWorkspace();
  if (ws.loading) {
    toast('Wait for the cards library to finish loading.');
    return;
  }
  const printMode = mode === 'backs' ? 'backs' : 'fronts';
  const batch = batchStore.get();
  const paired = action === 'print' && mode === 'backs' && batch.stage === 'fronts-done';
  if (action === 'print' && mode === 'backs' && batch.stage === 'complete') {
    toast('This batch is complete. Print new fronts to start another batch.');
    return;
  }

  let snapshot = snapshotNow(ws, ws.directTarget);
  let settings = snapshot.plan!.settings;
  let sheets = snapshot.plan!.sheets;
  let directTarget = ws.directTarget;
  if (paired) {
    const fronts = batch.batch;
    if (!fronts?.plan) {
      toast.error('The original fronts layout is unavailable. Reprint the fronts to start a new batch.');
      return;
    }
    if (fronts.cardsDir !== ws.cardsDir || fronts.plan.backUrl !== (ws.back?.url ?? null)) {
      toast.error('Open the original cards folder with its original back image before printing backs.');
      return;
    }
    sheets = remainingBackSheets(batch);
    settings = fronts.plan.settings;
    snapshot = { ...fronts, id: snapshot.id, entries: sheetEntries(sheets.flatMap((sheet) => sheet.cardIds)) };
    const verified = verifyFrontPassTarget(ws, fronts);
    if (verified === undefined) return;
    directTarget = verified;
    if (
      batch.completedBacks?.length &&
      !window.confirm(
        `Load only the remaining sheets, in this order: ${sheets.map((sheet) => sheet.sheetIndex + 1).join(', ')}. Print backs?`
      )
    )
      return;
  } else if (directTarget) {
    directTarget = { ...directTarget, options: snapshot.plan!.target!.options };
  }

  if (sheets.length === 0) {
    toast(`Select at least one card to ${action === 'export' ? 'export' : 'print'} ${EXPORT_LABELS[mode]}.`);
    return;
  }
  if (mode !== 'fronts' && !ws.back) {
    toast.error('No Back.png found in your cards folder.');
    return;
  }
  if (!paired && ws.liveQueue.length !== ws.selection.length) {
    toast.error('One or more selected card images are missing.');
    return;
  }
  const margins = targetMargins(
    directTarget ??
      resolveDirectPrint(ws.printers ?? [], { ...settings, directPrint: true }, getPaperPreset(settings.paperPresetId))
  );
  if (!preflight(settings, sheets, mode, margins, action)) return;

  await run(
    `${mode}-${action}`,
    `pokemon-cards-${mode}`,
    action,
    async () =>
      (await import('./pdfGenerator')).generatePrintPdf({
        mode,
        sheets,
        cardsById: ws.cardsById,
        backAsset: ws.back,
        settings,
        margins: margins ?? undefined,
        totalSheets: snapshot.plan?.sheets.length,
        prepareCardImage: async (asset, options) => {
          const { bytes, mimeType } = await fetchImageBytes(folderBoundImageUrl(asset, snapshot.cardsDir));
          return prepareCardImageBytes(bytes, mimeType, options);
        },
      }),
    {
      mode: printMode,
      sheets,
      snapshot,
      settings,
      directTarget,
      cardsById: ws.cardsById,
      back: ws.back,
      refeed: paired,
    },
    {
      exportName: action === 'export' ? exportFilename(mode, ws.cardCount) : undefined,
      onOutcome: (outcome) => dispatchBatch({ type: 'submitted', mode: printMode, outcome, snapshot }),
    }
  );
}

export function printTestSide(side: 'front' | 'back'): void {
  if (outputBlocked('print')) return;
  const ws = getWorkspace();
  const { settings, directTarget } = ws;
  const snapshot = snapshotNow(ws, directTarget);
  const slots = [{ sheetIndex: 0, cardIds: Array.from({ length: ws.slotsPerSheet }, (_, i) => String(i)) }];
  if (!preflight(settings, slots, side === 'front' ? 'fronts' : 'backs', targetMargins(directTarget), 'print')) return;
  void run(
    `cal-${side}`,
    `pokemon-cards-test-${side}`,
    'print',
    async () => (await import('./pdfGenerator')).generateCalibrationPdf(settings, side),
    {
      mode: 'calibration',
      sheets: [{ sheetIndex: 0, cardIds: [] }],
      snapshot,
      settings,
      directTarget,
      cardsById: {},
      back: null,
    }
  );
}

function controlRun(operation: (run: PrintRun) => Promise<void>) {
  const id = runStore.get().current?.id;
  return withPrinterOperation(async () => {
    const run = runStore.get().current;
    if (!run || run.id !== id || run.finishedAt !== null) return;
    try {
      await operation(run);
    } finally {
      pollNow();
    }
  });
}

function setWaitingSheetsHeld(held: boolean): Promise<void> {
  return controlRun(async (run) => {
    if (run.cancelRequested) return;
    setRunPaused(run.id, held);
    const from = held ? 'queued' : 'held';
    const to = held ? 'held' : 'queued';
    const jobs = run.sheets.filter((sheet) => sheet.state === from && sheet.jobId !== null);
    const results = await Promise.allSettled(
      jobs.map(async (sheet) => {
        await holdPrintJob(run.printer, sheet.jobId!, held);
        updateSheet(run.id, sheet.sheetIndex, (s) => (s.state === from ? { ...s, state: to } : s));
      })
    );
    const failure = results.find((r) => r.status === 'rejected');
    if (failure) {
      if (!held) setRunPaused(run.id, true);
      toast.error(held ? 'Could not pause every waiting sheet' : 'Could not resume printing', {
        description: errorMessage(failure.reason),
      });
    }
  });
}

export const pauseRun = () => setWaitingSheetsHeld(true);
export const resumeRun = () => setWaitingSheetsHeld(false);

export function cancelRun(): Promise<void> {
  return controlRun(async (run) => {
    setCancelRequested(run.id, true);
    const now = Date.now();
    for (const sheet of run.sheets) {
      if (sheet.state === 'sending')
        updateSheet(run.id, sheet.sheetIndex, (s) => ({ ...s, state: 'canceled', finishedAt: now }));
    }
    const live = run.sheets.filter((sheet) => sheet.jobId !== null && !isSheetFinal(sheet));
    // Sheets with IDs stay in the run until the queue reports their final states.
    const results = await Promise.allSettled(live.map((sheet) => cancelPrintJob(run.printer, sheet.jobId!)));
    const failure = results.find((r) => r.status === 'rejected');
    if (failure) {
      setCancelRequested(run.id, false);
      toast.error('Could not cancel every job', { description: errorMessage(failure.reason) });
    }
  });
}

export function settleRemovedQueue(): Promise<void> {
  return controlRun(async (run) => {
    const error = queueStore.get().runError;
    if (error?.runId !== run.id || !error.removed) return;
    if (!window.confirm('Check the output tray first. End this run and treat all unconfirmed sheets as unprinted?'))
      return;
    reconcileRemovedRun(run.id);
  });
}
