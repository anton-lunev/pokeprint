import fs from 'node:fs';
import path from 'node:path';
import type { PaperMargins } from '../src/shared/types';

const PT_TO_MM = 25.4 / 72;
const pointsToMm = (points: number) => Math.round(points * PT_TO_MM * 100) / 100;

/**
 * Reads, from a PPD, how close to each edge the printer can put ink for every paper size
 * (`*ImageableArea` against `*PaperDimension`). Anything placed nearer the edge than this is
 * simply not printed, which is what cuts off the edge of a card.
 */
export function parsePpdMargins(ppd: string): Record<string, PaperMargins> {
  const dims = new Map<string, [number, number]>();
  const areas = new Map<string, [number, number, number, number]>();
  for (const line of ppd.split('\n')) {
    const match = line.match(/^\*(PaperDimension|ImageableArea)\s+([^/:\s]+)(?:\/[^:]*)?:\s*"([^"]+)"/);
    if (!match) continue;
    const [, kind, size, rawPoints] = match;
    const points = rawPoints.trim().split(/\s+/).map(Number);
    if (points.some((point) => !Number.isFinite(point))) continue;
    if (kind === 'PaperDimension' && points.length === 2) dims.set(size, [points[0], points[1]]);
    if (kind === 'ImageableArea' && points.length === 4) {
      areas.set(size, [points[0], points[1], points[2], points[3]]);
    }
  }
  const margins: Record<string, PaperMargins> = {};
  for (const [size, [llx, lly, urx, ury]] of areas) {
    const dim = dims.get(size);
    if (!dim) continue;
    const [width, height] = dim;
    // PostScript measures from the bottom-left corner.
    margins[size] = {
      left: pointsToMm(llx),
      bottom: pointsToMm(lly),
      right: pointsToMm(Math.max(0, width - urx)),
      top: pointsToMm(Math.max(0, height - ury)),
    };
  }
  return margins;
}

/** The printer's no-print margins per paper size, from its CUPS PPD; empty when it has none. */
export async function readPrinterMargins(printer: string): Promise<Record<string, PaperMargins>> {
  // CUPS keeps one PPD per queue, named after it; the name was validated by lpstat.
  if (!/^[\w.@+-]+$/.test(printer)) return {};
  for (const dir of ['/etc/cups/ppd', '/private/etc/cups/ppd']) {
    try {
      return parsePpdMargins(await fs.promises.readFile(path.join(dir, `${printer}.ppd`), 'utf8'));
    } catch {
      // Not there or not readable: try the next place.
    }
  }
  return {};
}
