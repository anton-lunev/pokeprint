import { z } from 'zod';

/**
 * How the deck's cards are finished. `gloss` is plain glossy stock with a holo sheen; the films are
 * clear holographic laminates that go over a printed card: `rainbow` is a plain spectral sheen, the
 * rest carry a pattern of sparkles (fine glitter, scattered stars, broken-glass shards).
 */
export const FILMS = ['rainbow', 'dot', 'star', 'gem'] as const;
export const FINISHES = ['off', 'gloss', ...FILMS] as const;

export type Film = (typeof FILMS)[number];
export type Finish = (typeof FINISHES)[number];
/** A film with sparkles in it (all but the plain rainbow one). */
export type PatternFilm = Exclude<Film, 'rainbow'>;

export const DEFAULT_FINISH: Finish = 'gloss';

/** A saved finish; anything unknown falls back to the default. */
export const finishSchema = z.enum(FINISHES).catch(DEFAULT_FINISH);

export const FINISH_LABEL: Record<Finish, string> = {
  off: 'No shine',
  gloss: 'Gloss',
  rainbow: 'Rainbow',
  dot: 'Dot',
  star: 'Star',
  gem: 'Gem',
};

export function isFilm(finish: Finish): finish is Film {
  return (FILMS as readonly string[]).includes(finish);
}

export function isPatternFilm(finish: Finish): finish is PatternFilm {
  return isFilm(finish) && finish !== 'rainbow';
}

/* ───────────────────────────── Patterns ───────────────────────────── */

/* The film covers a whole card, edge to edge (mm, as in CardDeck3D). */
export const FILM_W_MM = 63;
export const FILM_H_MM = 88;

/**
 * Every sparkle is a tiny diffraction grating cut at its own angle, so each one lights up at a
 * different tilt. The preview sorts them into this many groups ("facets") that catch the light in turn.
 */
export const FACETS = 4;

interface Sparkle {
  /** Which facet group it flashes with, 0 .. FACETS-1. */
  facet: number;
  /** How strongly it shows, 0..1. */
  alpha: number;
}

/** A round speck. */
export interface Dot extends Sparkle {
  kind: 'dot';
  x: number;
  y: number;
  r: number;
}

/** A four-point twinkle: `r` is the reach of its upright arms, `arm` that of the level ones. */
export interface Star extends Sparkle {
  kind: 'star';
  x: number;
  y: number;
  r: number;
  arm: number;
}

/** An angular chip of "broken glass". */
export interface Shard extends Sparkle {
  kind: 'shard';
  points: Array<[number, number]>;
}

export type FilmShape = Dot | Star | Shard;

/** A small seeded generator (mulberry32): the same seed always gives the same film. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEEDS: Record<PatternFilm, number> = { dot: 0xd07, star: 0x57a2, gem: 0x6e3 };

const round = (v: number) => Math.round(v * 100) / 100;

/** Visits a grid of `cell`-mm squares over the card, giving a point somewhere inside each. */
function scatter(cell: number, random: () => number, visit: (x: number, y: number) => void) {
  const cols = Math.ceil(FILM_W_MM / cell);
  const rows = Math.ceil(FILM_H_MM / cell);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      visit((col + random()) * cell, (row + random()) * cell);
    }
  }
}

/** Fine holographic glitter, all over. */
function dotLayout(random: () => number): FilmShape[] {
  const shapes: FilmShape[] = [];
  scatter(1.9, random, (x, y) => {
    if (random() > 0.86) return;
    // Mostly fine specks, with the odd larger one.
    const r = random() < 0.12 ? 0.5 + random() * 0.22 : 0.22 + random() * 0.24;
    shapes.push({
      kind: 'dot',
      x: round(x),
      y: round(y),
      r: round(r),
      facet: facetOf(random),
      alpha: round(0.6 + random() * 0.4),
    });
  });
  return shapes;
}

/** A sparse night sky: four-point stars of a few sizes among loose dots. */
function starLayout(random: () => number): FilmShape[] {
  const shapes: FilmShape[] = [];
  scatter(8, random, (x, y) => {
    const pick = random();
    if (pick < 0.3) {
      const r = random() < 0.3 ? 2.6 + random() * 1.3 : 1.3 + random() * 1.1;
      shapes.push({
        kind: 'star',
        x: round(x),
        y: round(y),
        r: round(r),
        arm: round(r * (0.62 + random() * 0.2)),
        facet: facetOf(random),
        alpha: 1,
      });
    }
    if (pick > 0.86) return;
    // One to three dots somewhere near.
    const dots = 1 + Math.floor(random() * 3);
    for (let i = 0; i < dots; i++) {
      shapes.push({
        kind: 'dot',
        x: round(x + (random() - 0.5) * 9),
        y: round(y + (random() - 0.5) * 9),
        r: round(0.2 + random() * 0.3),
        facet: facetOf(random),
        alpha: round(0.75 + random() * 0.25),
      });
    }
  });
  return shapes;
}

/** Broken glass: irregular slivers and chips, three or four corners each, at every angle. */
function gemLayout(random: () => number): FilmShape[] {
  const shapes: FilmShape[] = [];
  scatter(5.6, random, (x, y) => {
    if (random() > 0.85) return;
    const corners = random() < 0.3 ? 4 : 3;
    const size = 1.5 + random() * 2.9;
    const turn = random() * Math.PI * 2;
    // A sliver is long one way and thin the other.
    const squash = 0.35 + random() * 0.65;
    const lean = random() * Math.PI;
    const points: Array<[number, number]> = [];
    for (let i = 0; i < corners; i++) {
      const angle = turn + ((i + (random() - 0.5) * 0.7) / corners) * Math.PI * 2;
      const reach = size * (0.55 + random() * 0.45);
      const px = Math.cos(angle) * reach;
      const py = Math.sin(angle) * reach * squash;
      points.push([
        round(x + px * Math.cos(lean) - py * Math.sin(lean)),
        round(y + px * Math.sin(lean) + py * Math.cos(lean)),
      ]);
    }
    shapes.push({ kind: 'shard', points, facet: facetOf(random), alpha: round(0.8 + random() * 0.2) });
  });
  return shapes;
}

function facetOf(random: () => number): number {
  return Math.min(FACETS - 1, Math.floor(random() * FACETS));
}

/** Where every sparkle of a film sits on a card. Seeded: the same film always comes out the same. */
export function filmLayout(film: PatternFilm): FilmShape[] {
  const random = seededRandom(SEEDS[film]);
  switch (film) {
    case 'dot':
      return dotLayout(random);
    case 'star':
      return starLayout(random);
    case 'gem':
      return gemLayout(random);
  }
}
