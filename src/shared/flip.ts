/**
 * Moving things with the layout already done: note where everything is, let the layout change in
 * one go, then slide each piece from its old place to its new one with a transform ("FLIP").
 * Nothing is laid out or painted again while it moves, so the compositor runs the whole animation,
 * a busy page cannot stutter it, and pieces stop on sub-pixel-smooth positions.
 *
 * `capture` is given whole areas and finds the pieces itself: it goes down from each root until it
 * reaches something that only moved, or that changed size evenly (a picture, a sheet preview), and
 * slides or scales that as one. A box that changed shape (a bar that got wider) is not stretched;
 * its contents are handled one by one instead.
 */
type Target = HTMLElement | SVGElement;

interface Snapshot {
  el: Target;
  rect: DOMRect;
  children: Snapshot[];
}

interface Motion {
  el: Target;
  /** Where it was, and where it is in the new layout. */
  was: DOMRect;
  now: DOMRect;
  /** It changed size evenly, so it is scaled as well as moved. */
  scaled: boolean;
}

/** How far a box at `from` is from one laid out at `at`, as a translate and a scale. */
interface Offset {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
}

const IN_PLACE: Offset = { dx: 0, dy: 0, sx: 1, sy: 1 };

function offset(from: DOMRect, at: DOMRect, scaled: boolean): Offset {
  return {
    dx: from.left + from.width / 2 - (at.left + at.width / 2),
    dy: from.top + from.height / 2 - (at.top + at.height / 2),
    sx: scaled ? from.width / at.width : 1,
    sy: scaled ? from.height / at.height : 1,
  };
}

/**
 * Things that are one piece however they change: never look inside them. Mark a box that paints
 * (a glass plate) this way, or its text slides off while the box jumps to its new shape.
 */
const WHOLE = 'svg, img, canvas, video, button, a, input, figure, [data-flip="whole"]';
/**
 * A place something else is pinned to (CSS anchor positioning follows transforms). It is never
 * moved, nor is anything around it moved as one piece with it; what is pinned there slides by itself.
 */
const FIXED = '[data-flip="fixed"]';
/** How far down to look for pieces, and how many to move at most. */
const MAX_DEPTH = 9;
const MAX_PIECES = 120;
/** Width and height may differ this much in their change and still count as an even scale. */
const EVEN_SCALE = 0.04;

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let running: Animation[] = [];
/** What lets the layout catch up once a held-back slide is over. */
let pendingSettle: (() => void) | null = null;

function isTarget(el: Element): el is Target {
  return el instanceof HTMLElement || el instanceof SVGElement;
}

function snapshot(el: Target, depth: number): Snapshot | null {
  const rect = el.getBoundingClientRect();
  // Not shown, or nowhere near the window: nothing to see move.
  if (rect.width === 0 || rect.height === 0) return null;
  if (rect.bottom < -200 || rect.top > window.innerHeight + 200) return null;
  const children: Snapshot[] = [];
  if (depth > 0 && !el.matches(WHOLE)) {
    for (const child of el.children) {
      const snap = isTarget(child) ? snapshot(child, depth - 1) : null;
      if (snap) children.push(snap);
    }
  }
  return { el, rect, children };
}

/** Works out what has to move, top down: the largest pieces that can go as one. */
function plan(snap: Snapshot, motions: Motion[]): void {
  const { el, rect: was } = snap;
  if (!el.isConnected || motions.length >= MAX_PIECES) return;
  if (el.matches(FIXED)) return;
  const now = el.getBoundingClientRect();
  if (now.width === 0 || now.height === 0) return;
  if (el.querySelector(FIXED)) {
    for (const child of snap.children) plan(child, motions);
    return;
  }
  const sx = was.width / now.width;
  const sy = was.height / now.height;
  const sameSize = Math.abs(was.width - now.width) < 0.5 && Math.abs(was.height - now.height) < 0.5;
  const evenScale = Math.abs(sx / sy - 1) < EVEN_SCALE;
  if (!sameSize && !evenScale && snap.children.length > 0) {
    for (const child of snap.children) plan(child, motions);
    return;
  }
  const scaled = !sameSize && evenScale;
  const { dx, dy } = offset(was, now, false);
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && !scaled) return;
  motions.push({ el, was, now, scaled });
}

/** A computed `translate` ("none", "-50%", "4px 2px") as its x and y parts. */
function translateParts(value: string): [string, string] {
  if (!value || value === 'none') return ['0px', '0px'];
  const [x, y = '0px'] = value.split(' ');
  return [x, y];
}

/** A computed `scale` ("none", "1.02", "1 0.5") as its x and y factors. */
function scaleParts(value: string): [number, number] {
  if (!value || value === 'none') return [1, 1];
  const [x, y = x] = value.split(' ').map(Number);
  return [x, y];
}

interface Timing {
  duration: number;
  easing: string;
}

/**
 * Slides one piece from one offset to another, both measured from where it is laid out now. With
 * `hold` it stays at the last one until the animation is cancelled.
 */
function slide(el: Target, from: Offset, to: Offset, timing: Timing, hold: boolean): Animation {
  // `translate` and `scale` are their own properties, so an element's `transform` is left alone;
  // whatever it already has of these two is carried through both keyframes.
  const style = getComputedStyle(el);
  const [x, y] = translateParts(style.translate);
  const keyframes: PropertyIndexedKeyframes = {
    translate: [from, to].map(({ dx, dy }) => `calc(${x} + ${dx}px) calc(${y} + ${dy}px)`),
  };
  if ([from.sx, from.sy, to.sx, to.sy].some((factor) => factor !== 1)) {
    const [ownX, ownY] = scaleParts(style.scale);
    keyframes.scale = [from, to].map(({ sx, sy }) => `${ownX * sx} ${ownY * sy}`);
  }
  return el.animate(keyframes, { ...timing, fill: hold ? 'forwards' : 'none' });
}

/** What `captureFlip` hands back: the two ways to play the slide once the layout has changed. */
export interface Flip {
  /** The layout is in its new state: every piece slides there from where it was. */
  from(timing: Timing): void;
  /**
   * For a change that is being held back: `peek` puts the new layout in place just long enough to
   * be measured (and takes it away again), the pieces slide to where they will be, and `settle`
   * then lets the layout follow them there.
   */
  to(timing: Timing, peek: (measure: () => void) => void, settle: () => void): void;
}

const NO_FLIP: Flip = { from: () => {}, to: (_timing, _peek, settle) => settle() };

/** Ends a slide that is still running: everything jumps to where it was going. */
export function finishFlip(): void {
  const settle = pendingSettle;
  pendingSettle = null;
  for (const animation of running) animation.cancel();
  running = [];
  settle?.();
}

/**
 * Notes where things are now, to slide them once the layout has changed (call one of the returned
 * functions before the next paint). `pieces` always move as one; `areas` are searched for the
 * pieces inside them. A slide still running is caught where it stands and ended.
 */
export function captureFlip(pieces: Iterable<Element>, areas: Iterable<Element>): Flip {
  if (reducedMotion.matches) {
    finishFlip();
    return NO_FLIP;
  }
  const snapshots: Snapshot[] = [];
  for (const el of pieces) {
    const snap = isTarget(el) ? snapshot(el, 0) : null;
    if (snap) snapshots.push(snap);
  }
  for (const el of areas) {
    const snap = isTarget(el) ? snapshot(el, MAX_DEPTH) : null;
    if (snap) snapshots.push(snap);
  }
  finishFlip();
  const measure = () => {
    const motions: Motion[] = [];
    for (const snap of snapshots) plan(snap, motions);
    return motions;
  };
  return {
    from(timing) {
      running = measure().map(({ el, was, now, scaled }) =>
        slide(el, offset(was, now, scaled), IN_PLACE, timing, false)
      );
    },
    to(timing, peek, settle) {
      let motions: Motion[] = [];
      peek(() => {
        motions = measure();
      });
      // Measured from the layout still in place. A piece is not always where it was even there:
      // what changed in the same update (a button gone from its row) has already moved it.
      const held = motions.map(({ el }) => el.getBoundingClientRect());
      running = motions.map(({ el, was, now, scaled }, i) =>
        slide(el, offset(was, held[i], scaled), offset(now, held[i], scaled), timing, true)
      );
      pendingSettle = settle;
      const mine = running;
      void Promise.allSettled(mine.map((animation) => animation.finished)).then(() => {
        if (running === mine) finishFlip();
      });
    },
  };
}
