import type { CardAsset, PrintSettings } from '@/shared/types';
import { backSideCardIds, computeSheetGeometry } from '@/features/sheets/printLayout';
import { addCoverage, NO_INK, TYPICAL_CARD, type Cmyk } from './ink';

/** Ink coverage of one side of one sheet, in solid A4 pages per channel. */
export function sheetInkCoverage(
  cardIds: readonly string[],
  side: 'front' | 'back',
  settings: PrintSettings,
  cardsById: Readonly<Record<string, CardAsset>>,
  back: CardAsset | null,
  coverage: ReadonlyMap<string, Cmyk>
): Cmyk {
  const geometry = computeSheetGeometry(settings);
  const bleed = side === 'front' ? geometry.effectiveFrontBleedMm : geometry.effectiveBackBleedMm;
  const area = (geometry.effCardWidthMm + 2 * bleed) * (geometry.effCardHeightMm + 2 * bleed);
  const ids = side === 'back' ? backSideCardIds(settings, [...cardIds]) : cardIds;
  let total = NO_INK;
  for (const id of ids) {
    const asset = side === 'back' ? back : cardsById[id];
    if (!asset) continue;
    total = addCoverage(total, coverage.get(asset.url) ?? TYPICAL_CARD, area);
  }
  return total;
}
