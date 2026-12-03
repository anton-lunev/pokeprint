import type { InkLevel } from '@/shared/types';

/** How much of each ink a picture needs, 0–1 per channel (1 = solid ink over the whole area). */
export interface Cmyk {
  c: number;
  m: number;
  y: number;
  k: number;
}

export const NO_INK: Cmyk = { c: 0, m: 0, y: 0, k: 0 };
/** Used for a card whose image has not been measured yet: a typical, fairly colourful card. */
export const TYPICAL_CARD: Cmyk = { c: 0.35, m: 0.35, y: 0.4, k: 0.15 };

const A4_MM2 = 210 * 297;

/** Average ink coverage of RGBA pixels; transparent and white pixels need no ink. */
export function pixelCoverage(data: Uint8ClampedArray): Cmyk {
  let c = 0;
  let m = 0;
  let y = 0;
  let k = 0;
  let pixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    pixels++;
    const alpha = data[i + 3] / 255;
    if (alpha === 0) continue;
    const r = 1 - data[i] / 255;
    const g = 1 - data[i + 1] / 255;
    const b = 1 - data[i + 2] / 255;
    // Grey shared by all three channels goes to black ink (simple under-colour removal).
    const grey = Math.min(r, g, b);
    c += (r - grey * 0.6) * alpha;
    m += (g - grey * 0.6) * alpha;
    y += (b - grey * 0.6) * alpha;
    k += grey * 0.8 * alpha;
  }
  if (pixels === 0) return NO_INK;
  return { c: c / pixels, m: m / pixels, y: y / pixels, k: k / pixels };
}

/** Adds `coverage` over `areaMm2` to a running total measured in solid A4 pages. */
export function addCoverage(total: Cmyk, coverage: Cmyk, areaMm2: number): Cmyk {
  const pages = areaMm2 / A4_MM2;
  return {
    c: total.c + coverage.c * pages,
    m: total.m + coverage.m * pages,
    y: total.y + coverage.y * pages,
    k: total.k + coverage.k * pages,
  };
}

export function sumCoverage(list: readonly Cmyk[]): Cmyk {
  return list.reduce((sum, c) => ({ c: sum.c + c.c, m: sum.m + c.m, y: sum.y + c.y, k: sum.k + c.k }), NO_INK);
}

/**
 * How much of a channel a tank draws on. Pigment black is for text on plain paper, so cards hardly
 * use it; photo blue helps with blues on photo paper.
 */
export function tankDemand(tankName: string, coverage: Cmyk): number {
  const n = tankName.toLowerCase();
  if (n.includes('pgbk') || n.includes('pigment')) return coverage.k * 0.05;
  if (n.includes('photo') && n.includes('blue')) return Math.min(coverage.c, coverage.m) * 0.5;
  if (n.includes('cyan')) return coverage.c;
  if (n.includes('magenta')) return coverage.m;
  if (n.includes('yellow')) return coverage.y;
  if (n.includes('black') || n === 'bk' || n === 'k') return coverage.k;
  return (coverage.c + coverage.m + coverage.y) / 3;
}

/** Percent of a tank one solid A4 page of its colour uses, before the app has learned this printer. */
export const DEFAULT_TANK_RATE = 6;

/** What the app has seen a tank use: solid A4 pages printed against percent it dropped. */
export interface TankHistory {
  pages: number;
  drop: number;
}

/**
 * Percent of a tank per solid A4 page. Starts at the default and moves towards what this printer
 * really used as more is printed (printers report levels only in coarse steps, so totals are used).
 */
export function tankRate(history: TankHistory | undefined): number {
  if (!history) return DEFAULT_TANK_RATE;
  return (history.drop + DEFAULT_TANK_RATE) / (history.pages + 1);
}

export interface InkUse {
  name: string;
  color: string | null;
  /** Level now, 0–100. */
  level: number;
  /** Estimated percent this print uses. */
  use: number;
}

/** Estimated ink a print uses, per tank whose level is known. */
export function estimateInkUse(
  ink: readonly InkLevel[],
  coverage: Cmyk,
  history: Record<string, TankHistory> | undefined
): InkUse[] {
  return ink
    .filter((tank) => tank.level >= 0)
    .map((tank) => ({
      name: tank.name,
      color: tank.color,
      level: tank.level,
      use: tankDemand(tank.name, coverage) * tankRate(history?.[tank.name]),
    }));
}

/** Tanks that would run out, or nearly, during this print. */
export function inkRisks(uses: readonly InkUse[]): (InkUse & { runsOut: boolean })[] {
  return uses.filter((u) => u.use >= 0.5 && u.level - u.use < 8).map((u) => ({ ...u, runsOut: u.level - u.use <= 0 }));
}

/** Folds what a run really used into each tank's history; a tank that went up was refilled and is skipped. */
export function learnTanks(
  history: Record<string, TankHistory> | undefined,
  names: readonly string[],
  before: readonly number[],
  after: readonly number[],
  coverage: Cmyk
): Record<string, TankHistory> {
  const next = { ...history };
  names.forEach((name, i) => {
    const drop = before[i] - after[i];
    if (!(before[i] >= 0 && after[i] >= 0 && drop >= 0)) return;
    const pages = tankDemand(name, coverage);
    if (pages <= 0) return;
    const prev = next[name] ?? { pages: 0, drop: 0 };
    next[name] = { pages: prev.pages + pages, drop: prev.drop + drop };
  });
  return next;
}

/** Typical tank colours, for printers that report a tank without one. */
const NAMED_SWATCHES: [RegExp, string][] = [
  [/photo.*blue|blue/i, '#4f6fd8'],
  [/light.*cyan/i, '#7fd3f2'],
  [/light.*magenta/i, '#f29ad8'],
  [/cyan/i, '#00a0e9'],
  [/magenta/i, '#e4007f'],
  [/yellow/i, '#f5c400'],
  [/gr[ae]y/i, '#9e9e9e'],
  [/red/i, '#e5322d'],
];

/**
 * A CSS colour for a tank's swatch. Printers report black as #000000, which disappears on a dark
 * background, so very dark colours use the theme's visible black instead.
 */
export function inkSwatch(name: string, color: string | null): string {
  const hex = color && /^#[0-9a-f]{6}$/i.test(color) ? color : NAMED_SWATCHES.find(([re]) => re.test(name))?.[1];
  if (!hex) return 'var(--ink-black)';
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 52 ? 'var(--ink-black)' : hex;
}
