import { describe, expect, it } from 'vitest';
import type { QueueJob } from '@/shared/types';
import { DEFAULT_SETTINGS } from '@/features/sheets/presets';
import { jobLabel } from '@/features/printer/queue';
import { NO_INK } from './ink';
import {
  applyJob,
  defaultSheetMs,
  learnSheetMs,
  remainingMs,
  runOutcome,
  sheetEntries,
  type PrintRun,
  type RunSheet,
} from './printRun';

const sheet = (over: Partial<RunSheet> = {}): RunSheet => ({
  sheetIndex: 0,
  cardIds: ['a', 'b', 'a'],
  entries: [],
  jobId: 5,
  state: 'queued',
  startedAt: null,
  finishedAt: null,
  coverage: NO_INK,
  ...over,
});
const job = (over: Partial<QueueJob> = {}): QueueJob => ({
  id: 5,
  name: 'pokemon-cards-fronts-sheet-1',
  state: 'pending',
  reasons: [],
  sheetsCompleted: 0,
  createdAt: 100,
  processingAt: null,
  completedAt: null,
  ...over,
});
const run = (sheets: RunSheet[]): PrintRun => ({
  id: 1,
  mode: 'fronts',
  label: 'Fronts',
  printer: 'P',
  printerLabel: 'P',
  settings: DEFAULT_SETTINGS,
  snapshot: { id: 1, key: 'k', entries: [], hasBack: true, cardsDir: null },
  sheets,
  createdAt: 0,
  finishedAt: null,
  paused: false,
  inkBefore: null,
});

describe('print runs', () => {
  it('follows a sheet through the queue using the printer’s own times', () => {
    const s = sheet();
    expect(applyJob(s, job(), 1000)).toBe(s);
    const printing = applyJob(s, job({ state: 'processing', processingAt: 200 }), 1000);
    expect(printing).toMatchObject({ state: 'printing', startedAt: 200_000, finishedAt: null });
    const done = applyJob(printing, job({ state: 'completed', processingAt: 200, completedAt: 230 }), 1000);
    expect(done).toMatchObject({ state: 'done', startedAt: 200_000, finishedAt: 230_000 });
    expect(applyJob(s, job({ state: 'pending-held' }), 0).state).toBe('held');
    expect(applyJob(s, job({ state: 'aborted' }), 0).state).toBe('failed');
  });

  it('counts the cards on a sheet', () => {
    expect(sheetEntries(['a', 'b', 'a'])).toEqual([
      { cardId: 'a', quantity: 2 },
      { cardId: 'b', quantity: 1 },
    ]);
  });

  it('is completed only when every sheet came out', () => {
    expect(runOutcome(run([sheet({ state: 'done' }), sheet({ state: 'done' })]))).toBe('completed');
    expect(runOutcome(run([sheet({ state: 'done' }), sheet({ state: 'canceled' })]))).toBe('canceled');
    expect(runOutcome(run([sheet({ state: 'failed' }), sheet({ state: 'canceled' })]))).toBe('failed');
  });

  it('learns how long a sheet takes and ignores outliers', () => {
    expect(learnSheetMs(undefined, 30_000)).toBe(30_000);
    expect(learnSheetMs(30_000, 40_000)).toBe(34_000);
    expect(learnSheetMs(30_000, 500)).toBe(30_000);
    expect(learnSheetMs(30_000, 200_000)).toBe(30_000);
  });

  it('guesses longer times for bigger paper and High quality', () => {
    const small = defaultSheetMs({ ...DEFAULT_SETTINGS, paperPresetId: 'photo-4x6-2up', printerQuality: 'Normal' });
    const big = defaultSheetMs({ ...DEFAULT_SETTINGS, paperPresetId: 'a4-9up', printerQuality: 'Normal' });
    const high = defaultSheetMs({ ...DEFAULT_SETTINGS, paperPresetId: 'photo-4x6-2up', printerQuality: 'High' });
    expect(big).toBeGreaterThan(small);
    expect(high).toBeGreaterThan(small);
  });

  it('adds up the time left for the current and waiting sheets', () => {
    const r = run([sheet({ state: 'done' }), sheet({ state: 'printing', startedAt: 0 }), sheet({ state: 'queued' })]);
    expect(remainingMs(r, 30_000, 10_000)).toBe(20_000 + 30_000);
  });

  it('labels one sheet of a run', () => {
    expect(jobLabel('pokemon-cards-fronts-sheet-2', 7)).toBe('Fronts · sheet 2');
    expect(jobLabel('pokemon-cards-backs', 7)).toBe('Backs');
  });
});

describe('batch after the backs come out', () => {
  it('completes the batch even though the backs were sent as their own snapshot', async () => {
    const { batchReducer } = await import('./batch.store');
    const fronts = { id: 1, key: 'k', entries: [{ cardId: 'a', quantity: 2 }], hasBack: true, cardsDir: null };
    const backs = { ...fronts, id: 2 };
    let state = batchReducer(
      { stage: 'idle', batch: null, pending: null, printedCount: 0 },
      { type: 'submitted', mode: 'fronts', outcome: 'tracking', snapshot: fronts }
    );
    state = batchReducer(state, {
      type: 'jobFinished',
      batchId: 1,
      mode: 'fronts',
      outcome: 'completed',
      printedCount: 2,
    });
    expect(state.stage).toBe('fronts-done');
    state = batchReducer(state, { type: 'submitted', mode: 'backs', outcome: 'tracking', snapshot: backs });
    state = batchReducer(state, {
      type: 'jobFinished',
      batchId: 2,
      mode: 'backs',
      outcome: 'completed',
      printedCount: 2,
    });
    expect(state).toMatchObject({ stage: 'complete', printedCount: 2 });
  });
});

describe('strip groups', () => {
  it('shows the backs to come while the fronts print, and the fronts done while the backs print', async () => {
    const { stripGroups } = await import('./printRun');
    const fronts = run([sheet({ state: 'printing' }), sheet({ sheetIndex: 1 })]);
    const groups = stripGroups(fronts);
    expect(groups.map((g) => [g.side, g.live])).toEqual([
      ['fronts', true],
      ['backs', false],
    ]);
    expect(groups[1].sheets.every((s) => s.upcoming && s.state === 'queued')).toBe(true);
    const backs = stripGroups({ ...fronts, mode: 'backs' });
    expect(backs.map((g) => g.side)).toEqual(['fronts', 'backs']);
    expect(backs[0].sheets.every((s) => s.state === 'done')).toBe(true);
    expect(stripGroups({ ...fronts, snapshot: { ...fronts.snapshot, hasBack: false } })).toHaveLength(1);
  });
});

it('distinguishes a stopped job from a printing job and preserves unknown timing', () => {
  expect(applyJob(sheet(), job({ state: 'processing-stopped' }), 400_000).state).toBe('stopped');
  expect(applyJob(sheet(), job({ state: 'completed', completedAt: 230 }), 400_000)).toMatchObject({
    startedAt: null,
    finishedAt: 230_000,
  });
});

it('keeps dialog-printed duplex fronts pending until explicitly confirmed', async () => {
  const { batchReducer } = await import('./batch.store');
  const snapshot = run([]).snapshot;
  const state = batchReducer(
    { stage: 'idle', batch: null, pending: null, printedCount: 0 },
    { type: 'submitted', mode: 'fronts', outcome: 'dialog', snapshot }
  );
  expect(state.stage).toBe('confirm');
  expect(batchReducer(state, { type: 'confirmed', printedCount: 0 }).stage).toBe('fronts-done');
});

it('retries only unresolved original sheets in front-pass order', async () => {
  const { batchReducer, remainingBackSheets } = await import('./batch.store');
  const snapshot = {
    ...run([]).snapshot,
    plan: {
      sheets: [0, 1, 2].map((sheetIndex) => ({ sheetIndex, cardIds: [String(sheetIndex)] })),
      settings: DEFAULT_SETTINGS,
      target: null,
      backUrl: 'back.png',
    },
  };
  let state = batchReducer(
    { stage: 'fronts-done', batch: snapshot, pending: null, printedCount: 0 },
    { type: 'submitted', mode: 'backs', outcome: 'tracking', snapshot: { ...snapshot, id: 2 } }
  );
  state = batchReducer(state, {
    type: 'jobFinished',
    batchId: 2,
    mode: 'backs',
    outcome: 'failed',
    printedCount: 1,
    completedSheetIndices: [1],
  });
  expect(remainingBackSheets(state).map((s) => s.sheetIndex)).toEqual([0, 2]);
});
