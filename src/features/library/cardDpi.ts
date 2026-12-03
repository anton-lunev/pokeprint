import type { CardAsset, ImageFitMode } from '@/shared/types';
import { rasterTrimSize } from '@/features/printing/imageProcessing';
import { computeImageFitRect } from '@/features/sheets/printLayout';

export type DpiRating = 'sharp' | 'good' | 'soft' | 'blurry' | 'unknown';

/** Print resolution that looks crisp on photo paper; recommended image sizes aim for it. */
export const TARGET_DPI = 300;
/** Below this a card may print blurry; the print panel warns about these. */
export const LOW_DPI = 200;

export interface CardDpi {
  /** Effective print resolution (rounded), or null while the image size is unknown. */
  dpi: number | null;
  rating: DpiRating;
}

export interface DpiOptions {
  autoRotateLandscape: boolean;
  /** Padding shrinks the drawn image, so it raises the dpi; defaults to stretch (the whole card). */
  imageFitMode?: ImageFitMode;
}

export function rateDpi(dpi: number | null): DpiRating {
  if (dpi === null) return 'unknown';
  if (dpi >= TARGET_DPI) return 'sharp';
  if (dpi >= LOW_DPI) return 'good';
  if (dpi >= 150) return 'soft';
  return 'blurry';
}

export function isLowDpi(rating: DpiRating): boolean {
  return rating === 'soft' || rating === 'blurry';
}

/**
 * Pixels per inch the image gets on the printed card, taking the lower axis.
 * Uses the same fit as the sheets (rotation, padding), so the number matches what prints.
 */
export function effectiveDpi(
  widthPx: number | undefined,
  heightPx: number | undefined,
  cardWidthMm: number,
  cardHeightMm: number,
  { autoRotateLandscape, imageFitMode = 'stretch' }: DpiOptions
): number | null {
  if (!widthPx || !heightPx || cardWidthMm <= 0 || cardHeightMm <= 0) return null;
  const fit = computeImageFitRect(widthPx, heightPx, cardWidthMm, cardHeightMm, imageFitMode, autoRotateLandscape);
  const raster = rasterTrimSize(fit.effectiveImgWidth, fit.effectiveImgHeight, cardWidthMm, cardHeightMm);
  const pixelsX = Math.max(1, Math.round((fit.drawW / cardWidthMm) * raster.width));
  const pixelsY = Math.max(1, Math.round((fit.drawH / cardHeightMm) * raster.height));
  const dpiX = Math.min(fit.effectiveImgWidth, pixelsX) / (fit.drawW / 25.4);
  const dpiY = Math.min(fit.effectiveImgHeight, pixelsY) / (fit.drawH / 25.4);
  return Math.round(Math.min(dpiX, dpiY));
}

export function cardDpi(card: CardAsset, cardWidthMm: number, cardHeightMm: number, options: DpiOptions): CardDpi {
  const dpi = effectiveDpi(card.naturalWidth, card.naturalHeight, cardWidthMm, cardHeightMm, options);
  return { dpi, rating: rateDpi(dpi) };
}

/** Image size that prints at TARGET_DPI on this card, rounded up to a friendly 50 px. */
export function recommendedPixels(cardWidthMm: number, cardHeightMm: number): { width: number; height: number } {
  const px = (mm: number) => Math.ceil(((mm / 25.4) * TARGET_DPI) / 50) * 50;
  return { width: px(cardWidthMm), height: px(cardHeightMm) };
}
