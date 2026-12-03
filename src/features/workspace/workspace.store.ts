import { toast } from 'sonner';
import type { PrintSettings, QueueEntry } from '@/shared/types';
import { clampGapMm } from '@/features/sheets/printLayout';
import { readStorage, writeStorage } from '@/shared/storage';
import { createStore, reuseList } from '@/shared/store';
import { parseStoredState } from '@/features/workspace/storedState';

const STORAGE_KEY = 'pokeprint.v1';

const stored = parseStoredState(readStorage(STORAGE_KEY));

function persist(): void {
  writeStorage(STORAGE_KEY, JSON.stringify({ settings: settingsStore.get(), queue: selectionStore.get() }));
}

export const settingsStore = createStore<PrintSettings>(stored.settings, { onChange: persist });

/** The cards picked for printing and how many copies of each (the "batch"). */
export const selectionStore = createStore<QueueEntry[]>(stored.queue, { onChange: persist });

/** Total copies in a list of selection entries. */
export function countCards(entries: readonly QueueEntry[]): number {
  return entries.reduce((sum, q) => sum + q.quantity, 0);
}

/** The same entries with a renamed card's id swapped in. */
export function renameEntries(entries: QueueEntry[], oldId: string, newId: string): QueueEntry[] {
  return entries.map((q) => (q.cardId === oldId ? { ...q, cardId: newId } : q));
}

export function updateSettings(patch: Partial<PrintSettings>): void {
  settingsStore.set((prev) => ({ ...prev, ...patch, gapMm: clampGapMm(patch.gapMm ?? prev.gapMm) }));
}

export function addCard(id: string): void {
  selectionStore.set((prev) =>
    prev.some((q) => q.cardId === id)
      ? prev.map((q) => (q.cardId === id ? { ...q, quantity: q.quantity + 1 } : q))
      : [...prev, { cardId: id, quantity: 1 }]
  );
}

export function removeCard(id: string): void {
  selectionStore.set((prev) =>
    prev.map((q) => (q.cardId === id ? { ...q, quantity: q.quantity - 1 } : q)).filter((q) => q.quantity > 0)
  );
}

export function addMany(ids: string[]): void {
  selectionStore.set((prev) => [
    ...prev,
    ...ids.filter((id) => !prev.some((q) => q.cardId === id)).map((id) => ({ cardId: id, quantity: 1 })),
  ]);
}

/** Selects a card, or deselects it (offering Undo when that drops several copies). */
export function toggleSelectCard(id: string, cardName: string): void {
  const existing = selectionStore.get().find((q) => q.cardId === id);
  if (!existing) {
    addCard(id);
    return;
  }
  forgetCard(id);
  if (existing.quantity > 1) {
    toast(`Removed ${existing.quantity} copies of ${cardName}`, {
      action: {
        label: 'Undo',
        onClick: () => selectionStore.set((prev) => (prev.some((q) => q.cardId === id) ? prev : [...prev, existing])),
      },
    });
  }
}

/** Sets every selected card to the same number of copies. */
export function setCopiesOfEach(quantity: number): void {
  selectionStore.set((prev) => prev.map((q) => (q.quantity === quantity ? q : { ...q, quantity })));
}

export function clearSelection(): void {
  selectionStore.set([]);
}

export function forgetCard(id: string): void {
  selectionStore.set((prev) => prev.filter((q) => q.cardId !== id));
}

export function renameSelected(oldId: string, newId: string): void {
  selectionStore.set((prev) => renameEntries(prev, oldId, newId));
}

/** Drops cards whose files are gone. */
export function keepOnly(validIds: ReadonlySet<string>): void {
  selectionStore.set((prev) =>
    reuseList(
      prev,
      prev.filter((q) => validIds.has(q.cardId))
    )
  );
}
