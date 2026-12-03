import { z } from 'zod';
import { createStore } from '@/shared/store';
import { readStorage, writeStorage } from '@/shared/storage';
import { parseJson } from '@/shared/schemas';
import { libraryStore } from './library.store';
import type { SortMode } from './cardOrder';

const SORT_KEY = 'pokeprint.sort';
const ORDER_KEY = 'pokeprint.cardOrder';

/** How the grid is sorted; the sheets lay the selected cards out in the same order. */
export const sortStore = createStore<SortMode>(
  z
    .enum(['newest', 'name', 'custom'])
    .catch('newest')
    .parse(readStorage(SORT_KEY) ?? undefined),
  { onChange: (sort) => writeStorage(SORT_KEY, sort) }
);

const NO_ORDER: readonly string[] = [];

/** The dragged card order, per cards folder (card ids are filenames, so each folder has its own). */
const ordersSchema = z.record(z.string(), z.array(z.string()));

export const cardOrderStore = createStore<Record<string, string[]>>(
  parseJson(readStorage(ORDER_KEY) ?? '{}', ordersSchema) ?? {},
  { onChange: (orders) => writeStorage(ORDER_KEY, JSON.stringify(orders)) }
);

const folderKey = (cardsDir: string | null) => cardsDir ?? '';

export function folderOrder(orders: Record<string, string[]>, cardsDir: string | null): readonly string[] {
  return orders[folderKey(cardsDir)] ?? NO_ORDER;
}

export function setFolderOrder(cardsDir: string | null, ids: string[]): void {
  cardOrderStore.set((prev) => ({ ...prev, [folderKey(cardsDir)]: ids }));
}

/** Keeps a renamed card in its place. */
export function renameInOrder(oldId: string, newId: string): void {
  const key = folderKey(libraryStore.get().cardsDir);
  cardOrderStore.set((prev) =>
    prev[key]?.includes(oldId) ? { ...prev, [key]: prev[key].map((id) => (id === oldId ? newId : id)) } : prev
  );
}
