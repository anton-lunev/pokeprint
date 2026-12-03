import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardAsset, PrinterInfo, PrintQueue, QueueJob } from '@/shared/types';
import { libraryStore } from '@/features/library/library.store';
import { addPrinted } from '@/features/history/history.store';
import { cancelPrintJob, holdPrintJob, sendPrintJob } from '@/features/printer/api';
import { printersStore } from '@/features/printer/printers.store';
import { DEFAULT_SETTINGS } from '@/features/sheets/presets';
import { selectionStore, settingsStore, updateSettings } from '@/features/workspace/workspace.store';
import { fetchImageBytes } from './imageProcessing';
import { batchStore, confirmPrinted, dispatchBatch } from './batch.store';
import { cancelRun, output, pauseRun, printTestSide, resumeRun } from './output.store';
import { followedJobs, runStore, syncRun } from './printRun.store';
import { desktop } from '@/shared/desktop';

vi.mock('@/features/printer/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/printer/api')>()),
  sendPrintJob: vi.fn<typeof sendPrintJob>(),
  cancelPrintJob: vi.fn<typeof cancelPrintJob>(),
  holdPrintJob: vi.fn<typeof holdPrintJob>(),
}));
vi.mock('@/features/printer/printQueue.store', () => ({
  queueStore: { get: () => ({ printQueue: null }) },
  openQueueWindow: vi.fn<typeof import('@/features/printer/printQueue.store').openQueueWindow>(),
  pollNow: vi.fn<() => void>(),
}));
vi.mock('@/features/history/history.store', () => ({
  addPrinted: vi.fn<typeof addPrinted>(() => ({})),
  undoPrinted: vi.fn<typeof import('@/features/history/history.store').undoPrinted>(),
  recordPrinted: vi.fn<typeof import('@/features/history/history.store').recordPrinted>(),
}));
vi.mock('./notify', () => ({ notify: vi.fn<typeof import('./notify').notify>() }));
vi.mock('@/shared/desktop', () => ({ desktop: { openPdf: vi.fn<NonNullable<typeof desktop>['openPdf']>() } }));
vi.mock('./imageProcessing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./imageProcessing')>()),
  fetchImageBytes: vi.fn<typeof fetchImageBytes>(),
  prepareCardImageBytes: vi.fn<typeof import('./imageProcessing').prepareCardImageBytes>(async () => ({
    bytes: Uint8Array.from(
      atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
      (c) => c.charCodeAt(0)
    ),
    format: 'png',
  })),
}));

function asset(name: string): CardAsset {
  return { id: name, displayName: name, filename: name, url: `/api/cards/file/${name}?v=42`, source: 'disk' };
}

const printer: PrinterInfo = {
  name: 'P',
  isDefault: true,
  state: 'idle',
  margins: {},
  options: {
    PageSize: { label: 'Paper', values: ['4x6', 'Letter'], defaultValue: '4x6' },
    InputSlot: { label: 'Tray', values: ['rear', 'main'], defaultValue: 'rear' },
  },
};
const status: PrintQueue['status'] = {
  name: 'P',
  displayName: 'P',
  state: 'idle',
  message: '',
  reasons: [],
  acceptingJobs: true,
  ink: [],
};
const job = (id: number, state: QueueJob['state']): QueueJob => ({
  id,
  state,
  name: 'Job',
  reasons: [],
  sheetsCompleted: null,
  createdAt: null,
  processingAt: null,
  completedAt: null,
});

function report(watched: QueueJob[]) {
  const followed = followedJobs();
  if (!followed) throw new Error('There is no active run to poll');
  syncRun({ status, jobs: [], watched }, followed);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('window', { confirm: vi.fn<typeof window.confirm>(() => true) });
  settingsStore.set({ ...DEFAULT_SETTINGS, printerInputSlot: 'rear', directPrint: true });
  selectionStore.set([{ cardId: 'a.png', quantity: 6 }]);
  libraryStore.set({
    cards: [asset('a.png')],
    back: asset('Back.png'),
    cardsDir: '/A & B',
    loading: false,
    uploads: 0,
  });
  printersStore.set([printer]);
  runStore.set({ current: null, recent: [] });
  dispatchBatch({ type: 'reset' });
  vi.mocked(fetchImageBytes).mockResolvedValue({ bytes: new Uint8Array(), mimeType: 'image/png' });
  vi.mocked(desktop!.openPdf).mockResolvedValue(undefined);
  let id = 0;
  vi.mocked(sendPrintJob).mockImplementation(async () => `P-${++id}`);
});
afterEach(() => vi.unstubAllGlobals());

describe('print submission', () => {
  it('keeps the original fronts settings and only retries unprinted backs in their original order', async () => {
    await output('fronts', 'print');
    expect(sendPrintJob).toHaveBeenCalledTimes(3);
    expect(fetchImageBytes).toHaveBeenCalledWith('/api/cards/file/a.png?v=42&folder=%2FA+%26+B');
    report([job(1, 'completed'), job(2, 'completed'), job(3, 'completed')]);
    expect(batchStore.get().stage).toBe('fronts-done');

    updateSettings({
      flipEdge: 'short',
      paperPresetId: 'letter-9up',
      scalePercent: 95,
      backOffsetXMm: 3,
      printerInputSlot: 'main',
      fillAllBackSlots: false,
    });
    selectionStore.set([]);
    await output('backs', 'print');
    expect(runStore.get().current?.settings).toMatchObject({
      flipEdge: 'long',
      paperPresetId: DEFAULT_SETTINGS.paperPresetId,
      scalePercent: 100,
      backOffsetXMm: 0,
    });
    expect(vi.mocked(sendPrintJob).mock.calls[3][1].options).toMatchObject({ InputSlot: 'rear', PageSize: '4x6' });
    report([job(4, 'aborted'), job(5, 'completed'), job(6, 'canceled')]);

    await output('backs', 'print');
    expect(
      vi
        .mocked(sendPrintJob)
        .mock.calls.slice(6)
        .map(([, request]) => request.title)
    ).toEqual(['pokemon-cards-backs-sheet-1', 'pokemon-cards-backs-sheet-3']);
    report([job(7, 'completed'), job(8, 'completed')]);
    expect(batchStore.get()).toMatchObject({ stage: 'complete', printedCount: 6 });
    expect(addPrinted).toHaveBeenCalledTimes(3);
    expect(vi.mocked(addPrinted).mock.calls.map(([entry]) => entry[0]?.quantity)).toEqual([2, 2, 2]);
  });

  it('checks printer identity again before submitting the saved backs', async () => {
    selectionStore.set([{ cardId: 'a.png', quantity: 1 }]);
    await output('fronts', 'print');
    report([job(1, 'completed')]);
    printersStore.set([{ ...printer, name: 'Different' }]);
    await output('backs', 'print');
    expect(sendPrintJob).toHaveBeenCalledTimes(1);
    expect(batchStore.get().stage).toBe('fronts-done');
  });

  it('rejects off-page output and gives the user a choice about known margins', async () => {
    updateSettings({ cardWidthMm: 150 });
    await output('fronts', 'print');
    expect(fetchImageBytes).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();

    updateSettings({ cardWidthMm: DEFAULT_SETTINGS.cardWidthMm });
    printersStore.set([{ ...printer, margins: { '4x6': { top: 20, bottom: 0, left: 0, right: 0 } } }]);
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await output('fronts', 'print');
    expect(window.confirm).toHaveBeenCalledOnce();
    expect(sendPrintJob).not.toHaveBeenCalled();
  });

  it('requires confirmation of dialog fronts before offering backs', async () => {
    updateSettings({ directPrint: false });
    await output('fronts', 'print');
    expect(desktop?.openPdf).toHaveBeenCalledOnce();
    expect(batchStore.get().stage).toBe('confirm');
    await output('backs', 'print');
    expect(desktop?.openPdf).toHaveBeenCalledOnce();
    confirmPrinted();
    expect(batchStore.get().stage).toBe('fronts-done');
  });

  it('settles a failed first sheet and a missing job ID without marking anything printed', async () => {
    vi.mocked(sendPrintJob).mockRejectedValueOnce(new Error('Printer offline'));
    await output('fronts', 'print');
    expect(runStore.get().current?.finishedAt).not.toBeNull();
    expect(batchStore.get().stage).toBe('idle');
    vi.mocked(sendPrintJob).mockResolvedValueOnce(null);
    await output('fronts', 'print');
    expect(runStore.get().current?.sheets.every((sheet) => sheet.state === 'failed')).toBe(true);
    expect(runStore.get().current?.finishedAt).not.toBeNull();
    expect(addPrinted).not.toHaveBeenCalled();
  });

  it('serializes queue controls with submission and waits for CUPS to confirm cancellation', async () => {
    let completeFirst!: (id: string) => void;
    vi.mocked(sendPrintJob).mockReturnValueOnce(
      new Promise((resolve) => {
        completeFirst = resolve;
      })
    );
    const printing = output('fronts', 'print');
    await vi.waitFor(() => expect(sendPrintJob).toHaveBeenCalledOnce());
    const pause = pauseRun();
    completeFirst('P-10');
    await pause;
    await printing;
    expect(holdPrintJob).toHaveBeenCalledWith('P', 10, true);
    expect(
      vi
        .mocked(sendPrintJob)
        .mock.calls.slice(1)
        .every(([, request]) => request.hold)
    ).toBe(true);

    const resume = resumeRun();
    const cancel = cancelRun();
    await Promise.all([resume, cancel]);
    expect(cancelPrintJob).toHaveBeenCalledWith('P', 10);
    expect(vi.mocked(holdPrintJob).mock.invocationCallOrder.at(-1)!).toBeLessThan(
      vi.mocked(cancelPrintJob).mock.invocationCallOrder[0]
    );
    expect(runStore.get().current?.sheets.every((sheet) => sheet.state === 'queued')).toBe(true);
    expect(runStore.get().current?.finishedAt).toBeNull();
    report([job(10, 'canceled'), job(1, 'canceled'), job(2, 'canceled')]);
    expect(runStore.get().current?.finishedAt).not.toBeNull();
    expect(batchStore.get().stage).toBe('idle');
  });

  it('cancels unsent sheets when cancel is requested before the first job ID arrives', async () => {
    let completeFirst!: (id: string) => void;
    vi.mocked(sendPrintJob).mockReturnValueOnce(
      new Promise((resolve) => {
        completeFirst = resolve;
      })
    );
    const printing = output('fronts', 'print');
    await vi.waitFor(() => expect(sendPrintJob).toHaveBeenCalledOnce());
    const cancel = cancelRun();
    completeFirst('P-10');
    await Promise.all([cancel, printing]);
    expect(sendPrintJob).toHaveBeenCalledOnce();
    expect(cancelPrintJob).toHaveBeenCalledWith('P', 10);
    expect(runStore.get().current?.sheets.map((s) => s.state)).toEqual(['queued', 'canceled', 'canceled']);
    report([job(10, 'canceled')]);
    expect(runStore.get().current?.finishedAt).not.toBeNull();
  });

  it('rejects output while the library is loading or selected files are missing', async () => {
    libraryStore.set((previous) => ({ ...previous, loading: true }));
    await output('fronts', 'print');
    expect(fetchImageBytes).not.toHaveBeenCalled();
    libraryStore.set((previous) => ({ ...previous, loading: false }));
    selectionStore.set((previous) => [...previous, { cardId: 'gone.png', quantity: 1 }]);
    await output('fronts', 'print');
    expect(fetchImageBytes).not.toHaveBeenCalled();
    expect(sendPrintJob).not.toHaveBeenCalled();
  });

  it('blocks calibration and other prints during an active run', async () => {
    await output('fronts', 'print');
    const pages = vi.mocked(sendPrintJob).mock.calls.length;
    printTestSide('front');
    await output('fronts', 'print');
    await output('backs', 'print');
    expect(sendPrintJob).toHaveBeenCalledTimes(pages);
  });

  it('ignores failed lookups and results for jobs added after the poll started', async () => {
    await output('fronts', 'print');
    const watched = followedJobs()!;
    for (let i = 0; i < 4; i++) {
      syncRun({ status, jobs: [], watched: [], watchErrors: [1] }, { ...watched, ids: [1] });
    }
    syncRun({ status, jobs: [], watched: [job(2, 'completed')] }, { ...watched, ids: [1] });
    syncRun({ status, jobs: [], watched: [job(1, 'completed')] }, { ...watched, runId: watched.runId - 1 });
    expect(runStore.get().current?.sheets.map((sheet) => sheet.state)).toEqual(['queued', 'queued', 'queued']);
    report([job(1, 'completed'), job(2, 'completed'), job(3, 'completed')]);
    expect(batchStore.get().stage).toBe('fronts-done');
  });
});
