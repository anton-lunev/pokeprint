import { describe, expect, it } from 'vitest';
import type { FlipEdge, PrintSettings } from '@/shared/types';
import { DEFAULT_SETTINGS } from '@/features/sheets/presets';
import { computeSheetGeometry, computeSheetSlots } from '@/features/sheets/printLayout';
import {
  MEASURE_LINE_MM,
  correctedBackOffsets,
  measurementLines,
  type Measurements,
  type Offset,
  type SheetEdge,
} from './alignment';

/**
 * A printer that misplaces each side by a fixed amount, in that side's own page frame (what the
 * printer sees as it feeds the sheet). Physical positions are tracked in the front's frame:
 * mm from the front's left (Edge A) and top (Edge B) edges.
 */
interface Printer {
  front: Offset;
  back: Offset;
}

function geometryOf(settings: PrintSettings) {
  const { paperWidthMm: w, paperHeightMm: h } = computeSheetGeometry(settings);
  return { w, h };
}

/** Where a point printed on the back page lands, in the front's frame. */
function backToFrontFrame(settings: PrintSettings, printer: Printer, x: number, y: number) {
  const { w, h } = geometryOf(settings);
  const px = x + printer.back.x;
  const py = y + printer.back.y;
  // Turning the sheet over: long edge mirrors left/right, short edge mirrors top/bottom.
  return settings.flipEdge === 'long' ? { x: w - px, y: py } : { x: px, y: h - py };
}

/** Distance from a side's edge to a point given in that side's own physical frame. */
function distanceFrom(edge: SheetEdge, x: number, y: number, w: number, h: number): number {
  switch (edge) {
    case 'left':
      return x;
    case 'right':
      return w - x;
    case 'top':
      return y;
    case 'bottom':
      return h - y;
  }
}

/** What a user with a ruler reads off the test sheet, following the printed edge labels. */
function measure(settings: PrintSettings, printer: Printer): Measurements {
  const { w, h } = geometryOf(settings);
  const { front, back } = measurementLines(settings);
  // The back's lines in the back's own physical frame (as the user sees that side).
  const backA = back.aX + printer.back.x;
  const backB = back.bY + printer.back.y;
  return {
    frontA: distanceFrom(front.edgeA, front.aX + printer.front.x, 0, w, h),
    frontB: distanceFrom(front.edgeB, 0, front.bY + printer.front.y, w, h),
    backA: distanceFrom(back.edgeA, backA, 0, w, h),
    backB: distanceFrom(back.edgeB, 0, backB, w, h),
  };
}

/** How far each back card lands from its front, in the front's frame. */
function cardResiduals(settings: PrintSettings, printer: Printer): Offset[] {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
  const { frontSlots, backSlots } = computeSheetSlots(settings, ids);
  return frontSlots.map((front, i) => {
    const f = front.trimRect;
    const b = backSlots[i].trimRect;
    const frontCenter = { x: f.x + f.width / 2 + printer.front.x, y: f.y + f.height / 2 + printer.front.y };
    const backCenter = backToFrontFrame(settings, printer, b.x + b.width / 2, b.y + b.height / 2);
    return { x: backCenter.x - frontCenter.x, y: backCenter.y - frontCenter.y };
  });
}

function calibrate(settings: PrintSettings, printer: Printer): PrintSettings {
  const next = correctedBackOffsets(
    { x: settings.backOffsetXMm, y: settings.backOffsetYMm },
    settings.flipEdge,
    measure(settings, printer)
  );
  return { ...settings, backOffsetXMm: next.x, backOffsetYMm: next.y };
}

const PAPERS = ['photo-4x6-2up', 'photo-4x6-1up', 'letter-9up', 'a4-9up'];
const FLIPS: FlipEdge[] = ['long', 'short'];
// Back lands 0.8 mm right and 0.5 mm higher than asked; the front is a little off too.
const PRINTER: Printer = { front: { x: 0.3, y: -0.2 }, back: { x: 0.8, y: -0.5 } };

describe('measurementLines', () => {
  it('puts the front lines at the fixed distance from the left and top edges', () => {
    const { front } = measurementLines(DEFAULT_SETTINGS);
    expect(front).toEqual({ aX: MEASURE_LINE_MM, bY: MEASURE_LINE_MM, edgeA: 'left', edgeB: 'top' });
  });

  it.each(FLIPS)('with no misregistration, the back lines land right behind the front ones (%s edge)', (flipEdge) => {
    const settings = { ...DEFAULT_SETTINGS, flipEdge };
    const still: Printer = { front: { x: 0, y: 0 }, back: { x: 0, y: 0 } };
    const m = measure(settings, still);
    expect(m.backA).toBeCloseTo(m.frontA);
    expect(m.backB).toBeCloseTo(m.frontB);
  });

  it('applies the back shift the same way the card backs get it', () => {
    const base = { ...DEFAULT_SETTINGS, flipEdge: 'long' as const };
    const shifted = { ...base, backOffsetXMm: 1.5, backOffsetYMm: -0.7 };
    expect(measurementLines(shifted).back.aX - measurementLines(base).back.aX).toBeCloseTo(1.5);
    expect(measurementLines(shifted).back.bY - measurementLines(base).back.bY).toBeCloseTo(-0.7);
  });

  it('marks Edge A and Edge B where they end up after each flip', () => {
    expect(measurementLines({ ...DEFAULT_SETTINGS, flipEdge: 'long' }).back).toMatchObject({
      edgeA: 'right',
      edgeB: 'top',
    });
    expect(measurementLines({ ...DEFAULT_SETTINGS, flipEdge: 'short' }).back).toMatchObject({
      edgeA: 'left',
      edgeB: 'bottom',
    });
  });
});

describe('correctedBackOffsets', () => {
  for (const paperPresetId of PAPERS) {
    for (const flipEdge of FLIPS) {
      for (const start of [
        { x: 0, y: 0 },
        { x: 0.4, y: -0.2 },
        { x: -1.3, y: 2.1 },
      ]) {
        it(`cancels a known misregistration (${paperPresetId}, ${flipEdge} edge, start ${start.x}/${start.y})`, () => {
          const settings: PrintSettings = {
            ...DEFAULT_SETTINGS,
            paperPresetId,
            flipEdge,
            backOffsetXMm: start.x,
            backOffsetYMm: start.y,
          };
          // Off before calibrating...
          const before = measure(settings, PRINTER);
          expect(Math.abs(before.backA - before.frontA) + Math.abs(before.backB - before.frontB)).toBeGreaterThan(0.5);

          const fixed = calibrate(settings, PRINTER);

          // ...and dead on after: the test lines and every card.
          const after = measure(fixed, PRINTER);
          expect(after.backA).toBeCloseTo(after.frontA, 6);
          expect(after.backB).toBeCloseTo(after.frontB, 6);
          for (const r of cardResiduals(fixed, PRINTER)) {
            expect(r.x).toBeCloseTo(0, 6);
            expect(r.y).toBeCloseTo(0, 6);
          }
        });
      }
    }
  }

  it('is a no-op once aligned', () => {
    const settings = { ...DEFAULT_SETTINGS, backOffsetXMm: 0.4, backOffsetYMm: -0.2 };
    expect(correctedBackOffsets({ x: 0.4, y: -0.2 }, 'long', { frontA: 15, backA: 15, frontB: 15, backB: 15 })).toEqual(
      { x: 0.4, y: -0.2 }
    );
    const once = calibrate(settings, PRINTER);
    expect(calibrate(once, PRINTER)).toEqual(once);
  });

  it('rounds to 0.1 mm, leaving under 0.05 mm of error', () => {
    const printer: Printer = { front: { x: 0.13, y: 0.07 }, back: { x: -0.67, y: 0.44 } };
    for (const flipEdge of FLIPS) {
      const fixed = calibrate({ ...DEFAULT_SETTINGS, flipEdge }, printer);
      expect(Number.isInteger(Math.round(fixed.backOffsetXMm * 10 * 1e6) / 1e6)).toBe(true);
      const after = measure(fixed, printer);
      expect(Math.abs(after.backA - after.frontA)).toBeLessThanOrEqual(0.05 + 1e-9);
      expect(Math.abs(after.backB - after.frontB)).toBeLessThanOrEqual(0.05 + 1e-9);
    }
  });

  it('maps signs per flip edge', () => {
    const m = { frontA: 15, backA: 15.5, frontB: 15, backB: 14.8 };
    expect(correctedBackOffsets({ x: 0, y: 0 }, 'long', m)).toEqual({ x: 0.5, y: 0.2 });
    expect(correctedBackOffsets({ x: 0, y: 0 }, 'short', m)).toEqual({ x: -0.5, y: -0.2 });
  });

  it('never returns -0', () => {
    const r = correctedBackOffsets({ x: 0.01, y: 0 }, 'long', { frontA: 15, backA: 14.99, frontB: 15, backB: 15 });
    expect(Object.is(r.x, -0)).toBe(false);
    expect(Object.is(r.y, -0)).toBe(false);
  });
});
