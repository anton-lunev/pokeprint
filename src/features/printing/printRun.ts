import type { JobState, PrintSettings, QueueEntry, QueueJob } from '@/shared/types';
import { getPaperPreset } from '@/features/sheets/presets';
import type { BatchSnapshot, JobOutcome } from './batch.store';
import type { Cmyk } from './ink';

/**
 * Where one sheet of a print run is. Each sheet goes to the printer as its own job, so the app
 * knows the moment it comes out.
 */
export type SheetState = 'sending' | 'queued' | 'held' | 'printing' | 'stopped' | 'done' | 'failed' | 'canceled';

export type RunMode = 'fronts' | 'backs' | 'calibration';

export interface RunSheet {
  /** The sheet's number in the batch, from 0. */
  sheetIndex: number;
  /** The front layout of the sheet (the backs mirror it). */
  cardIds: string[];
  /** The cards on this sheet and how many of each. */
  entries: QueueEntry[];
  jobId: number | null;
  state: SheetState;
  /** When the printer started on it (ms). */
  startedAt: number | null;
  /** When it came out, failed or was cancelled (ms). */
  finishedAt: number | null;
  /** Estimated ink it needs, in solid A4 pages per channel. */
  coverage: Cmyk;
}

/** One side of a batch going through the printer, sheet by sheet. */
export interface PrintRun {
  id: number;
  mode: RunMode;
  label: string;
  printer: string;
  printerLabel: string;
  /** The settings it was printed with, so the sheets can be drawn as printed. */
  settings: PrintSettings;
  snapshot: BatchSnapshot;
  sheets: RunSheet[];
  createdAt: number;
  finishedAt: number | null;
  /** The sheets still waiting are held back until resumed. */
  paused: boolean;
  /** Ink levels when it started, to learn how much a sheet uses. */
  inkBefore: number[] | null;
  /** True when this run re-feeds existing stock. */
  refeed?: boolean;
  cancelRequested?: boolean;
}

const FINAL_SHEET_STATES: ReadonlySet<SheetState> = new Set(['done', 'failed', 'canceled']);

export const isSheetFinal = (sheet: RunSheet) => FINAL_SHEET_STATES.has(sheet.state);

/** A run is over when every sheet came out, failed or was cancelled. */
export const isRunFinished = (run: PrintRun) => run.sheets.every(isSheetFinal);

const STATE_OF_JOB: Record<JobState, SheetState> = {
  pending: 'queued',
  'pending-held': 'held',
  processing: 'printing',
  'processing-stopped': 'stopped',
  completed: 'done',
  canceled: 'canceled',
  aborted: 'failed',
};

/** The sheet as the printer queue now reports its job; the same object when nothing changed. */
export function applyJob(sheet: RunSheet, job: QueueJob, now: number): RunSheet {
  const state = STATE_OF_JOB[job.state] ?? sheet.state;
  const startedAt = job.processingAt ? job.processingAt * 1000 : sheet.startedAt;
  const completedAt = job.completedAt ? job.completedAt * 1000 : now;
  const finishedAt = FINAL_SHEET_STATES.has(state) ? (sheet.finishedAt ?? completedAt) : null;
  if (state === sheet.state && startedAt === sheet.startedAt && finishedAt === sheet.finishedAt) return sheet;
  return { ...sheet, state, startedAt, finishedAt };
}

/** How the run went as a whole: completed only when every sheet came out. */
export function runOutcome(run: PrintRun): JobOutcome {
  if (run.sheets.every((s) => s.state === 'done')) return 'completed';
  if (run.sheets.some((s) => s.state === 'failed')) return 'failed';
  return 'canceled';
}

/** The side of the batch whose printing finishes a card: the backs, or the fronts when there are no backs. */
export function finishesCards(run: PrintRun): boolean {
  return run.mode === 'backs' || (run.mode === 'fronts' && !run.snapshot.hasBack);
}

/** Card counts per sheet, from the sheet's layout. */
export function sheetEntries(cardIds: readonly string[]): QueueEntry[] {
  const counts = new Map<string, number>();
  for (const id of cardIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].map(([cardId, quantity]) => ({ cardId, quantity }));
}

export function sheetDuration(sheet: RunSheet): number {
  if (sheet.startedAt === null || sheet.finishedAt === null) return 0;
  return Math.max(0, sheet.finishedAt - sheet.startedAt);
}

/** Which printing setup a sheet's print time depends on. */
export function timingKey(printer: string, settings: PrintSettings): string {
  return `${printer}|${settings.paperPresetId}|${settings.printerQuality}|${settings.printerMediaType}`;
}

/** A first guess at how long one sheet takes (ms), before any has been timed: bigger paper and High quality take longer. */
export function defaultSheetMs(settings: PrintSettings): number {
  const paper = getPaperPreset(settings.paperPresetId);
  const area = (paper.widthMm * paper.heightMm) / (101.6 * 152.4);
  const base = 25_000 + 15_000 * Math.max(0, area - 1);
  return Math.round(settings.printerQuality.toLowerCase() === 'high' ? base * 1.6 : base);
}

/** Folds a newly timed sheet into the running estimate, ignoring outliers such as a sheet that waited for paper. */
export function learnSheetMs(previous: number | undefined, measured: number): number | undefined {
  if (!(measured > 3_000 && measured < 15 * 60_000)) return previous;
  if (previous === undefined) return Math.round(measured);
  if (measured > previous * 3) return previous;
  return Math.round(previous * 0.6 + measured * 0.4);
}

/** Time left (ms) for the sheet printing now and the ones after it. */
export function remainingMs(run: PrintRun, sheetMs: number, now: number): number {
  let total = 0;
  for (const sheet of run.sheets) {
    if (isSheetFinal(sheet)) continue;
    if (sheet.state === 'printing' && sheet.startedAt !== null) {
      total += Math.max(sheetMs * 0.05, sheetMs - (now - sheet.startedAt));
    } else {
      total += sheetMs;
    }
  }
  return total;
}

/** E.g. "about 40 s", "about 3 min". */
export function formatDuration(ms: number): string {
  const secs = Math.max(1, Math.round(ms / 1000));
  if (secs < 60) return `about ${Math.ceil(secs / 5) * 5} s`;
  const mins = Math.round(secs / 60);
  return `about ${mins} min`;
}

/** Sheets out of sheets for a run still printing; null otherwise. */
export function runProgress(run: PrintRun | null): { label: string; done: number; total: number } | null {
  if (!run || run.finishedAt !== null) return null;
  return { label: run.label, done: run.sheets.filter(isSheetFinal).length, total: run.sheets.length };
}

/** One side's sheets in the strip under the print view. */
export interface StripGroup {
  side: 'fronts' | 'backs' | 'test';
  /** True for the side being printed now (or just printed). */
  live: boolean;
  /** For the other side: not printed yet ('upcoming') or already printed ('done'). */
  sheets: (RunSheet & { upcoming?: boolean })[];
}

/**
 * Both sides of a two-sided batch for the strip: while the fronts print, the backs still to come
 * follow them; while the backs print, the fronts (which had to finish first) come before them.
 */
export function stripGroups(run: PrintRun): StripGroup[] {
  if (run.mode === 'calibration') return [{ side: 'test', live: true, sheets: run.sheets }];
  const live: StripGroup = { side: run.mode, live: true, sheets: run.sheets };
  const blank = (s: RunSheet): RunSheet => ({ ...s, jobId: null, startedAt: null, finishedAt: null });
  if (run.mode === 'fronts') {
    if (!run.snapshot.hasBack) return [live];
    return [
      live,
      { side: 'backs', live: false, sheets: run.sheets.map((s) => ({ ...blank(s), state: 'queued', upcoming: true })) },
    ];
  }
  if (!run.snapshot.hasBack || run.refeed === false) return [live];
  const fronts: RunSheet[] =
    run.snapshot.plan?.sheets.map((sheet) => ({
      ...sheet,
      entries: sheetEntries(sheet.cardIds),
      state: 'done',
      jobId: null,
      startedAt: null,
      finishedAt: null,
      coverage: { c: 0, m: 0, y: 0, k: 0 },
    })) ?? run.sheets.map((s) => ({ ...blank(s), state: 'done' }));
  return [{ side: 'fronts', live: false, sheets: fronts }, live];
}
