import type { CardAsset, ImageFitMode } from '@/shared/types';
import { computeImageFitRect } from '@/features/sheets/printLayout';
import { LOW_DPI } from './cardDpi';

/** At or above this many percent off the card's aspect ratio the image is visibly stretched or padded. */
const ODD_RATIO_PERCENT = 2.5;

export interface CardDiagnostic {
  /** Effective print resolution, or null when the image size is unknown. */
  dpi: number | null;
  ratioDiff: number;
  lowRes: boolean;
  oddRatio: boolean;
  rotated90: boolean;
}

/** How well a card image will print at the given card size (from the workspace geometry). */
export function diagnoseFit(
  card: CardAsset,
  cardWidthMm: number,
  cardHeightMm: number,
  fitMode: ImageFitMode,
  autoRotate: boolean
): CardDiagnostic {
  if (!card.naturalWidth || !card.naturalHeight) {
    return { dpi: null, ratioDiff: 0, lowRes: false, oddRatio: false, rotated90: false };
  }
  const fit = computeImageFitRect(
    card.naturalWidth,
    card.naturalHeight,
    cardWidthMm,
    cardHeightMm,
    fitMode,
    autoRotate
  );
  const dpiX = fit.effectiveImgWidth / (fit.drawW / 25.4);
  const dpiY = fit.effectiveImgHeight / (fit.drawH / 25.4);
  const dpi = Math.round(Math.min(dpiX, dpiY));
  const ratioDiff = Math.abs(fit.aspectDiffPercent);
  return {
    dpi,
    ratioDiff,
    lowRes: dpi < LOW_DPI,
    oddRatio: ratioDiff >= ODD_RATIO_PERCENT,
    rotated90: fit.rotated90,
  };
}
