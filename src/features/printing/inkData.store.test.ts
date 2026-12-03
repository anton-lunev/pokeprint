import { afterEach, expect, it, vi } from 'vitest';
import type { CardAsset } from '@/shared/types';
import { libraryStore } from '@/features/library/library.store';
import { coverageStore } from './inkData.store';
import { loadImageElement } from './imageProcessing';

vi.mock('@/features/library/library.store', async () => {
  const { createStore } = await import('@/shared/store');
  return {
    libraryStore: createStore({ cards: [], back: null, cardsDir: null, loading: true, uploads: 0 }),
  };
});
vi.mock('./imageProcessing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./imageProcessing')>()),
  loadImageElement: vi.fn<typeof loadImageElement>(),
}));

function asset(url: string): CardAsset {
  return { id: url, displayName: url, filename: url, url, source: 'memory' };
}

function setCards(cardsDir: string, urls: string[]) {
  libraryStore.set({ cards: urls.map(asset), back: null, cardsDir, loading: false, uploads: 0 });
}

afterEach(() => vi.unstubAllGlobals());

it('remembers failed revisions, aborts stale sampling, and evicts the previous folder', async () => {
  vi.stubGlobal('document', {
    createElement: () => ({
      getContext: () => ({
        drawImage: () => {},
        getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }),
      }),
    }),
  });
  let inFlight: AbortSignal | undefined;
  vi.mocked(loadImageElement).mockImplementation(async (url, signal) => {
    if (url === 'bad?v=1') throw new Error('Corrupt');
    if (url === 'slow') {
      inFlight = signal;
      return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));
    }
    return {} as HTMLImageElement;
  });

  setCards('/one', ['bad?v=1', 'good?v=1']);
  const stop = coverageStore.subscribe(() => {});
  await vi.waitFor(() => expect(coverageStore.get().has('good?v=1')).toBe(true));
  stop();

  setCards('/one', ['bad?v=1', 'good?v=1', 'slow', 'never']);
  const stopAgain = coverageStore.subscribe(() => {});
  expect(inFlight?.aborted).toBe(false);
  expect(vi.mocked(loadImageElement).mock.calls.filter(([url]) => url === 'bad?v=1')).toHaveLength(1);

  setCards('/two', ['bad?v=2']);
  expect(inFlight?.aborted).toBe(true);
  await vi.waitFor(() => expect([...coverageStore.get().keys()]).toEqual(['bad?v=2']));
  expect(loadImageElement).not.toHaveBeenCalledWith('never', expect.anything());

  setCards('/two', ['slow']);
  const lastSample = inFlight;
  stopAgain();
  expect(lastSample?.aborted).toBe(true);
});
