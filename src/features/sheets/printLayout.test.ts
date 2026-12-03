import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { CardAsset } from '@/shared/types';
import { generateCalibrationPdf, generatePrintPdf } from '@/features/printing/pdfGenerator';
import { DEFAULT_SETTINGS } from './presets';
import {
  computeImageFitRect,
  computePdfImageDrawOptions,
  computeSheetGeometry,
  computeSheetSlots,
  cutGuideSegments,
  expandQueueToSheets,
  mmToPt,
  sheetFooterBaselineMm,
} from './printLayout';

const ONE_PIXEL_PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0)
);

describe('4x6 two-up layout', () => {
  it('places two real-size 63x88 mm cards sideways inside the sheet', () => {
    const { geometry, frontSlots } = computeSheetSlots(DEFAULT_SETTINGS, ['a', 'b']);
    expect(geometry.effCardWidthMm).toBe(63);
    expect(geometry.effCardHeightMm).toBe(88);
    expect(geometry.marginXMm).toBeCloseTo(6.8);
    expect(geometry.marginYMm).toBeCloseTo(10.2);
    expect(geometry.warnings).toEqual([]);
    expect(frontSlots.map((s) => s.trimRect)).toEqual([
      { x: expect.closeTo(6.8), y: expect.closeTo(10.2), width: 88, height: 63 },
      { x: expect.closeTo(6.8), y: expect.closeTo(79.2), width: 88, height: 63 },
    ]);
    expect(frontSlots.every((s) => s.rotationCW === 90)).toBe(true);
  });

  it('mirrors backs across the flip axis so they land behind their fronts', () => {
    const settings = { ...DEFAULT_SETTINGS, paperPresetId: 'letter-9up', gapMm: 3 };
    const { geometry, frontSlots, backSlots } = computeSheetSlots(settings, ['a']);
    const front = frontSlots[0].trimRect;
    const back = backSlots[0].trimRect;
    expect(back.x).toBeCloseTo(geometry.paperWidthMm - front.x - front.width);
    expect(back.y).toBeCloseTo(front.y);

    const short = computeSheetSlots({ ...settings, flipEdge: 'short' }, ['a']);
    expect(short.backSlots[0].trimRect.x).toBeCloseTo(front.x);
    expect(short.backSlots[0].rotationCW).toBe(180);
  });

  it('turns the back the opposite way round to a sideways front', () => {
    const { backSlots } = computeSheetSlots(DEFAULT_SETTINGS, ['a']);
    expect(backSlots[0].rotationCW).toBe(270);
  });

  it('warns when the cards do not fit the paper', () => {
    const geometry = computeSheetGeometry({ ...DEFAULT_SETTINGS, gapMm: 40 });
    expect(geometry.warnings[0]).toMatch(/exceed paper bounds/);
  });
});

describe('image fitting never crops', () => {
  it('stretches an off-ratio image to exactly the card box', () => {
    const fit = computeImageFitRect(1060, 1484, 63, 88, 'stretch', true);
    expect(fit).toMatchObject({ drawX: 0, drawY: 0, drawW: 63, drawH: 88, rotated90: false });
    expect(Math.abs(fit.aspectDiffPercent)).toBeLessThan(0.5);
  });

  it('letterboxes inside the card box when keeping proportions', () => {
    const fit = computeImageFitRect(1000, 1000, 63, 88, 'contain-pad', true);
    expect(fit.drawW).toBeCloseTo(63);
    expect(fit.drawH).toBeCloseTo(63);
    expect(fit.drawY).toBeCloseTo(12.5);
  });

  it('rotates a sideways image upright', () => {
    expect(computeImageFitRect(1484, 1060, 63, 88, 'stretch', true).rotated90).toBe(true);
    expect(computeImageFitRect(1484, 1060, 63, 88, 'stretch', false).rotated90).toBe(false);
  });
});

describe('queue and PDF output', () => {
  it('splits the queue into sheets', () => {
    const sheets = expandQueueToSheets(
      [
        { cardId: 'a', quantity: 2 },
        { cardId: 'b', quantity: 1 },
      ],
      2
    );
    expect(sheets.map((s) => s.cardIds)).toEqual([['a', 'a'], ['b']]);
  });

  it('anchors a 90° clockwise image at the top-left of its box', () => {
    const opts = computePdfImageDrawOptions({ x: 10, y: 20, width: 88, height: 63 }, 152.4, 63, 88, 90);
    expect(opts.x).toBeCloseTo(mmToPt(10));
    expect(opts.y).toBeCloseTo(mmToPt(152.4 - 20));
    expect(opts.width).toBeCloseTo(mmToPt(63));
    expect(opts.rotateDegrees).toBe(-90);
  });

  it('writes exact 4x6 inch pages, front then back per sheet', async () => {
    const asset = (id: string): CardAsset => ({
      id,
      filename: `${id}.png`,
      displayName: id,
      url: id,
      source: 'memory',
    });
    const bytes = await generatePrintPdf({
      mode: 'duplex',
      sheets: expandQueueToSheets([{ cardId: 'a', quantity: 3 }], 2),
      cardsById: { a: asset('a') },
      backAsset: asset('back'),
      settings: DEFAULT_SETTINGS,
      prepareCardImage: async () => ({ bytes: ONE_PIXEL_PNG, format: 'png' }),
    });
    const pages = (await PDFDocument.load(bytes)).getPages();
    expect(pages).toHaveLength(4);
    expect(pages[0].getWidth()).toBeCloseTo(288);
    expect(pages[0].getHeight()).toBeCloseTo(432);
  });

  it('generates single-page front and back calibration sheets', async () => {
    const front = await PDFDocument.load(await generateCalibrationPdf(DEFAULT_SETTINGS, 'front'));
    const back = await PDFDocument.load(await generateCalibrationPdf(DEFAULT_SETTINGS, 'back'));
    expect(front.getPages()).toHaveLength(1);
    expect(back.getPages()).toHaveLength(1);
    expect(front.getPages()[0].getWidth()).toBeCloseTo(288);
    expect(front.getPages()[0].getHeight()).toBeCloseTo(432);
  });
});

it('omits the footer when a shifted back or a higher printer bottom margin uses its space', () => {
  const settings = { ...DEFAULT_SETTINGS, showSheetFooter: true, backOffsetYMm: 5 };
  const { geometry, frontSlots, backSlots } = computeSheetSlots(settings, ['one', 'two']);
  expect(sheetFooterBaselineMm(settings, geometry, frontSlots)).toBe(5.8);
  expect(sheetFooterBaselineMm(settings, geometry, backSlots)).toBeNull();
  expect(sheetFooterBaselineMm(settings, geometry, frontSlots, { top: 0, left: 0, right: 0, bottom: 8 })).toBeNull();
});

it('clips full cut guides at the trim of adjacent cards in 2 mm Letter gutters', () => {
  const settings = { ...DEFAULT_SETTINGS, paperPresetId: 'letter-9up', gapMm: 2 };
  const { geometry, frontSlots } = computeSheetSlots(settings, ['one', 'two']);
  const rect = frontSlots[1].trimRect;
  const guides = cutGuideSegments(frontSlots, geometry, 0, 'full');
  const crossing = guides.filter(
    (line) =>
      line.y1 === rect.y && line.y1 === line.y2 && line.x1 < rect.x + rect.width - 1e-4 && line.x2 > rect.x + 1e-4
  );
  expect(guides.length).toBeGreaterThan(0);
  expect(crossing).toEqual([]);
});

it('rejects a missing front image instead of generating a blank slot', async () => {
  await expect(
    generatePrintPdf({
      mode: 'fronts',
      sheets: [{ sheetIndex: 0, cardIds: ['missing.png'] }],
      cardsById: {},
      backAsset: null,
      settings: DEFAULT_SETTINGS,
      prepareCardImage: async () => ({ bytes: ONE_PIXEL_PNG, format: 'png' }),
    })
  ).rejects.toThrow('Card image is missing: missing.png');
});
