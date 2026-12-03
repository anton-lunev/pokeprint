import {
  FACETS,
  FILM_H_MM,
  FILM_W_MM,
  filmLayout,
  isPatternFilm,
  type FilmShape,
  type Finish,
  type PatternFilm,
} from './finish';

/**
 * A patterned film is drawn once into a handful of mask textures: one per facet group (the sparkles
 * that light up together) and one of the whole film at rest. card-deck-3d.css slides colour behind
 * these masks as a card tilts, so nothing is redrawn here after the first time.
 */

/** Texture pixels per mm: about two and a half device pixels per pixel of a deck-sized card at 2x. */
const PX_PER_MM = 12;

const prepared = new Set<PatternFilm>();

function trace(ctx: CanvasRenderingContext2D, shape: FilmShape) {
  ctx.beginPath();
  if (shape.kind === 'dot') {
    ctx.arc(shape.x, shape.y, shape.r, 0, Math.PI * 2);
    return;
  }
  if (shape.kind === 'shard') {
    shape.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    return;
  }
  // A twinkle: four tips joined by curves that pinch in almost to the middle.
  const { x, y, r, arm } = shape;
  const pinch = r * 0.07;
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + pinch, y - pinch, x + arm, y);
  ctx.quadraticCurveTo(x + pinch, y + pinch, x, y + r);
  ctx.quadraticCurveTo(x - pinch, y + pinch, x - arm, y);
  ctx.quadraticCurveTo(x - pinch, y - pinch, x, y - r);
  ctx.closePath();
}

function drawTexture(shapes: FilmShape[], facet: number | null): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = FILM_W_MM * PX_PER_MM;
  canvas.height = FILM_H_MM * PX_PER_MM;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(PX_PER_MM, PX_PER_MM);
  for (const shape of shapes) {
    if (facet !== null && shape.facet !== facet) continue;
    // A lit star or speck glints: a soft halo of its own light around it. (Shards are flat mirrors.)
    if (facet !== null && shape.kind !== 'shard') {
      const reach = shape.kind === 'star' ? shape.r * 1.15 : shape.r * 2.6;
      const halo = ctx.createRadialGradient(shape.x, shape.y, 0, shape.x, shape.y, reach);
      halo.addColorStop(0, 'rgb(255 255 255 / 0.42)');
      halo.addColorStop(1, 'rgb(255 255 255 / 0)');
      ctx.globalAlpha = shape.alpha;
      ctx.fillStyle = halo;
      ctx.fillRect(shape.x - reach, shape.y - reach, reach * 2, reach * 2);
    }
    ctx.globalAlpha = shape.alpha;
    ctx.fillStyle = '#fff';
    trace(ctx, shape);
    ctx.fill();
  }
  return canvas;
}

function toUrl(canvas: HTMLCanvasElement): Promise<string | null> {
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : null), 'image/png')
  );
}

let sheet: HTMLStyleElement | null = null;

/** Hands the textures to the stylesheet as custom properties on every deck showing this film. */
function publish(film: PatternFilm, urls: Array<string | null>) {
  if (urls.some((url) => url === null)) return;
  const [base, ...facets] = urls;
  if (!sheet) {
    sheet = document.createElement('style');
    sheet.dataset.source = 'deck-film';
    document.head.append(sheet);
  }
  const vars = [`--film-base: url("${base}")`, ...facets.map((url, i) => `--film-${i}: url("${url}")`)];
  sheet.append(`.cd3d[data-finish='${film}'] { ${vars.join('; ')} }\n`);
}

/** Draws a patterned film's textures, once. Other finishes need none. */
export function prepareFilm(finish: Finish): void {
  if (!isPatternFilm(finish) || prepared.has(finish) || typeof document === 'undefined') return;
  prepared.add(finish);
  const shapes = filmLayout(finish);
  const canvases = [drawTexture(shapes, null), ...Array.from({ length: FACETS }, (_, i) => drawTexture(shapes, i))];
  if (canvases.some((canvas) => canvas === null)) return;
  void Promise.all(canvases.map((canvas) => toUrl(canvas!))).then((urls) => publish(finish, urls));
}
