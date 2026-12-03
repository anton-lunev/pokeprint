import { z } from 'zod';
import type { CardAsset } from '@/shared/types';
import { createStore } from '@/shared/store';
import { readStorage, writeStorage } from '@/shared/storage';
import { parseJson } from '@/shared/schemas';
import { libraryStore } from '@/features/library/library.store';
import { folderBoundImageUrl, loadImageElement } from './imageProcessing';
import { pixelCoverage, type Cmyk, type TankHistory } from './ink';

/** Measured ink coverage per card image revision, filled in the background for the open folder. */
export const coverageStore = createStore<ReadonlyMap<string, Cmyk>>(new Map(), {
  start: startMeasuring,
});

const failed = new Set<string>();
let sampledFolder: string | null = null;

async function measure(asset: CardAsset, folder: string | null, signal: AbortSignal): Promise<Cmyk | null> {
  try {
    const img = await loadImageElement(folderBoundImageUrl(asset, folder), signal);
    if (signal.aborted) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 56;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return pixelCoverage(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
  } catch {
    return null;
  }
}

function pruneCoverage(liveUrls: ReadonlySet<string>): void {
  for (const url of failed) {
    if (!liveUrls.has(url)) failed.delete(url);
  }
  coverageStore.set((prev) => {
    const live = [...prev].filter(([url]) => liveUrls.has(url));
    return live.length === prev.size ? prev : new Map(live);
  });
}

async function sampleAssets(assets: readonly CardAsset[], folder: string | null, signal: AbortSignal): Promise<void> {
  for (const asset of assets) {
    const { url } = asset;
    if (signal.aborted) break;
    if (failed.has(url) || coverageStore.get().has(url)) continue;
    const coverage = await measure(asset, folder, signal);
    if (signal.aborted) break;
    if (coverage) coverageStore.set((prev) => new Map(prev).set(url, coverage));
    else failed.add(url);
  }
}

function startMeasuring(): () => void {
  let controller: AbortController | undefined;
  let revisions = new Set<string>();
  const refresh = () => {
    const { cards, back, cardsDir, loading } = libraryStore.get();
    if (loading) {
      controller?.abort();
      controller = undefined;
      return;
    }
    const assets = back ? [...cards, back] : cards;
    const urls = new Set(assets.map((asset) => asset.url));
    const sameFolder = cardsDir === sampledFolder;
    if (sameFolder && controller && urls.size === revisions.size && [...urls].every((url) => revisions.has(url)))
      return;
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    revisions = urls;
    sampledFolder = cardsDir;

    if (sameFolder) {
      pruneCoverage(urls);
    } else {
      failed.clear();
      coverageStore.set(new Map());
    }

    void sampleAssets(assets, cardsDir, signal);
  };
  const unsubscribe = libraryStore.subscribe(refresh);
  refresh();
  return () => {
    unsubscribe();
    controller?.abort();
  };
}

const KEY = 'pokeprint.inkHistory';
const historySchema = z.record(z.string(), z.record(z.string(), z.object({ pages: z.number(), drop: z.number() })));

/** Per printer and tank: how much ink the printed pages really used, learned from the printer's levels. */
export const inkHistoryStore = createStore<Record<string, Record<string, TankHistory>>>(
  parseJson(readStorage(KEY) ?? '{}', historySchema) ?? {},
  { onChange: (value) => writeStorage(KEY, JSON.stringify(value)) }
);
