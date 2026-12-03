import type { CardAsset } from '@/shared/types';

export type SortMode = 'newest' | 'name' | 'custom';

function byNewest(a: CardAsset, b: CardAsset): number {
  return (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) || a.displayName.localeCompare(b.displayName);
}

function byName(a: CardAsset, b: CardAsset): number {
  return a.displayName.localeCompare(b.displayName);
}

/**
 * The cards in display order. "custom" follows the order the user dragged them into;
 * cards that order doesn't know yet (new imports) come first, newest first.
 */
export function sortCards(cards: readonly CardAsset[], sort: SortMode, order: readonly string[]): CardAsset[] {
  if (sort !== 'custom') return [...cards].sort(sort === 'name' ? byName : byNewest);
  const rank = new Map(order.map((id, i) => [id, i]));
  return [...cards].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra === undefined && rb === undefined) return byNewest(a, b);
    if (ra === undefined) return -1;
    if (rb === undefined) return 1;
    return ra - rb;
  });
}

/**
 * The full order after the shown cards (a filtered subset of `allIds`, in their new order) were rearranged.
 * Hidden cards keep their places; the shown ones fill the slots they held, in the new order.
 */
export function reorderWithin(allIds: readonly string[], shownIds: readonly string[]): string[] {
  const shown = new Set(shownIds);
  let next = 0;
  return allIds.map((id) => (shown.has(id) ? shownIds[next++] : id));
}
