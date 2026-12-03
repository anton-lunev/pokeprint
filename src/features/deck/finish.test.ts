import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FINISH,
  FACETS,
  FILM_H_MM,
  FILM_W_MM,
  FINISHES,
  filmLayout,
  finishSchema,
  isFilm,
  isPatternFilm,
  seededRandom,
  type FilmShape,
  type PatternFilm,
} from './finish';

const PATTERNS: PatternFilm[] = ['dot', 'star', 'gem'];

function centre(shape: FilmShape): [number, number] {
  if (shape.kind !== 'shard') return [shape.x, shape.y];
  const n = shape.points.length;
  return [shape.points.reduce((sum, p) => sum + p[0], 0) / n, shape.points.reduce((sum, p) => sum + p[1], 0) / n];
}

describe('finishSchema', () => {
  it('keeps every known finish', () => {
    for (const finish of FINISHES) expect(finishSchema.parse(finish)).toBe(finish);
  });

  it('falls back to the default for anything else', () => {
    for (const saved of [undefined, null, '', 'glitter', 3, {}]) expect(finishSchema.parse(saved)).toBe(DEFAULT_FINISH);
  });
});

describe('finish kinds', () => {
  it('tells films from the plain finishes, and patterned films from the rainbow one', () => {
    expect(FINISHES.filter(isFilm)).toEqual(['rainbow', 'dot', 'star', 'gem']);
    expect(FINISHES.filter(isPatternFilm)).toEqual(PATTERNS);
  });
});

describe('seededRandom', () => {
  it('repeats for a seed and stays in 0..1', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    for (let i = 0; i < 200; i++) {
      const value = a();
      expect(value).toBe(b());
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    expect(seededRandom(43)()).not.toBe(seededRandom(42)());
  });
});

describe('filmLayout', () => {
  it('is the same every time', () => {
    for (const film of PATTERNS) expect(filmLayout(film)).toEqual(filmLayout(film));
  });

  it('covers the whole card, edge to edge', () => {
    for (const film of PATTERNS) {
      const centres = filmLayout(film).map(centre);
      for (const [x, y] of centres) {
        expect(x).toBeGreaterThan(-6);
        expect(x).toBeLessThan(FILM_W_MM + 6);
        expect(y).toBeGreaterThan(-6);
        expect(y).toBeLessThan(FILM_H_MM + 6);
      }
      // Every quarter of the card has its share, the corners included.
      for (const right of [false, true]) {
        for (const low of [false, true]) {
          const inQuarter = centres.filter(([x, y]) => x > FILM_W_MM / 2 === right && y > FILM_H_MM / 2 === low);
          expect(inQuarter.length).toBeGreaterThan(centres.length / 8);
        }
      }
    }
  });

  it('spreads the sparkles over every facet group', () => {
    for (const film of PATTERNS) {
      const shapes = filmLayout(film);
      for (let facet = 0; facet < FACETS; facet++) {
        expect(shapes.filter((s) => s.facet === facet).length).toBeGreaterThan(shapes.length / (FACETS * 2));
      }
      expect(shapes.every((s) => s.facet >= 0 && s.facet < FACETS && s.alpha > 0 && s.alpha <= 1)).toBe(true);
    }
  });

  it('gives each film its own character', () => {
    const dot = filmLayout('dot');
    const star = filmLayout('star');
    const gem = filmLayout('gem');

    // Dot: dense fine glitter and nothing else.
    expect(dot.length).toBeGreaterThan(1000);
    expect(dot.every((s) => s.kind === 'dot' && s.r < 0.8)).toBe(true);

    // Star: sparse, four-point stars among dots; taller than they are wide.
    const stars = star.filter((s) => s.kind === 'star');
    expect(stars.length).toBeGreaterThan(10);
    expect(stars.length).toBeLessThan(40);
    expect(star.length).toBeLessThan(200);
    expect(stars.every((s) => s.arm < s.r)).toBe(true);
    expect(star.every((s) => s.kind !== 'shard')).toBe(true);

    // Gem: angular shards only, far fewer and far larger than the glitter.
    expect(gem.length).toBeGreaterThan(60);
    expect(gem.length).toBeLessThan(220);
    expect(gem.every((s) => s.kind === 'shard' && (s.points.length === 3 || s.points.length === 4))).toBe(true);
  });
});
