import { PDFDocument, StandardFonts, degrees, rgb, type PDFImage, type PDFPage } from '@cantoo/pdf-lib';
import type { CardAsset, PaperMargins, PdfExportMode, PlacedSlot, PrintSettings, SheetPlan } from '@/shared/types';
import {
  backSideCardIds,
  cardCornerRadiusMm,
  computePdfImageDrawOptions,
  computeSheetGeometry,
  computeSheetSlots,
  cutGuideSegments,
  sheetFooterBaselineMm,
  mmToPt,
  roundedCornerGuideSegments,
  sheetFooterText,
} from '@/features/sheets/printLayout';
import type { PrepareCardImageOptions, PreparedCardImage } from './imageProcessing';
import { measurementLines, type SheetEdge } from './alignment';

interface GeneratePrintPdfParams {
  mode: PdfExportMode;
  sheets: SheetPlan[];
  cardsById: Record<string, CardAsset>;
  backAsset: CardAsset | null;
  settings: PrintSettings;
  margins?: PaperMargins;
  totalSheets?: number;
  prepareCardImage: (asset: CardAsset, options: PrepareCardImageOptions) => Promise<PreparedCardImage>;
}

function toPdfPt(xMm: number, yMm: number, paperHeightMm: number) {
  return {
    x: mmToPt(xMm),
    y: mmToPt(paperHeightMm - yMm),
  };
}

async function embedPreparedImage(pdfDoc: PDFDocument, prepared: PreparedCardImage): Promise<PDFImage> {
  return prepared.format === 'png' ? pdfDoc.embedPng(prepared.bytes) : pdfDoc.embedJpg(prepared.bytes);
}

export async function generatePrintPdf({
  mode,
  sheets,
  cardsById,
  backAsset,
  settings,
  prepareCardImage,
  margins,
  totalSheets = sheets.length,
}: GeneratePrintPdfParams): Promise<Uint8Array> {
  if (sheets.length === 0) {
    throw new Error('Add at least one card to the print queue before generating a PDF.');
  }

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const geometry = computeSheetGeometry(settings);
  const capacity = geometry.paperPreset.cols * geometry.paperPreset.rows;
  if (sheets.some((sheet) => sheet.cardIds.length === 0 || sheet.cardIds.length > capacity)) {
    throw new Error('The sheet plan does not match the selected paper size.');
  }
  const pageWidthPt = mmToPt(geometry.paperWidthMm);
  const pageHeightPt = mmToPt(geometry.paperHeightMm);

  const cornerRadiusMm = cardCornerRadiusMm(settings);

  const frontImageCache = new Map<string, PDFImage>();
  let backImage: PDFImage | null = null;

  const imageOptions = (bleedMm: number, fillCornersWithBorder: boolean): PrepareCardImageOptions => ({
    cardWidthMm: geometry.effCardWidthMm,
    cardHeightMm: geometry.effCardHeightMm,
    bleedMm,
    fillCornersWithBorder,
    fitMode: settings.imageFitMode,
    autoRotateLandscape: settings.autoRotateLandscape,
  });

  const getFrontImage = async (asset: CardAsset): Promise<PDFImage> => {
    const cached = frontImageCache.get(asset.id);
    if (cached) return cached;
    const prepared = await prepareCardImage(asset, imageOptions(geometry.effectiveFrontBleedMm, false));
    const embedded = await embedPreparedImage(pdfDoc, prepared);
    frontImageCache.set(asset.id, embedded);
    return embedded;
  };

  const getBackImage = async (): Promise<PDFImage> => {
    if (backImage) return backImage;
    if (!backAsset) {
      throw new Error('No card back image (Back.png) is loaded.');
    }
    const prepared = await prepareCardImage(backAsset, imageOptions(geometry.effectiveBackBleedMm, true));
    backImage = await embedPreparedImage(pdfDoc, prepared);
    return backImage;
  };

  const drawCardImage = (page: PDFPage, image: PDFImage, slot: PlacedSlot, bleedMm: number) => {
    const drawOpts = computePdfImageDrawOptions(
      slot.bleedRect,
      geometry.paperHeightMm,
      geometry.effCardWidthMm + 2 * bleedMm,
      geometry.effCardHeightMm + 2 * bleedMm,
      slot.rotationCW
    );
    page.drawImage(image, {
      x: drawOpts.x,
      y: drawOpts.y,
      width: drawOpts.width,
      height: drawOpts.height,
      rotate: degrees(drawOpts.rotateDegrees),
    });
  };

  const drawCropMarks = (page: PDFPage, slots: PlacedSlot[], bleedMm: number) => {
    for (const { x1, y1, x2, y2, dashed } of cutGuideSegments(slots, geometry, bleedMm, settings.cropMarks)) {
      const shade = dashed ? 0.55 : 0.14;
      page.drawLine({
        start: toPdfPt(x1, y1, geometry.paperHeightMm),
        end: toPdfPt(x2, y2, geometry.paperHeightMm),
        thickness: dashed ? 0.25 : 0.35,
        color: rgb(shade, shade, shade),
        dashArray: dashed ? [2, 2] : undefined,
      });
    }
  };

  const drawFooter = (page: PDFPage, side: 'front' | 'back', sheet: SheetPlan, slots: PlacedSlot[]) => {
    const baseline = sheetFooterBaselineMm(settings, geometry, slots, margins);
    if (baseline === null) return;
    const label = sheetFooterText(side, sheet.sheetIndex, totalSheets, settings, geometry);
    const size = 5.5;
    const textWidth = font.widthOfTextAtSize(label, size);
    const x = (pageWidthPt - textWidth) / 2;
    if (x < mmToPt(Math.max(margins?.left ?? 0, margins?.right ?? 0))) return;
    page.drawText(label, {
      x,
      y: mmToPt(baseline),
      size,
      font,
      color: rgb(0.55, 0.55, 0.55),
    });
  };

  const drawRoundedCornerGuides = (page: PDFPage, slot: PlacedSlot) => {
    if (!settings.roundCornerGuides) return;
    for (const { x1, y1, x2, y2 } of roundedCornerGuideSegments(slot.trimRect, cornerRadiusMm)) {
      page.drawLine({
        start: toPdfPt(x1, y1, geometry.paperHeightMm),
        end: toPdfPt(x2, y2, geometry.paperHeightMm),
        thickness: 0.3,
        color: rgb(0.35, 0.35, 0.35),
      });
    }
  };

  const renderFrontPage = async (sheet: SheetPlan) => {
    const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    const { frontSlots } = computeSheetSlots(settings, sheet.cardIds);

    for (const slot of frontSlots) {
      const asset = Object.hasOwn(cardsById, slot.cardId) ? cardsById[slot.cardId] : undefined;
      if (!asset) throw new Error(`Card image is missing: ${slot.cardId}`);
      drawCardImage(page, await getFrontImage(asset), slot, geometry.effectiveFrontBleedMm);

      drawRoundedCornerGuides(page, slot);
    }

    drawCropMarks(page, frontSlots, geometry.effectiveFrontBleedMm);
    drawFooter(page, 'front', sheet, frontSlots);
  };

  const renderBackPage = async (sheet: SheetPlan) => {
    const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    const { backSlots } = computeSheetSlots(settings, backSideCardIds(settings, sheet.cardIds));
    const sharedBack = await getBackImage();

    for (const slot of backSlots) {
      drawCardImage(page, sharedBack, slot, geometry.effectiveBackBleedMm);
    }

    if (settings.cropMarksOnBack) drawCropMarks(page, backSlots, geometry.effectiveBackBleedMm);
    drawFooter(page, 'back', sheet, backSlots);
  };

  for (const sheet of sheets) {
    if (mode !== 'backs') await renderFrontPage(sheet);
    if (mode !== 'fronts') await renderBackPage(sheet);
  }

  pdfDoc.setTitle(`PokePrint ${mode.toUpperCase()} (${geometry.paperPreset.shortLabel})`);
  pdfDoc.setCreator('PokePrint Studio');
  return pdfDoc.save();
}

export async function generateCalibrationPdf(settings: PrintSettings, side: 'front' | 'back'): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const geometry = computeSheetGeometry(settings);
  const { cols, rows } = geometry.paperPreset;
  const dummyIds = Array.from({ length: cols * rows }, (_, i) => `cal-${i}`);
  const { frontSlots, backSlots } = computeSheetSlots(settings, dummyIds);
  const lines = measurementLines(settings);

  const paperW = geometry.paperWidthMm;
  const paperH = geometry.paperHeightMm;
  const page = pdfDoc.addPage([mmToPt(paperW), mmToPt(paperH)]);
  const isFront = side === 'front';
  const color = isFront ? rgb(0.1, 0.1, 0.1) : rgb(0.82, 0.1, 0.52);
  const sideName = isFront ? 'FRONT' : 'BACK';
  // Rough glyph height (mm) of Helvetica caps at a point size, for placing text beside lines.
  const capMm = (size: number) => size * 0.26;

  const line = (x1: number, y1: number, x2: number, y2: number, thickness: number) =>
    page.drawLine({
      start: toPdfPt(x1, y1, paperH),
      end: toPdfPt(x2, y2, paperH),
      thickness,
      color,
    });

  /** Text from a baseline start in page mm; `vertical` reads bottom to top with glyphs left of x. */
  const text = (str: string, x: number, y: number, size: number, bold = false, vertical = false) =>
    page.drawText(str, {
      ...toPdfPt(x, y, paperH),
      size,
      font: bold ? boldFont : font,
      color,
      rotate: vertical ? degrees(90) : undefined,
    });

  const textWidthMm = (str: string, size: number, bold = false) =>
    ((bold ? boldFont : font).widthOfTextAtSize(str, size) * 25.4) / 72;

  const drawCrosshair = (slot: PlacedSlot, dashed: boolean, label: string) => {
    const { x, y, width, height } = slot.trimRect;
    const cx = x + width / 2;
    const cy = y + height / 2;

    page.drawRectangle({
      x: mmToPt(x),
      y: mmToPt(paperH - y - height),
      width: mmToPt(width),
      height: mmToPt(height),
      borderColor: color,
      borderWidth: 0.7,
      borderDashArray: dashed ? [4, 3] : undefined,
    });

    // Horizontal and vertical center lines across slot
    line(cx - 12, cy, cx + 12, cy, 0.6);
    line(cx, cy - 12, cx, cy + 12, 0.6);

    // 1mm calibration tick marks around center (-3mm to +3mm)
    for (let d = -3; d <= 3; d += 1) {
      if (d === 0) continue;
      const tickHalf = d % 2 === 0 ? 1.5 : 1.0;
      line(cx + d, cy - tickHalf, cx + d, cy + tickHalf, 0.35);
      line(cx - tickHalf, cy + d, cx + tickHalf, cy + d, 0.35);
    }

    // Under the crosshair rather than in a corner, so it never sits on the A or B line.
    text(label, cx - textWidthMm(label, 6.5, true) / 2, cy + 16, 6.5, true);
  };

  const { aX, bY, edgeA, edgeB } = isFront ? lines.front : lines.back;

  /** A triangle pointing at the paper edge plus its name, so both sides are measured from the same edge. */
  const drawEdgeMarker = (edge: SheetEdge, along: number, name: string) => {
    // Clear of the widest no-print strip (6.4 mm on Letter sides).
    const tipIn = 7;
    const baseIn = 9.5;
    const half = 1.6;
    const vertical = edge === 'left' || edge === 'right';
    // Point `inset` mm in from the edge and `t` mm along it.
    const at = (inset: number, t: number): [number, number] => {
      switch (edge) {
        case 'left':
          return [inset, along + t];
        case 'right':
          return [paperW - inset, along + t];
        case 'top':
          return [along + t, inset];
        case 'bottom':
          return [along + t, paperH - inset];
      }
    };
    const corners = [at(tipIn, 0), at(baseIn, -half), at(baseIn, half)];
    page.drawSvgPath(`M ${corners.map(([px, py]) => `${mmToPt(px)} ${mmToPt(py)}`).join(' L ')} Z`, {
      x: 0,
      y: mmToPt(paperH),
      color,
    });

    const size = 6;
    const glyphs = capMm(size);
    if (vertical) {
      // Reads upward from just past the triangle; rotated glyphs sit left of their baseline.
      const baselineX = edge === 'left' ? tipIn + glyphs : paperW - tipIn;
      text(name, baselineX, along - half - 1.2, size, true, true);
    } else {
      const baselineY = edge === 'top' ? tipIn + glyphs : paperH - tipIn;
      text(name, along + half + 1.2, baselineY, size, true);
    }
  };

  const drawMeasureLines = () => {
    const thickness = 0.6;
    const inset = 10;
    const gap = 1;
    const size = 5.5;
    const glyphs = capMm(size);

    line(aX, inset, aX, paperH - inset, thickness);
    line(inset, bY, paperW - inset, bY, thickness);

    // Each label sits between its line and the edge it is measured from.
    const labelA = `${sideName} A: measure from Edge A to this line`;
    const lenA = textWidthMm(labelA, size, true);
    const baselineX = edgeA === 'left' ? aX - gap : aX + gap + glyphs;
    text(labelA, baselineX, paperH * 0.68 + lenA / 2, size, true, true);

    // At the end of line B away from line A, so the two labels never cross.
    const labelB = `${sideName} B: measure from Edge B to this line`;
    const lenB = textWidthMm(labelB, size, true);
    const startX = aX < paperW / 2 ? paperW - inset - 2 - lenB : inset + 2;
    const baselineY = edgeB === 'top' ? bY - gap : bY + gap + glyphs;
    text(labelB, startX, baselineY, size, true);

    drawEdgeMarker(edgeA, paperH / 2, 'EDGE A');
    drawEdgeMarker(edgeB, paperW / 2, 'EDGE B');
  };

  /** Centered instruction lines along the edge Edge B is not on, shrunk to fit if needed. */
  const drawInstructions = (messages: string[]) => {
    const maxWidth = paperW - 16;
    const atBottom = edgeB === 'top';
    messages.forEach((msg, i) => {
      const size = Math.min(5, (5 * maxWidth) / textWidthMm(msg, 5));
      const row = atBottom ? messages.length - 1 - i : i;
      // Stays inside the 5 mm no-print strip and clear of the card outlines.
      const y = atBottom ? paperH - 6.2 - row * 2.1 : 7.4 + row * 2.1;
      text(msg, (paperW - textWidthMm(msg, size)) / 2, y, size);
    });
  };

  const turnPhrase = settings.flipEdge === 'long' ? 'sideways like a book (long edge)' : 'end over end (short edge)';

  if (isFront) {
    for (const slot of frontSlots) {
      drawCrosshair(
        slot,
        false,
        `FRONT #${slot.slotIndex + 1} · ${geometry.effCardWidthMm.toFixed(1)} x ${geometry.effCardHeightMm.toFixed(1)} mm`
      );
    }

    // 50 mm scale-check ruler just under line B: the top strip is taken by Edge B's marker.
    const rulerLenMm = Math.min(50, Math.max(20, paperW - 20));
    const rulerStartX = (paperW - rulerLenMm) / 2;
    const rulerY = bY + 7;
    line(rulerStartX, rulerY, rulerStartX + rulerLenMm, rulerY, 0.8);
    for (let mm = 0; mm <= rulerLenMm; mm += 10) {
      line(rulerStartX + mm, rulerY - 1, rulerStartX + mm, rulerY + 1, 0.5);
    }
    text(`${rulerLenMm} mm · check with a ruler · print at 100%`, rulerStartX, rulerY + 3.4, 5);

    drawMeasureLines();
    drawInstructions([`Next: turn this sheet over ${turnPhrase}, then print the test back.`]);
  } else {
    for (const slot of backSlots) {
      drawCrosshair(
        slot,
        true,
        `BACK #${slot.slotIndex + 1} · shift ${settings.backOffsetXMm.toFixed(1)}, ${settings.backOffsetYMm.toFixed(1)} mm`
      );
    }

    drawMeasureLines();
    drawInstructions([
      'Measure A and B on both sides from the marked edges, then enter them in PokéPrint. Thin paper: hold to a light.',
    ]);
  }

  pdfDoc.setTitle(`PokePrint Calibration (${side})`);
  return pdfDoc.save();
}
