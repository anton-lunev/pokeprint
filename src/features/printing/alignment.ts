import type { FlipEdge, PlacedSlot, PrintSettings } from '@/shared/types';
import { computeSheetGeometry, mirrorSlotForBack } from '@/features/sheets/printLayout';

/**
 * How far the test lines sit from their edges on the front. Far enough in to clear every
 * printer's no-print strip (up to 6.4 mm) plus a few mm of misregistration.
 */
export const MEASURE_LINE_MM = 15;

export type SheetEdge = 'top' | 'right' | 'bottom' | 'left';

/** One side's measurement lines, in that side's page coordinates (mm from top-left). */
export interface SideLines {
  /** Vertical line A. */
  aX: number;
  /** Horizontal line B. */
  bY: number;
  /** Where Edge A (the front's left edge) is on this side. */
  edgeA: SheetEdge;
  /** Where Edge B (the front's top edge) is on this side. */
  edgeB: SheetEdge;
}

export interface MeasurementLines {
  front: SideLines;
  back: SideLines;
}

export interface Measurements {
  frontA: number;
  backA: number;
  frontB: number;
  backB: number;
}

export interface Offset {
  x: number;
  y: number;
}

/** Where Edge A / Edge B end up on the back after turning the sheet over. */
export function backEdges(flipEdge: FlipEdge): { edgeA: SheetEdge; edgeB: SheetEdge } {
  // A long-edge flip swaps left and right; a short-edge flip swaps top and bottom.
  return flipEdge === 'long' ? { edgeA: 'right', edgeB: 'top' } : { edgeA: 'left', edgeB: 'bottom' };
}

/**
 * The A and B lines for both sides. The back's lines go through mirrorSlotForBack, so they get
 * the exact mirroring and back shift the card backs get.
 */
export function measurementLines(settings: PrintSettings): MeasurementLines {
  const geometry = computeSheetGeometry(settings);
  // A zero-size slot is just a point; mirroring the line crossing gives both back lines.
  const point: PlacedSlot = {
    slotIndex: 0,
    cardId: 'measure',
    trimRect: { x: MEASURE_LINE_MM, y: MEASURE_LINE_MM, width: 0, height: 0 },
    bleedRect: { x: MEASURE_LINE_MM, y: MEASURE_LINE_MM, width: 0, height: 0 },
    rotationCW: 0,
  };
  const back = mirrorSlotForBack(point, geometry, settings).trimRect;
  return {
    front: { aX: MEASURE_LINE_MM, bY: MEASURE_LINE_MM, edgeA: 'left', edgeB: 'top' },
    back: { aX: back.x, bY: back.y, ...backEdges(settings.flipEdge) },
  };
}

function roundTenth(mm: number): number {
  // `|| 0` turns -0 into 0 so it never shows as "-0.0".
  return Math.round(mm * 10) / 10 || 0;
}

/**
 * The back shift that puts the back's lines on top of the front's.
 *
 * Every measurement is taken from the same physical edge, so `back - front` is how far the back
 * sits from where it should, in the front's frame. On the axis the flip mirrors, moving the back
 * page right moves it left as seen from the front, so the sign flips:
 * long edge mirrors X, short edge mirrors Y.
 */
export function correctedBackOffsets(current: Offset, flipEdge: FlipEdge, m: Measurements): Offset {
  const errorA = m.backA - m.frontA;
  const errorB = m.backB - m.frontB;
  return flipEdge === 'long'
    ? { x: roundTenth(current.x + errorA), y: roundTenth(current.y - errorB) }
    : { x: roundTenth(current.x - errorA), y: roundTenth(current.y + errorB) };
}
