import { describe, expect, it } from 'vitest';
import type { CardAsset } from '@/shared/types';
import { cardDpi, effectiveDpi, isLowDpi, rateDpi, recommendedPixels } from './cardDpi';

const portrait = { autoRotateLandscape: false };

function card(naturalWidth?: number, naturalHeight?: number): CardAsset {
  return { id: 'a.png', filename: 'a.png', displayName: 'a', url: '', source: 'memory', naturalWidth, naturalHeight };
}

describe('effectiveDpi', () => {
  it('measures pixels per inch on a 63 × 88 mm card', () => {
    // 63 mm = 2.480 in, 88 mm = 3.465 in.
    expect(effectiveDpi(744, 1039, 63, 88, portrait)).toBe(300);
    expect(effectiveDpi(1488, 2079, 63, 88, portrait)).toBe(600);
  });

  it('takes the lower of the two axes', () => {
    // 300 dpi across, only 150 dpi down when stretched.
    expect(effectiveDpi(744, 520, 63, 88, portrait)).toBe(150);
  });

  it('swaps axes when a landscape image is rotated onto a portrait card', () => {
    expect(effectiveDpi(1039, 744, 63, 88, { autoRotateLandscape: true })).toBe(300);
    // Without rotation the long side is squeezed across the short one.
    expect(effectiveDpi(1039, 744, 63, 88, portrait)).toBe(215);
  });

  it('follows the scaled card size', () => {
    expect(effectiveDpi(744, 1039, 63 * 0.5, 88 * 0.5, portrait)).toBe(600);
  });

  it('counts only the drawn area when padding', () => {
    // Padded, the short image is drawn smaller, so its pixels are denser than when stretched.
    expect(effectiveDpi(744, 520, 63, 88, { autoRotateLandscape: false, imageFitMode: 'contain-pad' })).toBe(300);
  });

  it('is unknown without image dimensions', () => {
    expect(effectiveDpi(undefined, 1000, 63, 88, portrait)).toBeNull();
    expect(effectiveDpi(700, 0, 63, 88, portrait)).toBeNull();
  });
});

describe('rateDpi', () => {
  it('sorts resolutions into bands', () => {
    expect(rateDpi(600)).toBe('sharp');
    expect(rateDpi(300)).toBe('sharp');
    expect(rateDpi(299)).toBe('good');
    expect(rateDpi(200)).toBe('good');
    expect(rateDpi(199)).toBe('soft');
    expect(rateDpi(150)).toBe('soft');
    expect(rateDpi(149)).toBe('blurry');
    expect(rateDpi(null)).toBe('unknown');
  });

  it('flags only soft and blurry as low', () => {
    expect(isLowDpi('soft')).toBe(true);
    expect(isLowDpi('blurry')).toBe(true);
    expect(isLowDpi('good')).toBe(false);
    expect(isLowDpi('sharp')).toBe(false);
    expect(isLowDpi('unknown')).toBe(false);
  });
});

describe('cardDpi', () => {
  it('rates a card from its natural size', () => {
    expect(cardDpi(card(350, 490), 63, 88, portrait)).toEqual({ dpi: 141, rating: 'blurry' });
    expect(cardDpi(card(), 63, 88, portrait)).toEqual({ dpi: null, rating: 'unknown' });
  });
});

describe('recommendedPixels', () => {
  it('rounds the 300 dpi size up to 50 px', () => {
    expect(recommendedPixels(63, 88)).toEqual({ width: 750, height: 1050 });
  });
});

it('uses the raster resolution cap for high resolution images', () => {
  expect(effectiveDpi(6300, 8800, 63, 88, portrait)).toBe(968);
});
