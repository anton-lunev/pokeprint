import type {
  ImageFitMode,
  ImageFitRect,
  PaperMargins,
  PdfDrawOptions,
  PlacedSlot,
  PrintSettings,
  QueueEntry,
  RectMm,
  SheetGeometry,
  SheetPlan,
} from '@/shared/types';
import { getCardSizePreset, getPaperPreset } from './presets';

export const MAX_GAP_MM = 50;

export function clampGapMm(gap: number): number {
  return Number.isNaN(gap) ? 0 : Math.max(0, Math.min(MAX_GAP_MM, gap));
}

const MM_TO_PT = 72 / 25.4;

export function mmToPt(mm: number): number {
  return mm * MM_TO_PT;
}

/**
 * Computes how an image of any dimension fits into a target card box WITHOUT
 * ever cropping any pixels.
 */
export function computeImageFitRect(
  imgW: number,
  imgH: number,
  targetW: number,
  targetH: number,
  fitMode: ImageFitMode,
  autoRotateLandscape: boolean
): ImageFitRect {
  const safeImgW = Math.max(1, imgW);
  const safeImgH = Math.max(1, imgH);
  const safeTargetW = Math.max(1e-3, targetW);
  const safeTargetH = Math.max(1e-3, targetH);

  const shouldRotate = autoRotateLandscape && safeImgW > safeImgH && safeTargetH > safeTargetW;

  const effectiveImgWidth = shouldRotate ? safeImgH : safeImgW;
  const effectiveImgHeight = shouldRotate ? safeImgW : safeImgH;

  const imgRatio = effectiveImgWidth / effectiveImgHeight;
  const targetRatio = safeTargetW / safeTargetH;
  const aspectDiffPercent = (imgRatio / targetRatio - 1) * 100;

  if (fitMode === 'stretch') {
    return {
      rotated90: shouldRotate,
      effectiveImgWidth,
      effectiveImgHeight,
      drawX: 0,
      drawY: 0,
      drawW: safeTargetW,
      drawH: safeTargetH,
      aspectDiffPercent,
    };
  }

  const scale = Math.min(safeTargetW / effectiveImgWidth, safeTargetH / effectiveImgHeight);
  const drawW = effectiveImgWidth * scale;
  const drawH = effectiveImgHeight * scale;

  return {
    rotated90: shouldRotate,
    effectiveImgWidth,
    effectiveImgHeight,
    drawX: (safeTargetW - drawW) / 2,
    drawY: (safeTargetH - drawH) / 2,
    drawW,
    drawH,
    aspectDiffPercent,
  };
}

export function expandQueueToSheets(queue: QueueEntry[], slotsPerSheet: number): SheetPlan[] {
  const safeSlots = Math.max(1, slotsPerSheet);
  const expanded: string[] = [];

  for (const entry of queue) {
    const count = Math.max(0, Math.floor(entry.quantity));
    for (let i = 0; i < count; i += 1) {
      expanded.push(entry.cardId);
    }
  }

  const sheets: SheetPlan[] = [];
  for (let i = 0; i < expanded.length; i += safeSlots) {
    sheets.push({
      sheetIndex: sheets.length,
      cardIds: expanded.slice(i, i + safeSlots),
    });
  }
  return sheets;
}

/**
 * Card ids used to lay out the back side of a sheet. Every back is identical, so
 * filling all slots makes a partly-filled sheet immune to being re-fed the wrong
 * way round.
 */
export function backSideCardIds(settings: PrintSettings, cardIds: string[]): string[] {
  if (!settings.fillAllBackSlots) return cardIds;
  const preset = getPaperPreset(settings.paperPresetId);
  return Array.from({ length: preset.cols * preset.rows }, (_, i) => cardIds[i] ?? 'back');
}

/**
 * Starts the generic "Tight outer margin" warning, so it can be dropped once the printer's
 * real margins are known and checked instead (see printableArea.ts).
 */
export const TIGHT_MARGIN_WARNING = 'Tight outer margin';

export function computeSheetGeometry(settings: PrintSettings): SheetGeometry {
  const paperPreset = getPaperPreset(settings.paperPresetId);
  const scaleFactor = Math.max(0.5, Math.min(1.5, settings.scalePercent / 100));

  const effCardWidthMm = Math.max(10, settings.cardWidthMm) * scaleFactor;
  const effCardHeightMm = Math.max(10, settings.cardHeightMm) * scaleFactor;

  const isRotated = paperPreset.frontRotation === 90;
  const slotWidthMm = isRotated ? effCardHeightMm : effCardWidthMm;
  const slotHeightMm = isRotated ? effCardWidthMm : effCardHeightMm;

  const gapMm = clampGapMm(settings.gapMm);
  const totalGridW = paperPreset.cols * slotWidthMm + Math.max(0, paperPreset.cols - 1) * gapMm;
  const totalGridH = paperPreset.rows * slotHeightMm + Math.max(0, paperPreset.rows - 1) * gapMm;

  const marginXMm = (paperPreset.widthMm - totalGridW) / 2;
  const marginYMm = (paperPreset.heightMm - totalGridH) / 2;

  const halfGapX = paperPreset.cols > 1 ? gapMm / 2 : Number.POSITIVE_INFINITY;
  const halfGapY = paperPreset.rows > 1 ? gapMm / 2 : Number.POSITIVE_INFINITY;

  const maxSafeBleedMm = Math.max(0, Math.min(marginXMm, marginYMm, halfGapX, halfGapY));

  const effectiveBackBleedMm = Math.max(0, Math.min(settings.backBleedMm, maxSafeBleedMm));
  const effectiveFrontBleedMm = Math.max(0, Math.min(settings.frontBleedMm, maxSafeBleedMm));

  const warnings: string[] = [];
  if (marginXMm < 0 || marginYMm < 0) {
    warnings.push(
      `Cards exceed paper bounds (margins ${marginXMm.toFixed(1)} × ${marginYMm.toFixed(1)} mm). Reduce gap or switch paper.`
    );
  } else if (marginXMm < 3.0 || marginYMm < 3.0) {
    warnings.push(
      `${TIGHT_MARGIN_WARNING} (${Math.min(marginXMm, marginYMm).toFixed(1)} mm). Some non-borderless printers clip within 3 mm of edges.`
    );
  }

  return {
    paperPreset,
    paperWidthMm: paperPreset.widthMm,
    paperHeightMm: paperPreset.heightMm,
    effCardWidthMm,
    effCardHeightMm,
    slotWidthMm,
    slotHeightMm,
    marginXMm,
    marginYMm,
    effectiveBackBleedMm,
    effectiveFrontBleedMm,
    warnings,
  };
}

function expandRect(rect: RectMm, bleedMm: number): RectMm {
  return {
    x: rect.x - bleedMm,
    y: rect.y - bleedMm,
    width: rect.width + 2 * bleedMm,
    height: rect.height + 2 * bleedMm,
  };
}

export function mirrorSlotForBack(frontSlot: PlacedSlot, geometry: SheetGeometry, settings: PrintSettings): PlacedSlot {
  const { trimRect, rotationCW } = frontSlot;
  const { paperWidthMm, paperHeightMm, effectiveBackBleedMm } = geometry;
  const { flipEdge, backOffsetXMm, backOffsetYMm } = settings;

  let bx: number;
  let by: number;
  let backRot: PlacedSlot['rotationCW'];

  if (flipEdge === 'long') {
    // Flip Left <-> Right across the vertical center axis of the portrait sheet
    bx = paperWidthMm - (trimRect.x + trimRect.width) + backOffsetXMm;
    by = trimRect.y + backOffsetYMm;
    backRot = ((360 - rotationCW) % 360) as PlacedSlot['rotationCW'];
  } else {
    // Flip Top <-> Bottom across the horizontal center axis of the portrait sheet
    bx = trimRect.x + backOffsetXMm;
    by = paperHeightMm - (trimRect.y + trimRect.height) + backOffsetYMm;
    backRot = ((180 - rotationCW + 360) % 360) as PlacedSlot['rotationCW'];
  }

  const backTrimRect: RectMm = {
    x: bx,
    y: by,
    width: trimRect.width,
    height: trimRect.height,
  };

  return {
    slotIndex: frontSlot.slotIndex,
    cardId: frontSlot.cardId,
    trimRect: backTrimRect,
    bleedRect: expandRect(backTrimRect, effectiveBackBleedMm),
    rotationCW: backRot,
  };
}

export function computeSheetSlots(
  settings: PrintSettings,
  cardIds: string[]
): {
  geometry: SheetGeometry;
  frontSlots: PlacedSlot[];
  backSlots: PlacedSlot[];
} {
  const geometry = computeSheetGeometry(settings);
  const { paperPreset, marginXMm, marginYMm, slotWidthMm, slotHeightMm } = geometry;

  const frontSlots: PlacedSlot[] = [];
  const backSlots: PlacedSlot[] = [];

  const gapMm = clampGapMm(settings.gapMm);
  const maxSlots = paperPreset.cols * paperPreset.rows;
  const count = Math.min(cardIds.length, maxSlots);

  for (let i = 0; i < count; i += 1) {
    const row = Math.floor(i / paperPreset.cols);
    const col = i % paperPreset.cols;

    const x = marginXMm + col * (slotWidthMm + gapMm);
    const y = marginYMm + row * (slotHeightMm + gapMm);

    const trimRect: RectMm = {
      x,
      y,
      width: slotWidthMm,
      height: slotHeightMm,
    };

    const frontSlot: PlacedSlot = {
      slotIndex: i,
      cardId: cardIds[i],
      trimRect,
      bleedRect: expandRect(trimRect, geometry.effectiveFrontBleedMm),
      rotationCW: paperPreset.frontRotation,
    };

    frontSlots.push(frontSlot);

    backSlots.push(mirrorSlotForBack(frontSlot, geometry, settings));
  }

  return { geometry, frontSlots, backSlots };
}

/**
 * Converts a top-left mm bounding box and clockwise rotation into pdf-lib's (@cantoo/pdf-lib)
 * bottom-left PDF point coordinates + counter-clockwise rotation angle.
 */
export function computePdfImageDrawOptions(
  rectMm: RectMm,
  paperHeightMm: number,
  unrotatedWidthMm: number,
  unrotatedHeightMm: number,
  rotationCW: PlacedSlot['rotationCW']
): PdfDrawOptions {
  const pdfLeft = mmToPt(rectMm.x);
  const pdfBottom = mmToPt(paperHeightMm - rectMm.y - rectMm.height);
  const boxW = mmToPt(rectMm.width);
  const boxH = mmToPt(rectMm.height);
  const width = mmToPt(unrotatedWidthMm);
  const height = mmToPt(unrotatedHeightMm);

  switch (rotationCW) {
    case 0:
      return { x: pdfLeft, y: pdfBottom, width, height, rotateDegrees: 0 };
    case 90:
      return { x: pdfLeft, y: pdfBottom + boxH, width, height, rotateDegrees: -90 };
    case 180:
      return {
        x: pdfLeft + boxW,
        y: pdfBottom + boxH,
        width,
        height,
        rotateDegrees: 180,
      };
    case 270:
      return { x: pdfLeft + boxW, y: pdfBottom, width, height, rotateDegrees: 90 };
  }
}

/** Rounded-corner radius of the card at the current scale. */
export function cardCornerRadiusMm(settings: PrintSettings): number {
  const { cornerRadiusMm } = getCardSizePreset(settings.cardSizePresetId);
  return cornerRadiusMm * (Math.max(50, settings.scalePercent) / 100);
}

const FOOTER_BASELINE_MM = 5.8;

/** Baseline distance from the bottom of the page, or null when the footer doesn't fit. */
export function sheetFooterBaselineMm(
  settings: PrintSettings,
  geometry: SheetGeometry,
  slots: readonly PlacedSlot[],
  margins?: PaperMargins
): number | null {
  if (!settings.showSheetFooter) return null;
  const baseline = Math.max(FOOTER_BASELINE_MM, (margins?.bottom ?? 0) + 0.8);
  // Allow room for the glyphs and separation from the artwork.
  const top = geometry.paperHeightMm - baseline - 2.7;
  if (top < (margins?.top ?? 0)) return null;
  return slots.some(({ bleedRect }) => bleedRect.y + bleedRect.height > top) ? null : baseline;
}

export function sheetFooterText(
  side: 'front' | 'back',
  sheetIndex: number,
  totalSheets: number,
  settings: PrintSettings,
  geometry: SheetGeometry
): string {
  const sheet = `Sheet ${sheetIndex + 1}/${totalSheets}`;
  return side === 'front'
    ? `${sheet} · FRONT · ${geometry.paperPreset.shortLabel} · ${geometry.effCardWidthMm.toFixed(1)}×${geometry.effCardHeightMm.toFixed(1)}mm`
    : `${sheet} · BACK · flip ${settings.flipEdge} edge`;
}

/** The four trim corners, each with the outward direction its crop-mark arms point. */
function trimCorners(rect: RectMm): Array<{ cx: number; cy: number; dx: -1 | 1; dy: -1 | 1 }> {
  const { x, y, width, height } = rect;
  return [
    { cx: x, cy: y, dx: -1, dy: -1 },
    { cx: x + width, cy: y, dx: 1, dy: -1 },
    { cx: x, cy: y + height, dx: -1, dy: 1 },
    { cx: x + width, cy: y + height, dx: 1, dy: 1 },
  ];
}

export interface CutGuideSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dashed: boolean;
}

// Include the stroke width so a line just outside a neighboring trim still clears it.
const GUIDE_CLEARANCE_MM = 0.1;
const MIN_GUIDE_MM = 1e-4;

type GuideOrientation = 'horizontal' | 'vertical';

function subtractInterval(
  intervals: Array<[number, number]>,
  cutStart: number,
  cutEnd: number
): Array<[number, number]> {
  const next: Array<[number, number]> = [];
  for (const [start, end] of intervals) {
    const leftEnd = Math.min(end, cutStart);
    if (leftEnd - start > MIN_GUIDE_MM) next.push([start, leftEnd]);
    const rightStart = Math.max(start, cutEnd);
    if (end - rightStart > MIN_GUIDE_MM) next.push([rightStart, end]);
  }
  return next;
}

function clipGuideIntervals(
  slots: readonly PlacedSlot[],
  owner: PlacedSlot,
  orientation: GuideOrientation,
  fixed: number,
  from: number,
  to: number,
  axisMax: number
): Array<[number, number]> {
  const lo = Math.max(0, Math.min(from, to));
  const hi = Math.min(axisMax, Math.max(from, to));
  if (hi - lo <= MIN_GUIDE_MM) return [];

  let intervals: Array<[number, number]> = [[lo, hi]];
  for (const neighbor of slots) {
    if (neighbor === owner) continue;
    const { x, y, width, height } = neighbor.trimRect;
    const [along, across, extent, span] = orientation === 'horizontal' ? [x, y, width, height] : [y, x, height, width];
    if (fixed < across - GUIDE_CLEARANCE_MM || fixed > across + span + GUIDE_CLEARANCE_MM) continue;
    intervals = subtractInterval(intervals, along - GUIDE_CLEARANCE_MM, along + extent + GUIDE_CLEARANCE_MM);
  }
  return intervals;
}

/** Guides in page coordinates, with all occupied trim boxes removed from the lines. */
export function cutGuideSegments(
  slots: readonly PlacedSlot[],
  geometry: SheetGeometry,
  bleedMm: number,
  style: PrintSettings['cropMarks']
): CutGuideSegment[] {
  if (style === 'none') return [];
  const { paperWidthMm: w, paperHeightMm: h } = geometry;
  const gap = bleedMm > 0.2 ? Math.min(3.5, bleedMm + 0.3) : 0.8;
  const length = 2.5;
  const segments: CutGuideSegment[] = [];
  const seen = new Set<string>();

  const addGuide = (
    slot: PlacedSlot,
    orientation: GuideOrientation,
    fixed: number,
    from: number,
    to: number,
    kind: 'solid' | 'dashed'
  ) => {
    const isHorizontal = orientation === 'horizontal';
    if (fixed < 0 || fixed > (isHorizontal ? h : w)) return;
    const intervals = clipGuideIntervals(slots, slot, orientation, fixed, from, to, isHorizontal ? w : h);
    const dashed = kind === 'dashed';
    for (const [start, end] of intervals) {
      const key = [orientation, kind, fixed.toFixed(4), start.toFixed(4), end.toFixed(4)].join(':');
      if (seen.has(key)) continue;
      seen.add(key);
      segments.push(
        isHorizontal
          ? { x1: start, y1: fixed, x2: end, y2: fixed, dashed }
          : { x1: fixed, y1: start, x2: fixed, y2: end, dashed }
      );
    }
  };

  for (const slot of slots) {
    const { x, y, width, height } = slot.trimRect;
    for (const { cx, cy, dx, dy } of trimCorners(slot.trimRect)) {
      addGuide(slot, 'horizontal', cy, cx + dx * gap, cx + dx * (gap + length), 'solid');
      addGuide(slot, 'vertical', cx, cy + dy * gap, cy + dy * (gap + length), 'solid');
    }
    if (style !== 'full') continue;
    for (const row of [y, y + height]) {
      addGuide(slot, 'horizontal', row, 0, Math.max(0, x - gap), 'dashed');
      addGuide(slot, 'horizontal', row, Math.min(w, x + width + gap), w, 'dashed');
    }
    for (const col of [x, x + width]) {
      addGuide(slot, 'vertical', col, 0, Math.max(0, y - gap), 'dashed');
      addGuide(slot, 'vertical', col, Math.min(h, y + height + gap), h, 'dashed');
    }
  }
  return segments;
}

export function roundedCornerGuideSegments(trimRect: RectMm, radiusMm: number): CutGuideSegment[] {
  const { x, y, width, height } = trimRect;
  const r = Math.min(radiusMm, width / 4, height / 4);
  if (r <= 0.2) return [];
  const steps = 6;
  const corners = [
    { cx: x + r, cy: y + r, start: Math.PI },
    { cx: x + width - r, cy: y + r, start: Math.PI * 1.5 },
    { cx: x + width - r, cy: y + height - r, start: 0 },
    { cx: x + r, cy: y + height - r, start: Math.PI * 0.5 },
  ];
  return corners.flatMap(({ cx, cy, start }) => {
    const point = (step: number) => {
      const angle = start + (Math.PI / 2) * (step / steps);
      return { x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r };
    };
    return Array.from({ length: steps }, (_, step) => {
      const a = point(step);
      const b = point(step + 1);
      return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, dashed: false };
    });
  });
}
