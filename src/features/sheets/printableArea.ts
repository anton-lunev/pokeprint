import type { PaperMargins, PdfExportMode, PlacedSlot, PrintSettings, RectMm, SheetPlan } from '@/shared/types';
import type { DirectPrintTarget } from '@/features/printer/printer';
import { formatMm } from '@/shared/format';
import { getPaperPreset } from './presets';
import { backSideCardIds, clampGapMm, computeSheetSlots } from './printLayout';

export type SheetSide = 'front' | 'back';
export type PaperEdge = 'top' | 'right' | 'bottom' | 'left';

/** One side's cards reaching past one paper edge's printable limit. */
export interface EdgeOverrun {
  side: SheetSide;
  edge: PaperEdge;
  /** How far the worst card reaches into the no-print strip. */
  mm: number;
  slotIndexes: number[];
}

export type PrintableAreaFix = { kind: 'gap'; gapMm: number } | { kind: 'scale'; scalePercent: number };

export interface PrintableAreaReport {
  /** Card edges (trim) inside the no-print strip: these get cut. */
  problems: EdgeOverrun[];
  /** Only the bleed reaches in. Bleed is trimmed off anyway, so this is harmless. */
  minor: EdgeOverrun[];
  /** Slots whose trim crosses the strip, per side. */
  cutSlots: Record<SheetSide, number[]>;
  fix: PrintableAreaFix | null;
  /** The backs only overrun because of the back shift; the fronts fit. */
  causedByBackOffset: boolean;
}

const EDGES: PaperEdge[] = ['top', 'right', 'bottom', 'left'];
// Ignore float noise; a tenth of a micron never decides whether ink lands.
const EPSILON_MM = 1e-4;

function overrun(rect: RectMm, edge: PaperEdge, margins: PaperMargins, paperW: number, paperH: number): number {
  switch (edge) {
    case 'top':
      return margins.top - rect.y;
    case 'left':
      return margins.left - rect.x;
    case 'bottom':
      return rect.y + rect.height - (paperH - margins.bottom);
    case 'right':
      return rect.x + rect.width - (paperW - margins.right);
  }
}

/** Whether a card's trim reaches into the no-print strip, i.e. its edge would be cut. */
export function crossesNoPrint(rect: RectMm, margins: PaperMargins, paperW: number, paperH: number): boolean {
  return EDGES.some((edge) => overrun(rect, edge, margins, paperW, paperH) > EPSILON_MM);
}

/** The no-print margins for the paper size about to be sent, when the printer reported them. */
export function targetMargins(target: DirectPrintTarget | null): PaperMargins | null {
  if (!target) return null;
  // Older servers sent no margins at all.
  return target.printer.margins?.[target.options.PageSize] ?? null;
}

function collect(
  side: SheetSide,
  slots: readonly PlacedSlot[],
  margins: PaperMargins,
  paperW: number,
  paperH: number
): { problems: EdgeOverrun[]; minor: EdgeOverrun[] } {
  const problems: EdgeOverrun[] = [];
  const minor: EdgeOverrun[] = [];
  for (const edge of EDGES) {
    const trim = { mm: 0, slotIndexes: [] as number[] };
    const bleed = { mm: 0, slotIndexes: [] as number[] };
    for (const slot of slots) {
      const trimMm = overrun(slot.trimRect, edge, margins, paperW, paperH);
      if (trimMm > EPSILON_MM) {
        trim.mm = Math.max(trim.mm, trimMm);
        trim.slotIndexes.push(slot.slotIndex);
        continue;
      }
      const bleedMm = overrun(slot.bleedRect, edge, margins, paperW, paperH);
      if (bleedMm > EPSILON_MM) {
        bleed.mm = Math.max(bleed.mm, bleedMm);
        bleed.slotIndexes.push(slot.slotIndex);
      }
    }
    if (trim.slotIndexes.length > 0) problems.push({ side, edge, ...trim });
    // An edge already being cut is reported once, as a problem.
    else if (bleed.slotIndexes.length > 0) minor.push({ side, edge, ...bleed });
  }
  return { problems, minor };
}

export const PAGE_MARGINS: PaperMargins = { top: 0, right: 0, bottom: 0, left: 0 };

function occupiedSlots(settings: PrintSettings, ids: string[], mode: PdfExportMode) {
  const { geometry, frontSlots } = computeSheetSlots(settings, ids);
  const backSlots =
    mode === 'fronts' || ids.length === 0 ? [] : computeSheetSlots(settings, backSideCardIds(settings, ids)).backSlots;
  return {
    geometry,
    front: mode === 'backs' ? [] : frontSlots,
    back: backSlots,
  };
}

/** All sheets start at slot zero, so the largest one contains every occupied slot in the run. */
function mostOccupied(sheets: readonly SheetPlan[]): string[] {
  return sheets.reduce<string[]>((ids, sheet) => (sheet.cardIds.length > ids.length ? sheet.cardIds : ids), []);
}

function inspect(settings: PrintSettings, margins: PaperMargins, ids: string[], mode: PdfExportMode) {
  const { geometry, front, back } = occupiedSlots(settings, ids, mode);
  const { paperWidthMm: w, paperHeightMm: h } = geometry;
  const fronts = collect('front', front, margins, w, h);
  const backs = collect('back', back, margins, w, h);
  return {
    problems: [...fronts.problems, ...backs.problems],
    minor: [...fronts.minor, ...backs.minor],
  };
}

/** The trim rectangles sent to the requested output, excluding empty slots. */
export function outputTrimProblems(
  settings: PrintSettings,
  sheets: readonly SheetPlan[],
  mode: PdfExportMode,
  margins: PaperMargins
): EdgeOverrun[] {
  return inspect(settings, margins, mostOccupied(sheets), mode).problems;
}

interface SearchAxis {
  key: 'gapMm' | 'scalePercent';
  min: number;
  step: number;
  current: number;
}

/** Each edge overrun is linear in gap or scale. Intersect all the feasible intervals. */
function largestFeasible(
  settings: PrintSettings,
  margins: PaperMargins,
  ids: string[],
  mode: PdfExportMode,
  axis: SearchAxis
): number | null {
  const { key, min, step, current } = axis;
  let lower = min;
  let upper = (Math.ceil(current / step - EPSILON_MM) - 1) * step;
  if (upper < lower) return null;
  const first = occupiedSlots({ ...settings, [key]: min }, ids, mode);
  const last = occupiedSlots({ ...settings, [key]: min + step }, ids, mode);
  const { paperWidthMm: w, paperHeightMm: h } = first.geometry;
  const pairs: Array<[RectMm, RectMm]> = [
    ...first.front.map((slot, i): [RectMm, RectMm] => [slot.trimRect, last.front[i].trimRect]),
    ...first.back.map((slot, i): [RectMm, RectMm] => [slot.trimRect, last.back[i].trimRect]),
  ];
  for (const [startRect, nextRect] of pairs) {
    for (const edge of EDGES) {
      const start = overrun(startRect, edge, margins, w, h);
      const slope = (overrun(nextRect, edge, margins, w, h) - start) / step;
      if (Math.abs(slope) < 1e-10) {
        if (start > EPSILON_MM) return null;
        continue;
      }
      const limit = min + (EPSILON_MM - start) / slope;
      if (slope > 0) upper = Math.min(upper, limit);
      else lower = Math.max(lower, limit);
    }
  }
  const value = Math.floor(upper / step + 1e-9) * step;
  return value + 1e-9 >= lower ? value : null;
}

function findFix(
  settings: PrintSettings,
  margins: PaperMargins,
  ids: string[],
  mode: PdfExportMode
): PrintableAreaFix | null {
  const gapMm = largestFeasible(settings, margins, ids, mode, {
    key: 'gapMm',
    min: 0,
    step: 0.5,
    current: clampGapMm(settings.gapMm),
  });
  if (gapMm !== null) return { kind: 'gap', gapMm };
  const scalePercent = largestFeasible(settings, margins, ids, mode, {
    key: 'scalePercent',
    min: 90,
    step: 1,
    current: Math.min(150, settings.scalePercent),
  });
  return scalePercent === null ? null : { kind: 'scale', scalePercent };
}

/** Checks occupied slots against the printer's no-print margins. */
export function checkPrintableArea(
  settings: PrintSettings,
  margins: PaperMargins,
  sheets?: readonly SheetPlan[],
  mode: PdfExportMode = 'duplex'
): PrintableAreaReport {
  const preset = getPaperPreset(settings.paperPresetId);
  const ids = sheets ? mostOccupied(sheets) : Array.from({ length: preset.cols * preset.rows }, (_, i) => String(i));
  const { problems, minor } = inspect(settings, margins, ids, mode);
  const cutSlots: Record<SheetSide, number[]> = { front: [], back: [] };
  for (const p of problems) cutSlots[p.side] = [...new Set([...cutSlots[p.side], ...p.slotIndexes])];

  const hasOffset = settings.backOffsetXMm !== 0 || settings.backOffsetYMm !== 0;
  const causedByBackOffset =
    cutSlots.front.length === 0 &&
    cutSlots.back.length > 0 &&
    hasOffset &&
    inspect({ ...settings, backOffsetXMm: 0, backOffsetYMm: 0 }, margins, ids, mode).problems.length === 0;

  return {
    problems,
    minor,
    cutSlots,
    fix: problems.length > 0 ? findFix(settings, margins, ids, mode) : null,
    causedByBackOffset,
  };
}

function joinWords(words: string[]): string {
  return words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** Rounded up, so a 0.04 mm overrun never reads as "0 mm". */
export function formatOverrunMm(mm: number): string {
  return formatMm(Math.ceil(mm * 10 - EPSILON_MM) / 10);
}

/** One plain sentence describing what gets cut, or null when nothing does. */
export function describePrintableAreaProblem(report: PrintableAreaReport): string | null {
  if (report.problems.length === 0) return null;
  const edges = EDGES.filter((edge) => report.problems.some((p) => p.edge === edge));
  const mm = Math.max(...report.problems.map((p) => p.mm));
  const where = report.problems.every((p) => p.side === 'back') ? 'On the back, cards' : 'Cards';
  const edgeText = `${joinWords(edges)} ${edges.length === 1 ? 'edge' : 'edges'}`;
  const cause = report.causedByBackOffset ? ' The back shift pushes them there.' : '';
  return `${where} at the ${edgeText} run ${formatOverrunMm(mm)} mm into the strip your printer can't print, so their edges would be cut.${cause}`;
}

/** Button label for the suggested fix. */
export function describePrintableAreaFix(fix: PrintableAreaFix): string {
  return fix.kind === 'gap' ? `Use ${formatMm(fix.gapMm)} mm gap` : `Scale to ${formatMm(fix.scalePercent)}%`;
}

/** "5 mm at the top and bottom, 3.4 mm at the sides" style summary of a printer's margins. */
export function describeMargins(m: PaperMargins): string {
  if (m.top === m.bottom && m.left === m.right) {
    return m.top === m.left
      ? `${formatMm(m.top)} mm on every side`
      : `${formatMm(m.top)} mm at the top and bottom, ${formatMm(m.left)} mm at the sides`;
  }
  return `${formatMm(m.top)} mm top, ${formatMm(m.bottom)} mm bottom, ${formatMm(m.left)} mm left, ${formatMm(m.right)} mm right`;
}
