import { describe, expect, it } from 'vitest';
import type { InkLevel } from '@/shared/types';
import {
  addCoverage,
  DEFAULT_TANK_RATE,
  estimateInkUse,
  inkRisks,
  inkSwatch,
  learnTanks,
  NO_INK,
  pixelCoverage,
  sumCoverage,
  tankDemand,
  tankRate,
  type Cmyk,
  type InkUse,
} from './ink';

function pixels(...rgba: [number, number, number, number][]): Uint8ClampedArray {
  return new Uint8ClampedArray(rgba.flat());
}

const CANON_TANKS: InkLevel[] = [
  { name: 'Cyan', level: 50, color: '#00ffff' },
  { name: 'Black(BK)', level: 50, color: '#000000' },
  { name: 'Photo Blue', level: 50, color: '#4466cc' },
  { name: 'Yellow', level: 50, color: '#ffff00' },
  { name: 'Black(PGBK)', level: 50, color: '#000000' },
  { name: 'Magenta', level: 50, color: '#ff00ff' },
];

describe('pixelCoverage', () => {
  it('needs no ink for white or transparent pixels', () => {
    expect(pixelCoverage(pixels([255, 255, 255, 255]))).toEqual(NO_INK);
    expect(pixelCoverage(pixels([0, 0, 0, 0]))).toEqual(NO_INK);
    expect(pixelCoverage(new Uint8ClampedArray())).toEqual(NO_INK);
  });

  it('prints black mostly with black ink', () => {
    const black = pixelCoverage(pixels([0, 0, 0, 255]));
    expect(black.k).toBeCloseTo(0.8);
    expect(black.c).toBeCloseTo(0.4);
    expect(black.c).toBe(black.m);
    expect(black.m).toBe(black.y);
  });

  it('prints pure colours with their own ink only', () => {
    expect(pixelCoverage(pixels([0, 255, 255, 255]))).toEqual({ c: 1, m: 0, y: 0, k: 0 });
    expect(pixelCoverage(pixels([255, 255, 0, 255]))).toEqual({ c: 0, m: 0, y: 1, k: 0 });
  });

  it('averages over all pixels, so transparent ones dilute the result', () => {
    const half = pixelCoverage(pixels([0, 255, 255, 255], [0, 0, 0, 0]));
    expect(half.c).toBeCloseTo(0.5);
  });

  it('scales by alpha', () => {
    expect(pixelCoverage(pixels([0, 255, 255, 51])).c).toBeCloseTo(0.2);
  });
});

describe('addCoverage / sumCoverage', () => {
  it('counts a solid A4 page as one page', () => {
    const page = addCoverage(NO_INK, { c: 1, m: 0.5, y: 0, k: 0 }, 210 * 297);
    expect(page.c).toBeCloseTo(1);
    expect(page.m).toBeCloseTo(0.5);
  });

  it('sums channel by channel', () => {
    expect(
      sumCoverage([
        { c: 1, m: 2, y: 3, k: 4 },
        { c: 1, m: 1, y: 1, k: 1 },
      ])
    ).toEqual({ c: 2, m: 3, y: 4, k: 5 });
    expect(sumCoverage([])).toEqual(NO_INK);
  });
});

describe('tankDemand', () => {
  const cov: Cmyk = { c: 0.4, m: 0.2, y: 0.6, k: 1 };

  it('maps the Canon TS8100 tanks to their channels', () => {
    expect(tankDemand('Cyan', cov)).toBe(0.4);
    expect(tankDemand('Magenta', cov)).toBe(0.2);
    expect(tankDemand('Yellow', cov)).toBe(0.6);
    expect(tankDemand('Black(BK)', cov)).toBe(1);
  });

  it('barely uses pigment black on cards', () => {
    expect(tankDemand('Black(PGBK)', cov)).toBeCloseTo(0.05);
    expect(tankDemand('Pigment Black', cov)).toBeCloseTo(0.05);
  });

  it('uses photo blue for the blue shared by cyan and magenta', () => {
    expect(tankDemand('Photo Blue', cov)).toBeCloseTo(0.1);
  });

  it('accepts short names and falls back to the colour average', () => {
    expect(tankDemand('BK', cov)).toBe(1);
    expect(tankDemand('K', cov)).toBe(1);
    expect(tankDemand('Red', cov)).toBeCloseTo(0.4);
  });
});

describe('tankRate', () => {
  it('starts at the default', () => {
    expect(tankRate(undefined)).toBe(DEFAULT_TANK_RATE);
    expect(tankRate({ pages: 0, drop: 0 })).toBe(DEFAULT_TANK_RATE);
  });

  it('moves towards what the printer really used', () => {
    const real = 12;
    let history = undefined as Parameters<typeof learnTanks>[0];
    const rates: number[] = [];
    for (let i = 0; i < 50; i++) {
      // Each run: one solid page of cyan that really dropped the tank by 12%.
      history = learnTanks(history, ['Cyan'], [100], [100 - real], { c: 1, m: 0, y: 0, k: 0 });
      rates.push(tankRate(history.Cyan));
    }
    expect(rates[0]).toBeCloseTo((real + DEFAULT_TANK_RATE) / 2);
    for (let i = 1; i < rates.length; i++) expect(rates[i]).toBeGreaterThan(rates[i - 1]);
    expect(rates.at(-1)).toBeGreaterThan(real - 0.2);
    expect(rates.at(-1)).toBeLessThan(real);
  });
});

describe('estimateInkUse', () => {
  it('skips tanks with an unknown level', () => {
    const uses = estimateInkUse(
      [
        { name: 'Cyan', level: 40, color: null },
        { name: 'Yellow', level: -1, color: null },
      ],
      { c: 1, m: 0, y: 1, k: 0 },
      undefined
    );
    expect(uses.map((u) => u.name)).toEqual(['Cyan']);
    expect(uses[0].use).toBe(DEFAULT_TANK_RATE);
  });

  it('uses the learned rate for each tank', () => {
    const uses = estimateInkUse(CANON_TANKS, { c: 0.5, m: 0, y: 0, k: 0 }, { Cyan: { pages: 9, drop: 94 } });
    expect(uses.find((u) => u.name === 'Cyan')!.use).toBeCloseTo(0.5 * 10);
    expect(uses.find((u) => u.name === 'Magenta')!.use).toBe(0);
  });
});

describe('inkRisks', () => {
  const use = (name: string, level: number, amount: number): InkUse => ({ name, color: null, level, use: amount });

  it('flags tanks that would end nearly empty or run out', () => {
    const risks = inkRisks([use('Cyan', 50, 6), use('Yellow', 4, 6), use('Magenta', 10, 3)]);
    expect(risks.map((r) => [r.name, r.runsOut])).toEqual([
      ['Yellow', true],
      ['Magenta', false],
    ]);
  });

  it('ignores tanks this print hardly touches', () => {
    expect(inkRisks([use('Black(PGBK)', 2, 0.1)])).toEqual([]);
  });
});

describe('learnTanks', () => {
  const cov: Cmyk = { c: 1, m: 1, y: 0, k: 0 };

  it('adds what each tank dropped', () => {
    const next = learnTanks({ Cyan: { pages: 1, drop: 5 } }, ['Cyan', 'Magenta'], [60, 70], [55, 64], cov);
    expect(next).toEqual({ Cyan: { pages: 2, drop: 10 }, Magenta: { pages: 1, drop: 6 } });
  });

  it('skips refilled tanks, unknown levels and tanks the print did not use', () => {
    const prev = { Cyan: { pages: 1, drop: 5 } };
    const next = learnTanks(prev, ['Cyan', 'Magenta', 'Yellow'], [10, -1, 50], [90, 40, 45], cov);
    expect(next).toEqual(prev);
  });

  it('does not change the history passed in', () => {
    const prev = { Cyan: { pages: 1, drop: 5 } };
    learnTanks(prev, ['Cyan'], [50, 40], [40, 30], cov);
    expect(prev).toEqual({ Cyan: { pages: 1, drop: 5 } });
  });
});

describe('inkSwatch', () => {
  it('keeps visible tank colours', () => {
    expect(inkSwatch('Cyan', '#00a0e9')).toBe('#00a0e9');
  });

  it('swaps very dark or missing colours for the theme-aware black', () => {
    expect(inkSwatch('Black(BK)', '#000000')).toBe('var(--ink-black)');
    expect(inkSwatch('Black(BK)', null)).toBe('var(--ink-black)');
  });

  it('guesses a colour from the tank name when the printer gives none', () => {
    expect(inkSwatch('Yellow', null)).not.toBe('var(--ink-black)');
    expect(inkSwatch('Magenta', 'not-a-colour')).not.toBe('var(--ink-black)');
  });
});
