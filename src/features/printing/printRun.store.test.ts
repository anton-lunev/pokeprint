import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@/features/sheets/presets';
import { NO_INK } from './ink';
import type { PrintRun } from './printRun';

const storage = vi.hoisted(() => new Map<string, string>());
vi.mock('@/shared/storage', () => ({
  readStorage: (key: string) => storage.get(key) ?? null,
  writeStorage: (key: string, value: string) => storage.set(key, value),
}));
vi.mock('./notify', () => ({ notify: vi.fn<typeof import('./notify').notify>() }));

function savedRun(overrides: Partial<PrintRun> = {}): PrintRun {
  return {
    id: 100,
    mode: 'fronts',
    label: 'Fronts',
    printer: 'P',
    printerLabel: 'P',
    settings: DEFAULT_SETTINGS,
    snapshot: { id: 100, key: '', entries: [], hasBack: true, cardsDir: '/cards' },
    sheets: [
      {
        sheetIndex: 0,
        cardIds: ['a'],
        entries: [],
        jobId: null,
        state: 'sending',
        startedAt: null,
        finishedAt: null,
        coverage: NO_INK,
      },
    ],
    createdAt: 123,
    finishedAt: null,
    paused: false,
    inkBefore: null,
    ...overrides,
  };
}

beforeEach(() => {
  storage.clear();
  vi.resetModules();
});

it('finalizes an all-sending run restored from disk', async () => {
  storage.set('pokeprint.run', JSON.stringify(savedRun()));
  const { runStore } = await import('./printRun.store');
  const { batchStore } = await import('./batch.store');
  expect(runStore.get().current).toMatchObject({
    finishedAt: expect.any(Number),
    sheets: [{ state: 'canceled' }],
  });
  expect(batchStore.get().stage).toBe('idle');
  expect(runStore.get().recent).toHaveLength(1);
});

it('restores the printing batch for a live CUPS job and can reconcile a removed queue', async () => {
  const original = savedRun();
  const queued = savedRun({ sheets: [{ ...original.sheets[0], state: 'queued', jobId: 42 }] });
  storage.set('pokeprint.run', JSON.stringify(queued));
  const { followedJobs, reconcileRemovedRun, runStore } = await import('./printRun.store');
  const { batchStore } = await import('./batch.store');
  expect(batchStore.get()).toMatchObject({ stage: 'fronts-printing', activeRunId: original.id });
  expect(followedJobs()).toEqual({ runId: original.id, printer: 'P', ids: [42] });
  reconcileRemovedRun(original.id);
  expect(runStore.get().current?.finishedAt).not.toBeNull();
  expect(batchStore.get().stage).toBe('idle');
});
