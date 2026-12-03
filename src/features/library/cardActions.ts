import { toast } from 'sonner';
import { refreshCustomBackdrops } from '@/features/theme/customBackdrops';
import type { CardAsset } from '@/shared/types';
import { desktop } from '@/shared/desktop';
import { errorMessage, plural } from '@/shared/format';
import { reloadHistory, renameInHistory } from '@/features/history/history.store';
import { renameInRun } from '@/features/printing/printRun.store';
import { renameInBatch } from '@/features/printing/batch.store';
import { clearSelection, forgetCard, renameSelected } from '@/features/workspace/workspace.store';
import { refreshLibrary, removeFromLibrary, renameInLibrary, resetLibrary } from './library.store';
import { renameInOrder } from './cardOrder.store';

/**
 * Card ids are filenames, so a rename touches every place that remembers a card:
 * the library, the selection, the print history, followed print jobs, the batch and the card order.
 */
export async function renameCard(id: string, newName: string): Promise<string> {
  const { oldId, id: newId, displayName } = await renameInLibrary(id, newName);
  renameSelected(oldId, newId);
  renameInHistory(oldId, newId);
  renameInRun(oldId, newId);
  renameInBatch(oldId, newId);
  renameInOrder(oldId, newId);
  await refreshLibrary();
  toast.success(`Renamed to ${displayName}`);
  return newId;
}

/**
 * Moves a card to the macOS Trash (desktop app only) and forgets it everywhere; true when it is gone.
 * Its print history is kept, so a Finder "Put Back" brings the card back with its printed badge.
 */
export async function trashCard(card: CardAsset): Promise<boolean> {
  if (!desktop) return false;
  try {
    await desktop.trashCard(card.filename);
    removeFromLibrary(card);
    forgetCard(card.id);
    toast(`Moved "${card.displayName}" to Trash`);
    return true;
  } catch (err) {
    toast.error('Could not move card to Trash', { description: errorMessage(err) });
    return false;
  }
}

/** Moves several cards to the Trash, stopping at the first failure; whatever went is forgotten (history kept). */
export async function trashCards(cards: readonly CardAsset[]): Promise<void> {
  if (!desktop) return;
  const gone: CardAsset[] = [];
  let failure: unknown = null;
  for (const card of cards) {
    try {
      await desktop.trashCard(card.filename);
      gone.push(card);
    } catch (err) {
      failure = err;
      break;
    }
  }
  for (const card of gone) {
    removeFromLibrary(card);
    forgetCard(card.id);
  }
  if (gone.length > 0) toast(`Moved ${plural(gone.length, 'card')} to Trash`);
  if (failure) toast.error('Could not move every card to Trash', { description: errorMessage(failure) });
}

/**
 * The desktop app switched to another cards folder. Card ids are filenames, so
 * nothing selected or cached for the old folder may carry over.
 */
export async function switchedCardsFolder(): Promise<void> {
  resetLibrary();
  clearSelection();
  // Added Sky backdrops live in the cards folder too.
  await Promise.all([refreshLibrary(), reloadHistory(), refreshCustomBackdrops()]);
}
