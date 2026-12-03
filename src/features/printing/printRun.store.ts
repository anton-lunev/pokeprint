import { toast } from 'sonner';
import { z } from 'zod';
import type { PrinterStatus, PrintQueue } from '@/shared/types';
import { createStore } from '@/shared/store';
import { readStorage, writeStorage } from '@/shared/storage';
import { parseJson, queueEntrySchema } from '@/shared/schemas';
import { plural } from '@/shared/format';
import { settingsSchema } from '@/features/workspace/storedState';
import { countCards, renameEntries } from '@/features/workspace/workspace.store';
import { addPrinted, undoPrinted, type HistoryUndo } from '@/features/history/history.store';
import { libraryStore } from '@/features/library/library.store';
import { logUsage } from '@/features/stats/usage.store';
import {
  batchSnapshotSchema,
  batchStore,
  dispatchBatch,
  isPrinting,
  renameInSnapshot,
  type JobOutcome,
} from './batch.store';
import { estimateInkUse, learnTanks, sumCoverage } from './ink';
import { inkHistoryStore } from './inkData.store';
import {
  applyJob,
  defaultSheetMs,
  finishesCards,
  isRunFinished,
  isSheetFinal,
  learnSheetMs,
  runOutcome,
  sheetDuration,
  timingKey,
  type PrintRun,
  type RunSheet,
} from './printRun';
import { notify } from './notify';

/** A finished run, listed under Recent in the queue tab. */
export interface RecentRun {
  id: number;
  label: string;
  sheets: number;
  outcome: JobOutcome;
  finishedAt: number;
}

export interface RunState {
  /** The run being printed, or the last one until it is dismissed or another starts. */
  current: PrintRun | null;
  recent: RecentRun[];
}

const RUN_KEY = 'pokeprint.run';

const cmykSchema = z.object({ c: z.number(), m: z.number(), y: z.number(), k: z.number() });
const runSchema = z.object({
  id: z.number(),
  mode: z.enum(['fronts', 'backs', 'calibration']),
  label: z.string(),
  printer: z.string(),
  printerLabel: z.string(),
  settings: settingsSchema,
  snapshot: batchSnapshotSchema,
  sheets: z.array(
    z.object({
      sheetIndex: z.number(),
      cardIds: z.array(z.string()),
      entries: z.array(queueEntrySchema),
      jobId: z.number().nullable(),
      state: z.enum(['sending', 'queued', 'held', 'printing', 'stopped', 'done', 'failed', 'canceled']),
      startedAt: z.number().nullable(),
      finishedAt: z.number().nullable(),
      coverage: cmykSchema,
    })
  ),
  createdAt: z.number(),
  finishedAt: z.number().nullable(),
  paused: z.boolean(),
  inkBefore: z.array(z.number()).nullable(),
  refeed: z.boolean().optional(),
  cancelRequested: z.boolean().optional(),
}) satisfies z.ZodType<PrintRun>;

/** A saved run; sheets that were still being sent when the app closed never reached the printer. */
function loadRun(): PrintRun | null {
  const run = parseJson(readStorage(RUN_KEY) ?? 'null', runSchema.nullable());
  if (!run) return null;
  const runFinished = run.finishedAt !== null;
  return {
    ...run,
    sheets: run.sheets.map((sheet) => {
      if (sheet.jobId !== null) return sheet;
      if (isSheetFinal(sheet) && (sheet.state !== 'done' || runFinished)) return sheet;
      return { ...sheet, state: sheet.state === 'sending' ? 'canceled' : 'failed', finishedAt: Date.now() };
    }),
  };
}

export const runStore = createStore<RunState>(
  { current: loadRun(), recent: [] },
  {
    onChange: (next, prev) => {
      if (next.current !== prev.current) writeStorage(RUN_KEY, JSON.stringify(next.current));
    },
  }
);

// ── Learned time per sheet ───────────────────────────────────────────────────

const TIMING_KEY = 'pokeprint.sheetTiming';

/** How long a sheet takes, per printer, paper, quality and media, learned from timed sheets. */
export const sheetTimingStore = createStore<Record<string, number>>(
  parseJson(readStorage(TIMING_KEY) ?? '{}', z.record(z.string(), z.number())) ?? {},
  { onChange: (value) => writeStorage(TIMING_KEY, JSON.stringify(value)) }
);

/** Expected time for one sheet of this run (ms). */
export function expectedSheetMs(run: PrintRun, timings: Record<string, number>): number {
  return timings[timingKey(run.printer, run.settings)] ?? defaultSheetMs(run.settings);
}

// ── Updating the run ─────────────────────────────────────────────────────────

/** History records replaced while this session marked a run's sheets printed, for its Undo. */
const undoByRun = new Map<number, HistoryUndo>();
const misses = new Map<number, number>();

export function startRun(run: PrintRun): void {
  misses.clear();
  runStore.set((prev) => ({ ...prev, current: run }));
}

/** Changes one sheet of the current run (if it is still the run `runId`). */
export function updateSheet(runId: number, sheetIndex: number, change: (sheet: RunSheet) => RunSheet): void {
  const run = runStore.get().current;
  if (!run || run.id !== runId || run.finishedAt !== null) return;
  updateRun(
    run,
    run.sheets.map((sheet) => (sheet.sheetIndex === sheetIndex ? change(sheet) : sheet))
  );
}

function updateRun(run: PrintRun, sheets: RunSheet[], status?: PrinterStatus): void {
  const now = Date.now();
  const next: PrintRun = { ...run, sheets };
  if (isRunFinished(next)) next.finishedAt = now;
  if (next.finishedAt === null && sheets.every((sheet, i) => sheet === run.sheets[i])) return;
  runStore.set((prev) => ({ ...prev, current: next }));
  for (const [i, sheet] of sheets.entries()) {
    if (sheet.state === 'done' && run.sheets[i].state !== 'done') onSheetDone(next, sheet);
  }
  if (next.finishedAt !== null) onRunFinished(next, status);
}

export function setCancelRequested(runId: number, cancelRequested: boolean): void {
  runStore.set((prev) =>
    prev.current?.id === runId && prev.current.finishedAt === null
      ? { ...prev, current: { ...prev.current, cancelRequested } }
      : prev
  );
}

/** Close out a removed queue after the user has checked the output. */
export function reconcileRemovedRun(runId: number): void {
  const run = runStore.get().current;
  if (run?.id !== runId || run.finishedAt !== null) return;
  updateRun(
    run,
    run.sheets.map((s) => (isSheetFinal(s) ? s : { ...s, state: 'failed', finishedAt: Date.now() }))
  );
}

export function setRunPaused(runId: number, paused: boolean): void {
  runStore.set((prev) =>
    prev.current?.id === runId && prev.current.paused !== paused
      ? { ...prev, current: { ...prev.current, paused } }
      : prev
  );
}

/** Closes the print view's finished run. */
export function dismissRun(): void {
  runStore.set((prev) => (prev.current && prev.current.finishedAt !== null ? { ...prev, current: null } : prev));
}

export function renameInRun(oldId: string, newId: string): void {
  runStore.set((prev) => {
    const run = prev.current;
    if (!run) return prev;
    return {
      ...prev,
      current: {
        ...run,
        snapshot: renameInSnapshot(run.snapshot, oldId, newId),
        sheets: run.sheets.map((s) => ({
          ...s,
          cardIds: s.cardIds.map((id) => (id === oldId ? newId : id)),
          entries: renameEntries(s.entries, oldId, newId),
        })),
      },
    };
  });
}

/** The printer and job ids the poller should follow for the current run. */
export interface FollowedJobs {
  runId: number;
  printer: string;
  ids: number[];
}

export function followedJobs(): FollowedJobs | null {
  const run = runStore.get().current;
  if (!run || run.finishedAt !== null) return null;
  const ids = run.sheets.flatMap((s) => (s.jobId !== null && !isSheetFinal(s) ? [s.jobId] : []));
  return { runId: run.id, printer: run.printer, ids };
}

export function runActive(): boolean {
  return followedJobs() !== null;
}

/** Apply only jobs that this poll requested for the current run. */
export function syncRun(queue: PrintQueue, followed: FollowedJobs): void {
  const run = runStore.get().current;
  if (
    !run ||
    run.id !== followed.runId ||
    run.finishedAt !== null ||
    queue.status.name !== run.printer ||
    followed.printer !== run.printer
  )
    return;
  const ids = new Set(followed.ids);
  const errors = new Set(queue.watchErrors);
  const now = Date.now();
  const sheets = run.sheets.map((sheet) => {
    if (sheet.jobId === null || isSheetFinal(sheet) || !ids.has(sheet.jobId)) return sheet;
    const job = queue.watched.find((j) => j.id === sheet.jobId) ?? queue.jobs.find((j) => j.id === sheet.jobId);
    if (job) {
      misses.delete(sheet.jobId);
      return applyJob(sheet, job, now);
    }
    if (errors.has(sheet.jobId)) return sheet;
    // A successful lookup that no longer knows the job needs several polls before it is treated as lost.
    const count = (misses.get(sheet.jobId) ?? 0) + 1;
    misses.set(sheet.jobId, count);
    if (count < 3) return sheet;
    return { ...sheet, state: 'failed' as const, finishedAt: now };
  });
  updateRun(run, sheets, queue.status);
}

function onSheetDone(run: PrintRun, sheet: RunSheet): void {
  if (sheet.startedAt !== null && sheet.finishedAt !== null) {
    const key = timingKey(run.printer, run.settings);
    sheetTimingStore.set((prev) => {
      const learned = learnSheetMs(prev[key], sheetDuration(sheet));
      return learned === undefined || learned === prev[key] ? prev : { ...prev, [key]: learned };
    });
  }
  // Cards count as printed as soon as the sheet that finishes them comes out.
  if (!finishesCards(run) || run.snapshot.cardsDir !== libraryStore.get().cardsDir) return;
  const before = addPrinted(sheet.entries);
  undoByRun.set(run.id, { ...before, ...undoByRun.get(run.id) });
}

function onRunFinished(run: PrintRun, status?: PrinterStatus): void {
  misses.clear();
  const outcome = runOutcome(run);
  const done = run.sheets.filter((s) => s.state === 'done');
  const printedCards = finishesCards(run) ? countCards(done.flatMap((s) => s.entries)) : 0;

  if (run.mode !== 'calibration') {
    dispatchBatch({
      type: 'jobFinished',
      batchId: run.snapshot.id,
      mode: run.mode,
      outcome,
      printedCount: printedCards,
      completedSheetIndices: done.map((sheet) => sheet.sheetIndex),
    });
  }

  runStore.set((prev) => ({
    ...prev,
    recent: [
      { id: run.id, label: run.label, sheets: done.length, outcome, finishedAt: run.finishedAt ?? Date.now() },
      ...prev.recent,
    ].slice(0, 5),
  }));

  recordRunUsage(run, done, printedCards, status);
  announce(run, outcome, done.length, printedCards);
}

/** Usage numbers and what the ink really used. */
function recordRunUsage(run: PrintRun, done: readonly RunSheet[], printedCards: number, status?: PrinterStatus): void {
  const coverage = sumCoverage(done.map((s) => s.coverage));
  const history = inkHistoryStore.get()[run.printer];
  const ink = status?.ink ?? [];
  const durations = done.map(sheetDuration).filter((ms) => ms > 0);
  logUsage({
    at: run.finishedAt ?? Date.now(),
    printer: run.printer,
    paperPresetId: run.settings.paperPresetId,
    mode: run.mode,
    sheets: done.length,
    cards: printedCards,
    physicalSheets: (run.refeed ?? run.mode === 'backs') ? 0 : done.length,
    timedSides: durations.length,
    ms: durations.reduce((sum, ms) => sum + ms, 0),
    ink: Object.fromEntries(estimateInkUse(ink, coverage, history).map((u) => [u.name, Math.round(u.use * 10) / 10])),
  });
  if (run.inkBefore && run.inkBefore.length === ink.length && done.length > 0) {
    const learned = learnTanks(
      history,
      ink.map((t) => t.name),
      run.inkBefore,
      ink.map((t) => t.level),
      coverage
    );
    inkHistoryStore.set((prev) => ({ ...prev, [run.printer]: learned }));
  }
}

/** Tells the user how the run ended: a toast here, and a notification when the app is in the background. */
function announce(run: PrintRun, outcome: JobOutcome, doneSheets: number, printedCards: number): void {
  const undo = undoByRun.get(run.id);
  undoByRun.delete(run.id);
  const action = undo ? { label: 'Undo', onClick: () => undoPrinted(undo) } : undefined;
  const marked = printedCards > 0 ? { description: `Marked ${plural(printedCards, 'card')} as printed`, action } : {};
  const total = run.sheets.length;

  if (outcome === 'canceled') {
    toast(`${run.label} cancelled`, {
      ...marked,
      description: [doneSheets > 0 ? `${doneSheets} of ${total} sheets printed` : null, marked.description]
        .filter(Boolean)
        .join(' · '),
    });
    return;
  }
  if (outcome === 'failed') {
    toast.error(`${run.label} could not be printed`, {
      ...marked,
      description: `${doneSheets} of ${total} sheets came out. Check the printer.`,
    });
    notify(`${run.label} could not be printed`, 'Check the printer.');
    return;
  }
  if (run.mode === 'fronts' && run.snapshot.hasBack) {
    const description = 'Turn the sheets over and print the backs.';
    toast.success('Fronts finished printing', { description });
    notify('Fronts finished printing', description);
    return;
  }
  if (run.mode === 'calibration') {
    toast.success(`${run.label} finished printing`);
    notify(`${run.label} finished printing`);
    return;
  }
  toast.success(run.mode === 'backs' ? 'Backs finished printing' : 'Fronts finished printing', marked);
  notify(run.mode === 'backs' ? 'Backs finished printing' : 'Cards finished printing', 'Your cards are ready to cut.');
}

/** Restore the batch before settling sheets whose submissions were interrupted by reload. */
function restoreRunBatch(): void {
  const run = runStore.get().current;
  const batch = batchStore.get();
  const batchMode = run && run.mode !== 'calibration' ? run.mode : null;
  const isLiveBatchRun = batchMode !== null && run?.finishedAt === null;
  const matchesBatch = batchMode !== null && run?.id === batch.activeRunId;

  if (!matchesBatch && !isLiveBatchRun && isPrinting(batch.stage)) {
    if (batch.stage === 'backs-printing' && batch.batch) {
      batchStore.set({ ...batch, stage: 'fronts-done', activeRunId: undefined });
    } else {
      dispatchBatch({ type: 'reset' });
    }
  }
  if (!run) return;
  if (batchMode && run.finishedAt === null && !matchesBatch) {
    dispatchBatch({ type: 'submitted', mode: batchMode, outcome: 'tracking', snapshot: run.snapshot });
  } else if (batchMode && run.finishedAt !== null && matchesBatch) {
    dispatchBatch({
      type: 'jobFinished',
      batchId: run.id,
      mode: batchMode,
      outcome: runOutcome(run),
      printedCount: countCards(run.snapshot.entries),
      completedSheetIndices: run.sheets.filter((s) => s.state === 'done').map((s) => s.sheetIndex),
    });
  }
  if (run.finishedAt === null) {
    updateRun(run, run.sheets);
    writeStorage(RUN_KEY, JSON.stringify(runStore.get().current));
  }
}

restoreRunBatch();
