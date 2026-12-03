import type { MascotCharacter } from './mascotArt';

/**
 * The arithmetic behind the mascots' movement, with no drawing and no DOM in it: how far each head
 * turns, how a point of the face is carried round with it, where the pupils sit inside the eyes, the
 * springs that ease both, and how one mouth is blended into another.
 */

/** A run of points: x0, y0, x1, y1, … in units of the 100×100 canvas. */
export type Points = number[];

/** What the face is showing. `happy` is a finished print, or a click. */
export type MascotExpression = 'idle' | 'printing' | 'flip' | 'happy';

export const EXPRESSIONS: MascotExpression[] = ['idle', 'printing', 'flip', 'happy'];

export const parsePoints = (points: string): Points => points.split(' ').map((value) => Number(value) / 10);

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const mix = (from: number, to: number, t: number) => from + (to - from) * t;
/** Quick away, gentle arrival. */
export const easeOut = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 3;
export const smoothStep = (low: number, high: number, value: number) => {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------------------------
// Turning the head

export interface MascotTurn {
  /** The ball the face is painted on: centre x and y, and its radii across and down, in units. */
  ball: readonly [number, number, number, number];
  /** How far the head turns to either side, in degrees. */
  yaw: number;
  /** How far it tips back to look up, and forward to look down, in degrees. */
  pitchUp: number;
  pitchDown: number;
  /**
   * How far the whole head leans from the neck at a full look: sideways, up and down as a share of
   * its size (percent), and the roll that goes with a sideways look, in degrees.
   */
  lean: { x: number; up: number; down: number; roll: number };
}

/**
 * Each mascot's own range. A face that sits low on its head (Bulbasaur's) has room above it and
 * none below, so it tips back much further than it nods; the others are close to even.
 */
export const MASCOT_TURN: Record<MascotCharacter, MascotTurn> = {
  pikachu: {
    ball: [50, 72, 31, 25],
    yaw: 27,
    pitchUp: 23,
    pitchDown: 16,
    lean: { x: 2.2, up: 2.4, down: 1.6, roll: 4 },
  },
  charmander: {
    ball: [50, 54, 30.6, 32.3],
    yaw: 27,
    pitchUp: 21,
    pitchDown: 19,
    lean: { x: 2.2, up: 2.4, down: 1.8, roll: 4 },
  },
  bulbasaur: {
    ball: [49.6, 69.5, 30.5, 27],
    yaw: 26,
    pitchUp: 31,
    pitchDown: 12,
    lean: { x: 2.2, up: 4.6, down: 1.4, roll: 4 },
  },
  eevee: {
    ball: [50.9, 58, 27, 31],
    yaw: 27,
    pitchUp: 23,
    pitchDown: 18,
    lean: { x: 2, up: 2.4, down: 1.6, roll: 3.5 },
  },
};

const RADIANS = Math.PI / 180;

/**
 * How much of a nod reaches the very edge of the face. On a true ball it would be none, and the
 * corners of a mouth as wide as the head would stay put while its middle rose, turning a smile into
 * a frown whenever the mascot looked up. With some of the lift they keep, the smile only flattens.
 */
const EDGE_LIFT = 0.3;

/** The head's angles, in radians, for a look towards (x, y), each from -1 (left, up) to 1. */
export function headAngles(turn: MascotTurn, x: number, y: number): { yaw: number; pitch: number } {
  const lookX = clamp(x, -1, 1);
  const lookY = clamp(y, -1, 1);
  return {
    yaw: lookX * turn.yaw * RADIANS,
    pitch: lookY * (lookY < 0 ? turn.pitchUp : turn.pitchDown) * RADIANS,
  };
}

/**
 * Carries points of the face round with the head: each is taken to sit on the ball, turned with it
 * and seen from the front again. Null while the head faces straight out, when nothing moves.
 */
export function turner(turn: MascotTurn, x: number, y: number): ((points: Points) => Points) | null {
  const { yaw, pitch } = headAngles(turn, x, y);
  if (yaw === 0 && pitch === 0) return null;
  const [cx, cy, rx, ry] = turn.ball;
  const sinYaw = Math.sin(yaw);
  const cosYaw = Math.cos(yaw);
  const sinPitch = Math.sin(pitch);
  const cosPitch = Math.cos(pitch);
  return (points) => {
    const out: number[] = [];
    for (let i = 0; i < points.length; i += 2) {
      const u = (points[i] - cx) / rx;
      const v = (points[i + 1] - cy) / ry;
      // How far the point stands out towards the viewer. Off the ball's edge it is held a little
      // forward, so the corners of a wide mouth still follow the turn instead of tearing off.
      const w = Math.sqrt(Math.max(0.09, 1 - u * u - v * v));
      // A point carried past the edge of the ball would be behind it: it is kept on the edge, so a
      // wide mouth ends at the side of the head instead of hooking back on itself.
      const depth = Math.max(0, w * cosYaw - u * sinYaw);
      out[i] = cx + rx * (u * cosYaw + w * sinYaw);
      out[i + 1] = cy + ry * (v * cosPitch + mix(depth, 1, EDGE_LIFT) * sinPitch);
    }
    return out;
  };
}

/** The whole head leans and shifts the way it looks, as a neck would: a CSS transform. */
export function headLean(turn: MascotTurn, x: number, y: number): string {
  const lookX = clamp(x, -1, 1);
  const lookY = clamp(y, -1, 1);
  const dx = lookX * turn.lean.x;
  const dy = lookY * (lookY < 0 ? turn.lean.up : turn.lean.down);
  return `translate(${dx.toFixed(2)}%, ${dy.toFixed(2)}%) rotate(${(lookX * turn.lean.roll).toFixed(2)}deg)`;
}

// ---------------------------------------------------------------------------------------------
// Petting

/** Cumulative rub distance (in multiples of the mascot's width) before it starts enjoying a pet. */
export const PET_THRESHOLD = 0.85;
/** Maximum rub distance one pointer event can add, so a sudden jump onto the mascot never triggers a pet. */
const PET_MAX_STEP = 0.35;
/** How fast rub energy fades when the pointer pauses, per second. */
const PET_DECAY_RATE = 1.6;

export interface PetSample {
  /** Accumulated rub energy, in multiples of the mascot's width. */
  energy: number;
  /** Direction of the last horizontal stroke (-1, 0, or 1), used to reward back-and-forth rubs. */
  dirX: -1 | 0 | 1;
}

/**
 * Updates petting energy from one pointer movement across the mascot. Back-and-forth strokes earn a
 * small bonus so gentle head rubs feel effortless while a straight pass across rarely triggers it.
 */
export function petStroke(
  prev: PetSample,
  dx: number,
  dy: number,
  width: number,
  elapsedSeconds: number
): { sample: PetSample; triggered: boolean } {
  const decayed = prev.energy * Math.exp(-Math.max(0, elapsedSeconds) * PET_DECAY_RATE);
  if (width <= 0) return { sample: { energy: decayed, dirX: prev.dirX }, triggered: decayed >= PET_THRESHOLD };

  const step = Math.min(Math.hypot(dx, dy) / width, PET_MAX_STEP);
  let dirX: PetSample['dirX'];
  if (dx > 1.5) dirX = 1;
  else if (dx < -1.5) dirX = -1;
  else dirX = prev.dirX;
  const reversed = prev.dirX !== 0 && dirX !== 0 && dirX !== prev.dirX;
  const gain = step * (reversed ? 1.45 : 1);
  const energy = Math.min(PET_THRESHOLD * 2, decayed + gain);
  return { sample: { energy, dirX }, triggered: energy >= PET_THRESHOLD };
}

/**
 * The cozy nuzzle/squash transform added while the mascot is being petted (`joy` from 0 to 1,
 * `phase` in radians, `strokeX` from -1 to 1 leaning gently into the hand).
 */
export function petTransform(joy: number, phase: number, strokeX: number): string {
  const j = clamp(joy, 0, 1);
  if (j <= 0.001) return '';
  const sx = 1 + j * (0.048 + 0.016 * Math.sin(phase * 2));
  const sy = 1 - j * (0.042 - 0.014 * Math.sin(phase * 2));
  const ty = j * 2.2;
  const rot = j * (clamp(strokeX, -1, 1) * 5.2 + Math.sin(phase) * 3.1);
  return `translateY(${ty.toFixed(2)}%) rotate(${rot.toFixed(2)}deg) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
}

// ---------------------------------------------------------------------------------------------
// The eyes, which look on their own

/** How far an eye's pupil may slide from rest, in units: towards the nose, away from it, up, down. */
export interface EyeTravel {
  inward: number;
  outward: number;
  up: number;
  down: number;
}

/**
 * Where a pupil sits for a gaze towards (x, y), as an offset from rest. `side` is -1 for the eye on
 * the viewer's left and 1 for the one on the right, since "towards the nose" is opposite for the two.
 * The gaze is held to the unit circle first, so a diagonal look never reaches further than a level one.
 */
export function eyeOffset(travel: EyeTravel, side: -1 | 1, x: number, y: number): [number, number] {
  const length = Math.hypot(x, y);
  const scale = length > 1 ? 1 / length : 1;
  const gazeX = x * scale;
  const gazeY = y * scale;
  return [gazeX * (gazeX * side > 0 ? travel.outward : travel.inward), gazeY * (gazeY < 0 ? travel.up : travel.down)];
}

// ---------------------------------------------------------------------------------------------
// Springs

export interface Spring {
  stiffness: number;
  /** 1 settles without passing its mark; less than 1 overshoots a little first. */
  damping: number;
}

/** The head follows the cursor unhurried. */
export const HEAD_SPRING: Spring = { stiffness: 110, damping: 0.95 };
/** The eyes get there first, and settle with the faintest overshoot. */
export const EYE_SPRING: Spring = { stiffness: 330, damping: 0.78 };

/** One step of a damped spring: the new value and speed after `seconds`. */
export function springStep(
  value: number,
  speed: number,
  target: number,
  seconds: number,
  spring: Spring
): [number, number] {
  // Small steps keep it stable through a dropped frame.
  const steps = Math.max(1, Math.ceil(seconds / 0.008));
  const dt = seconds / steps;
  const drag = 2 * spring.damping * Math.sqrt(spring.stiffness);
  let at = value;
  let rate = speed;
  for (let i = 0; i < steps; i++) {
    rate += ((target - at) * spring.stiffness - rate * drag) * dt;
    at += rate * dt;
  }
  return [at, rate];
}

// ---------------------------------------------------------------------------------------------
// Blending one outline into another

/** How many points a contour is redrawn with when two with different point counts are blended. */
export const MORPH_POINTS = 32;

/** Points spread evenly along a line, both ends kept. */
export function resampleOpen(points: Points, count: number): Points {
  return resample(points, count, false);
}

/** Points spread evenly round a closed outline, starting from its first point. */
export function resampleClosed(points: Points, count: number): Points {
  return resample(points, count, true);
}

function resample(points: Points, count: number, closed: boolean): Points {
  const total = points.length / 2;
  if (total === 0 || count <= 0) return [];
  const segments = closed ? total : total - 1;
  const along: number[] = [0];
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = ((i + 1) % total) * 2;
    along.push(along[i] + Math.hypot(points[b] - points[a], points[b + 1] - points[a + 1]));
  }
  const length = along[segments];
  const steps = closed ? count : count - 1;
  const out: number[] = [];
  let segment = 0;
  for (let i = 0; i < count; i++) {
    const at = steps === 0 ? 0 : (length * i) / steps;
    while (segment < segments - 1 && along[segment + 1] < at) segment++;
    const span = along[segment + 1] - along[segment];
    const t = span > 0 ? clamp((at - along[segment]) / span, 0, 1) : 0;
    const a = segment * 2;
    const b = ((segment + 1) % total) * 2;
    out.push(mix(points[a], points[b], t), mix(points[a + 1], points[b + 1], t));
  }
  return out;
}

function closedPointOffset(i: number, count: number, shift: number, step: 1 | -1): number {
  return ((shift + i * step + count * 2) % count) * 2;
}

function reindexClosed(contour: Points, count: number, shift: number, step: 1 | -1): Points {
  const out: Points = [];
  for (let i = 0; i < count; i++) {
    const j = closedPointOffset(i, count, shift, step);
    out.push(contour[j], contour[j + 1]);
  }
  return out;
}

/**
 * The closed outline `contour` again, starting from the point (and going round in the direction)
 * that lies closest to `reference`, so that blending the two does not twist. Same point count.
 */
export function alignClosed(reference: Points, contour: Points): Points {
  const count = contour.length / 2;
  let best = contour;
  let least = Infinity;
  for (const step of [1, -1] as const) {
    for (let shift = 0; shift < count; shift++) {
      let sum = 0;
      for (let i = 0; i < count && sum < least; i++) {
        const j = closedPointOffset(i, count, shift, step);
        sum += (reference[i * 2] - contour[j]) ** 2 + (reference[i * 2 + 1] - contour[j + 1]) ** 2;
      }
      if (sum < least) {
        least = sum;
        best = reindexClosed(contour, count, shift, step);
      }
    }
  }
  return best;
}

export function blendPoints(from: Points, to: Points, t: number): Points {
  const out: number[] = [];
  for (let i = 0; i < to.length; i++) out[i] = mix(from[i] ?? to[i], to[i], t);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Mouths

/** One drawn piece of a mouth: filled outlines, or open lines. */
export interface MouthLayer {
  fill: string;
  stroke?: string;
  width?: number;
  open?: boolean;
  contours: Points[];
}

export interface MouthShape {
  /** The middle of the lip line: a mouth that fades in grows out from here. */
  anchor: readonly [number, number];
  layers: MouthLayer[];
}

/** What two mouths must share to be blended point by point: the same pieces, painted alike. */
const signature = (shape: MouthShape) =>
  shape.layers
    .map((layer) =>
      [layer.fill, layer.stroke ?? '', layer.width ?? 0, layer.open ? 1 : 0, layer.contours.length].join()
    )
    .join('|');

export function canMorph(a: MouthShape, b: MouthShape): boolean {
  return signature(a) === signature(b);
}

/** Mouths that can be blended into one another share a family, and its paths on the page. */
export interface MouthFamily {
  anchor: readonly [number, number];
  /** How each piece is painted; the outlines themselves are in the poses. */
  layers: MouthLayer[];
}

export interface MouthRig {
  families: MouthFamily[];
  /** For each expression, its family and its outlines (every layer's, one after another). */
  poses: Record<MascotExpression, { family: number; contours: Points[] }>;
}

function normalizeFamilyContours(members: { contour: Points; open: MouthLayer['open'] }[][]): void {
  const reference = members[0];
  reference.forEach(({ open }, at) => {
    if (members.every((contours) => contours[at].contour.length === reference[at].contour.length)) return;
    const resampleContour = open ? resampleOpen : resampleClosed;
    members.forEach((contours, member) => {
      const evenly = resampleContour(contours[at].contour, MORPH_POINTS);
      contours[at].contour = member > 0 && !open ? alignClosed(reference[at].contour, evenly) : evenly;
    });
  });
}

/**
 * Sorts a mascot's mouths into families and gives every mouth of a family the same number of points
 * per outline, matched up, so that any two can be blended. Outlines drawn with the same number of
 * points are taken to correspond as drawn; the others are redrawn with evenly spread points.
 */
export function buildMouthRig(shapes: Record<MascotExpression, MouthShape>): MouthRig {
  const families: MouthFamily[] = [];
  const members: MascotExpression[][] = [];
  const representatives: MouthShape[] = [];
  for (const expression of EXPRESSIONS) {
    const shape = shapes[expression];
    let family = representatives.findIndex((other) => canMorph(other, shape));
    if (family < 0) {
      family = families.length;
      families.push({ anchor: shape.anchor, layers: shape.layers });
      representatives.push(shape);
      members.push([]);
    }
    members[family].push(expression);
  }

  const poses = {} as MouthRig['poses'];
  members.forEach((expressions, family) => {
    const memberContours = expressions.map((expression) =>
      shapes[expression].layers.flatMap((layer) => layer.contours.map((contour) => ({ contour, open: layer.open })))
    );
    normalizeFamilyContours(memberContours);
    expressions.forEach((expression, member) => {
      poses[expression] = { family, contours: memberContours[member].map(({ contour }) => contour) };
    });
  });
  return { families, poses };
}

/** A mouth at one moment: how much of each family shows, how far it has grown, and its outlines. */
export interface MouthPose {
  opacity: number[];
  /** 0 is tucked up against the lip line, 1 is full size. */
  grow: number[];
  contours: Points[][];
}

/** The settled mouth for an expression. */
export function mouthRest(rig: MouthRig, expression: MascotExpression): MouthPose {
  const target = rig.poses[expression];
  return {
    opacity: rig.families.map((_, family) => (family === target.family ? 1 : 0)),
    grow: rig.families.map((_, family) => (family === target.family ? 1 : 0)),
    contours: rig.families.map((_, family) =>
      family === target.family
        ? target.contours
        : rig.poses[EXPRESSIONS.find((other) => rig.poses[other].family === family)!].contours
    ),
  };
}

/** How one expression's mouth turns into another's. */
export function mouthTransition(
  rig: MouthRig,
  from: MascotExpression,
  to: MascotExpression
): 'none' | 'morph' | 'crossfade' {
  if (from === to) return 'none';
  return rig.poses[from].family === rig.poses[to].family ? 'morph' : 'crossfade';
}

/**
 * The mouth `t` of the way (0 to 1) from the pose `from`, whatever it is, to an expression's.
 * Within a family the outlines are blended point by point. Across families, where the pieces differ,
 * the old mouth fades and shrinks away while the new one fades and grows in. Starting from a pose
 * that is itself part-way through a change carries on from exactly there.
 */
export function blendMouth(rig: MouthRig, from: MouthPose, to: MascotExpression, t: number): MouthPose {
  const target = rig.poses[to];
  return {
    opacity: from.opacity.map((opacity, family) => mix(opacity, family === target.family ? 1 : 0, t)),
    grow: from.grow.map((grow, family) => mix(grow, family === target.family ? 1 : 0, t)),
    contours: from.contours.map((contours, family) => {
      if (family !== target.family) return contours;
      // Out of sight, it takes its new shape at once and only fades in.
      if (from.opacity[family] <= 0.02) return target.contours;
      return contours.map((contour, at) => blendPoints(contour, target.contours[at], t));
    }),
  };
}
