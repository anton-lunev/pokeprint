import { describe, expect, it } from 'vitest';
import type { CardAsset } from '@/shared/types';
import { reorderWithin, sortCards } from './cardOrder';

const card = (id: string, mtimeMs: number) => ({ id, displayName: id, mtimeMs }) as CardAsset;
const ids = (cards: CardAsset[]) => cards.map((c) => c.id);
const cards = [card('b', 1), card('a', 3), card('c', 2)];

describe('sortCards', () => {
  it('sorts by newest or by name', () => {
    expect(ids(sortCards(cards, 'newest', []))).toEqual(['a', 'c', 'b']);
    expect(ids(sortCards(cards, 'name', []))).toEqual(['a', 'b', 'c']);
  });

  it('follows the custom order, with cards it does not know first (newest first)', () => {
    expect(ids(sortCards(cards, 'custom', ['c', 'b', 'a']))).toEqual(['c', 'b', 'a']);
    expect(ids(sortCards(cards, 'custom', ['b', 'gone']))).toEqual(['a', 'c', 'b']);
  });
});

describe('reorderWithin', () => {
  it('fills the shown cards’ slots in their new order and leaves hidden cards in place', () => {
    expect(reorderWithin(['a', 'b', 'c', 'd', 'e'], ['d', 'b'])).toEqual(['a', 'd', 'c', 'b', 'e']);
    expect(reorderWithin(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'a', 'b']);
  });
});
