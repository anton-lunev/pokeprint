import type { MascotCharacter } from './mascotArt';
import { MASCOT_MOUTHS } from './mascotMouths';
import {
  blendMouth,
  buildMouthRig,
  eyeOffset,
  MASCOT_TURN,
  mix,
  mouthRest,
  parsePoints,
  smoothStep,
  turner,
  type EyeTravel,
  type MascotExpression,
  type MouthPose,
  type MouthRig,
  type Points,
} from './mascotMotion';
import { TRACED } from './mascotPaths';

/**
 * A mascot's face as a fixed set of drawn pieces and the rule for where each one is at any moment.
 *
 * The pieces never change for a character, whatever it is feeling or looking at: MascotHead draws
 * them once, and from then on only their outlines and opacities are rewritten (by the rig, straight
 * on the page), so nothing is ever taken down and put up again.
 *
 * An eye is its socket, which stays put, and what is inside it (pupil, iris, catchlight), which
 * slides towards whatever the mascot is looking at and is clipped to the socket. A smiling arc lies
 * over each eye, out of sight until the eye shuts in a smile or a wink. A mouth is one set of
 * outlines per family of mouths that can be blended into one another (see mascotMouths.ts).
 */

// ---------------------------------------------------------------------------------------------
// Paths

const f = (value: number) => String(Math.round(value * 100) / 100);

const corners = new WeakMap<Points, boolean[]>();

/** Which points of a closed outline are corners: a turn of more than about 48°. */
function cornersOf(n: Points): boolean[] {
  const cached = corners.get(n);
  if (cached) return cached;

  const count = n.length / 2;
  const sharp: boolean[] = [];
  for (let i = 0; i < count; i++) {
    const p = ((i - 1 + count) % count) * 2;
    const q = ((i + 1) % count) * 2;
    const ax = n[i * 2] - n[p];
    const ay = n[i * 2 + 1] - n[p + 1];
    const bx = n[q] - n[i * 2];
    const by = n[q + 1] - n[i * 2 + 1];
    const la = Math.hypot(ax, ay);
    const lb = Math.hypot(bx, by);
    sharp[i] = la > 0 && lb > 0 && (ax * bx + ay * by) / (la * lb) < 0.669;
  }
  corners.set(n, sharp);
  return sharp;
}

/**
 * A smooth closed path through the points (Catmull-Rom), keeping sharp turns sharp: ear tips and
 * tufts of fur stay pointed. Which turns are sharp is read from `drawn`, the outline as it was
 * drawn, so a corner stays a corner (and a curve a curve) however the head has turned since.
 */
export function closedPath(n: Points, drawn: Points = n): string {
  const count = n.length / 2;
  if (count < 3) return '';
  const sharp = cornersOf(drawn);
  const tx: number[] = [];
  const ty: number[] = [];
  for (let i = 0; i < count; i++) {
    const p = ((i - 1 + count) % count) * 2;
    const q = ((i + 1) % count) * 2;
    tx[i] = sharp[i] ? 0 : (n[q] - n[p]) / 6;
    ty[i] = sharp[i] ? 0 : (n[q + 1] - n[p + 1]) / 6;
  }
  let d = `M${f(n[0])} ${f(n[1])}`;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    d += `C${f(n[i * 2] + tx[i])} ${f(n[i * 2 + 1] + ty[i])} ${f(n[j * 2] - tx[j])} ${f(n[j * 2 + 1] - ty[j])} ${f(n[j * 2])} ${f(n[j * 2 + 1])}`;
  }
  return `${d}Z`;
}

/** An open line through the points. */
function openPath(n: Points): string {
  let d = `M${f(n[0])} ${f(n[1])}`;
  for (let i = 2; i < n.length; i += 2) d += `L${f(n[i])} ${f(n[i + 1])}`;
  return d;
}

export const pathOf = (contours: string[]) => contours.map((contour) => closedPath(parsePoints(contour))).join('');

// ---------------------------------------------------------------------------------------------
// Eyes

/** A traced outline of an eye: which of its shapes, and which outline of that shape. */
type Ref = readonly [shape: number, contour: number];

interface EyeSpec {
  /** The eye's own outline: what is inside it is clipped to this. */
  socket: Ref;
  /** What shows behind the moving parts: the white of the eye. The ink of the outline when left out. */
  back?: string;
  /** The width of the outline redrawn on top, inside the socket's edge, where moving parts reach it. */
  line?: number;
  /** A dark rim this wide round all the moving parts together: the iris's own outline. */
  rim?: number;
  /**
   * What slides with the gaze, back to front: traced outlines, or outlines `drawn` here from them
   * (then painted like the first one in `of`). `follow` is how much of the way it goes (1 when left out).
   */
  parts: { of: Ref[]; drawn?: string[]; follow?: number }[];
  /** Lines that are part of the eye but outside it: they blink with it. */
  lashes?: Ref[];
  /** Lines over the eye that stay where they are whatever it does. */
  brows?: Ref[];
  /** The outline that has to stay inside the socket wherever the eye looks: its pupil or catchlight. */
  keep: Ref;
  travel: EyeTravel;
  /** How far the whole eye shifts towards what it looks at, in units: for eyes that are all pupil. */
  lead?: number;
}

/**
 * How each mascot's traced eyes come apart, left eye then right.
 *
 * Pikachu's and Eevee's eyes are dark all over, so what moves is their shine (and for Eevee the
 * lighter foot of the iris), and the eye itself leads a little. Charmander's dark pupil fills the
 * eye and slides over the white behind it, under a catchlight that barely stirs. Bulbasaur's red
 * iris and white pupil slide across a large white, so it has much the furthest to look sideways.
 *
 * The limits are what each traced eye has room for: the pupil or catchlight named in `keep` stays
 * within the socket's outline in every direction (the tests hold them to that). Where it rests hard
 * against the lid already, as Bulbasaur's pupil does on the side of its nose, it has little to give.
 */
const EYES: Record<MascotCharacter, [EyeSpec, EyeSpec]> = {
  pikachu: [
    {
      socket: [0, 0],
      parts: [{ of: [[1, 0]] }],
      keep: [1, 0],
      travel: { inward: 0.7, outward: 1.5, up: 0.5, down: 1.5 },
      lead: 0.9,
    },
    {
      socket: [0, 0],
      parts: [{ of: [[1, 0]] }],
      keep: [1, 0],
      travel: { inward: 0.7, outward: 1.5, up: 0.5, down: 1.5 },
      lead: 0.9,
    },
  ],
  charmander: [
    {
      socket: [0, 0],
      back: '#FFFFFF',
      line: 1.8,
      parts: [
        // The pupil: the socket's outline, drawn in from its outer edge by the sliver of white there.
        {
          of: [[0, 0]],
          drawn: [
            '302 382 289 385 277 396 257 434 256 470 251 528 258 570 262 586 284 596 311 600 338 590 351 575 362 524 362 477 358 449 343 409 324 388',
          ],
        },
        { of: [[1, 0]] },
        { of: [[2, 1]], follow: 0.25 },
      ],
      brows: [[0, 4]],
      keep: [2, 1],
      travel: { inward: 1.7, outward: 1.7, up: 1.3, down: 1.5 },
    },
    {
      socket: [0, 0],
      back: '#FFFFFF',
      line: 1.8,
      parts: [
        {
          of: [[0, 0]],
          drawn: [
            '708 374 694 376 672 399 658 427 647 472 642 521 644 553 654 578 670 590 707 587 734 578 741 561 747 529 747 472 735 423 716 386',
          ],
        },
        { of: [[1, 0]] },
        { of: [[2, 0]], follow: 0.25 },
      ],
      brows: [[0, 4]],
      keep: [2, 0],
      travel: { inward: 1.7, outward: 1.7, up: 1.3, down: 1.5 },
    },
  ],
  bulbasaur: [
    {
      socket: [0, 0],
      back: '#F0F2F2',
      line: 2,
      rim: 1.3,
      parts: [
        { of: [[1, 0]] },
        {
          of: [
            [2, 0],
            [2, 1],
          ],
        },
        { of: [[3, 0]] },
      ],
      keep: [3, 0],
      travel: { inward: 0.55, outward: 3, up: 0.6, down: 1.5 },
    },
    {
      socket: [0, 0],
      back: '#F0F2F2',
      line: 2,
      rim: 1.3,
      parts: [
        { of: [[1, 0]] },
        {
          of: [
            [2, 0],
            [2, 1],
            [2, 2],
          ],
        },
        { of: [[3, 0]] },
      ],
      keep: [3, 0],
      travel: { inward: 0.55, outward: 3, up: 0.6, down: 1.5 },
    },
  ],
  eevee: [
    {
      socket: [0, 3],
      line: 1.7,
      parts: [{ of: [[2, 0]] }, { of: [[3, 0]] }, { of: [[1, 0]] }],
      lashes: [[0, 6]],
      keep: [1, 0],
      travel: { inward: 0.9, outward: 1, up: 0.3, down: 1.2 },
      lead: 0.8,
    },
    {
      socket: [0, 2],
      line: 1.7,
      parts: [{ of: [[2, 0]] }, { of: [[3, 0]] }, { of: [[1, 0]] }],
      lashes: [[0, 5]],
      keep: [1, 0],
      travel: { inward: 0.9, outward: 1, up: 0.3, down: 1.2 },
      lead: 0.8,
    },
  ],
};

/** One eye, ready to draw: its outlines in units, in the neutral pose. */
export interface EyeRig {
  /** -1 for the eye on the viewer's left, 1 for the one on the right. */
  side: -1 | 1;
  socket: Points;
  /** The middle of the socket: a blink closes on it. */
  centre: readonly [number, number];
  back: string;
  line: number;
  rim: number;
  parts: { fill: string; follow: number; contours: Points[] }[];
  lashes: Points[];
  brows: Points[];
  keep: { contour: Points; follow: number };
  travel: EyeTravel;
  lead: number;
  /** The closed, smiling eye: an arc over where the eye is. */
  arc: Points;
}

function boxOf(points: Points): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    x0 = Math.min(x0, points[i]);
    x1 = Math.max(x1, points[i]);
    y0 = Math.min(y0, points[i + 1]);
    y1 = Math.max(y1, points[i + 1]);
  }
  return [x0, y0, x1, y1];
}

/** A quadratic curve from one corner of the eye, up over its middle, to the other. */
function arcOver(socket: Points, reach: number): Points {
  const [x0, y0, x1, y1] = boxOf(socket);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const half = Math.min((x1 - x0) / 2, reach);
  const points: Points = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    points.push(cx - half + 2 * half * t, cy + half * 0.45 - 2 * t * (1 - t) * half * 1.7);
  }
  return points;
}

function buildEyes(character: MascotCharacter): [EyeRig, EyeRig] {
  const head = TRACED[character];
  const features = [
    head.features.find((feature) => feature.role === 'eyeL')!,
    head.features.find((feature) => feature.role === 'eyeR')!,
  ];
  const reach = MASCOT_TURN[character].ball[2] * 0.2;
  const rigs = EYES[character].map((spec, index): EyeRig => {
    const { shapes } = features[index];
    const at = ([shape, contour]: Ref) => parsePoints(shapes[shape].contours[contour]);
    const socket = at(spec.socket);
    const [x0, y0, x1, y1] = boxOf(socket);
    const keepPart = spec.parts.find((part) =>
      part.of.some((ref) => ref[0] === spec.keep[0] && ref[1] === spec.keep[1])
    );
    return {
      side: index === 0 ? -1 : 1,
      socket,
      centre: [(x0 + x1) / 2, (y0 + y1) / 2],
      back: spec.back ?? head.ink,
      line: spec.line ?? 0,
      rim: spec.rim ?? 0,
      parts: spec.parts.map((part) => ({
        fill: shapes[part.of[0][0]].fill,
        follow: part.follow ?? 1,
        contours: part.drawn?.map(parsePoints) ?? part.of.map(at),
      })),
      lashes: (spec.lashes ?? []).map(at),
      brows: (spec.brows ?? []).map(at),
      keep: { contour: at(spec.keep), follow: keepPart?.follow ?? 1 },
      travel: spec.travel,
      lead: spec.lead ?? 0,
      arc: arcOver(socket, reach),
    };
  });
  return [rigs[0], rigs[1]];
}

// ---------------------------------------------------------------------------------------------
// Expressions

/** What the eyes do for each expression: how open each is (0 is the smiling arc), and how wide. */
const EYES_FOR: Record<MascotExpression, { open: readonly [number, number]; lid: number }> = {
  idle: { open: [1, 1], lid: 1 },
  printing: { open: [1, 1], lid: 1 },
  // The right eye winks.
  flip: { open: [1, 0], lid: 1 },
  happy: { open: [0, 0], lid: 1 },
};

/** Everything about a face that an expression decides, at one moment. */
export interface FacePose {
  /** How open each eye is: 1 is the eye itself, 0 the smiling arc. */
  open: readonly [number, number];
  /** How tall the open eyes are drawn; 1 is as traced. */
  lid: number;
  mouth: MouthPose;
}

/** Where the face is turned and what its eyes are doing, apart from its expression. */
export interface FaceLook {
  /** Where the head is turned to, x and y, each from -1 to 1. */
  head: readonly [number, number];
  /** Where the eyes are looking, the same way. */
  gaze: readonly [number, number];
  /** How far through a blink the eyes are: 0 open, 1 shut. */
  blink: number;
}

export const FACING: FaceLook = { head: [0, 0], gaze: [0, 0], blink: 0 };

// ---------------------------------------------------------------------------------------------
// The face's pieces

export interface Paint {
  fill: string;
  stroke?: string;
  width?: number;
  /** Overlapping outlines of one piece cut holes in it, as traced, unless it is `nonzero`. */
  rule?: 'nonzero';
}

/**
 * The face as MascotHead draws it. `path` is a piece's place among the face's paths and `fade` a
 * group's place among its fading groups, both counted in the order they come on the page, which is
 * the order a frame lists their outlines and opacities in.
 */
export type FaceNode =
  | { kind: 'path'; path: number; paint: Paint }
  | { kind: 'group'; fade?: number; clip?: string; children: FaceNode[] }
  | { kind: 'clip'; path: number; key: string };

interface Moment {
  pose: FacePose;
  turn: (points: Points) => Points;
  /** Each eye's shift as a whole, the slide of what is inside it, and how tall it is drawn. */
  eyes: { leadX: number; leadY: number; x: number; y: number; lid: number }[];
}

type Draw = (moment: Moment) => string;
type Fade = (moment: Moment) => number;

export interface FaceModel {
  /** The clip for the face: the inside of the head, without anything that sits on top of it. */
  clip: string;
  nodes: FaceNode[];
  eyes: [EyeRig, EyeRig];
  mouth: MouthRig;
  draws: Draw[];
  fades: Fade[];
}

/**
 * Where a face stops when it is not the whole silhouette. Bulbasaur's bulb is behind its head: a
 * face tipped back must end at the brow line, not run on up the bulb.
 */
const FACE_CLIP: Partial<Record<MascotCharacter, string[]>> = {
  bulbasaur: [
    '287 436 252 418 235 451 219 522 219 564 223 589 202 649 192 716 192 766 199 815 215 857 237 881 277 911 323 932 375 947 442 958 539 959 579 954 652 940 701 923 749 894 768 876 787 839 801 779 798 701 777 594 782 529 774 446 769 438 767 425 762 424 733 431 718 439 707 436 651 461 631 479 623 481 558 469 502 464 434 466 369 476 329 461',
  ],
};

/** How far a mouth that is fading in or out has shrunk towards its lip line, across and down. */
const TUCKED = [0.92, 0.4];

function buildFace(character: MascotCharacter): FaceModel {
  const head = TRACED[character];
  const eyes = buildEyes(character);
  const mouth = buildMouthRig(MASCOT_MOUTHS[character]);
  const draws: Draw[] = [];
  const fades: Fade[] = [];

  const path = (paint: Paint, draw: Draw): FaceNode => {
    draws.push(draw);
    return { kind: 'path', path: draws.length - 1, paint };
  };
  const fading = (fade: Fade, children: FaceNode[]): FaceNode => {
    fades.push(fade);
    return { kind: 'group', fade: fades.length - 1, children };
  };

  const eyeNode = (rig: EyeRig, index: number): FaceNode => {
    /** A point of the eye, moved with it: slid by its gaze, squashed by its lid, turned with the head. */
    const place = (moment: Moment, points: Points, follow: number): Points => {
      const eye = moment.eyes[index];
      const dx = eye.leadX + eye.x * follow;
      const dy = eye.leadY + eye.y * follow;
      const cy = rig.centre[1] + eye.leadY;
      const out: number[] = [];
      for (let i = 0; i < points.length; i += 2) {
        out[i] = points[i] + dx;
        out[i + 1] = cy + (points[i + 1] + dy - cy) * eye.lid;
      }
      return moment.turn(out);
    };
    const socket: Draw = (moment) => closedPath(place(moment, rig.socket, 0), rig.socket);
    const key = `eye${index}`;

    // Pieces are numbered as they are made, so they are made in the order they are drawn on the page.
    draws.push(socket);
    const children: FaceNode[] = [{ kind: 'clip', path: draws.length - 1, key }];

    const open: FaceNode[] = [path({ fill: rig.back }, socket)];
    const inside: FaceNode[] = [];
    if (rig.rim > 0) {
      inside.push(
        path({ fill: head.ink, stroke: head.ink, width: rig.rim, rule: 'nonzero' }, (moment) =>
          rig.parts
            .flatMap((part) => part.contours.map((contour) => closedPath(place(moment, contour, part.follow), contour)))
            .join('')
        )
      );
    }
    for (const part of rig.parts) {
      inside.push(
        path({ fill: part.fill }, (moment) =>
          part.contours.map((contour) => closedPath(place(moment, contour, part.follow), contour)).join('')
        )
      );
    }
    if (rig.line > 0) inside.push(path({ fill: 'none', stroke: head.ink, width: rig.line }, socket));
    open.push({ kind: 'group', clip: key, children: inside });
    if (rig.lashes.length > 0) {
      open.push(
        path({ fill: head.ink }, (moment) =>
          rig.lashes.map((contour) => closedPath(place(moment, contour, 0), contour)).join('')
        )
      );
    }

    children.push(fading((moment) => smoothStep(0.25, 0.6, moment.pose.open[index]), open));
    children.push(
      fading(
        (moment) => 1 - smoothStep(0.15, 0.55, moment.pose.open[index]),
        [path({ fill: 'none', stroke: head.ink, width: 1.5 }, (moment) => openPath(moment.turn(rig.arc)))]
      )
    );
    if (rig.brows.length > 0) {
      children.push(
        path({ fill: head.ink }, (moment) =>
          rig.brows.map((contour) => closedPath(moment.turn(contour), contour)).join('')
        )
      );
    }
    return { kind: 'group', children };
  };

  const mouthNodes = (): FaceNode[] =>
    mouth.families.map((family, at) => {
      const [ax, ay] = family.anchor;
      // Stable reference contours for this family (already resampled to the family's morph point count)
      // so Catmull-Rom corners hit the WeakMap cache and never snap mid-morph.
      const baseContours = Object.values(mouth.poses).find((p) => p.family === at)?.contours;
      // A family's outlines are kept in one list, layer after layer.
      let next = 0;
      const children = family.layers.map((layer) => {
        const from = next;
        next += layer.contours.length;
        return path({ fill: layer.fill, stroke: layer.stroke, width: layer.width }, (moment) => {
          const pose = moment.pose.mouth;
          if (pose.opacity[at] <= 0.001) return '';
          const grow = pose.grow[at];
          const sx = mix(TUCKED[0], 1, grow);
          const sy = mix(TUCKED[1], 1, grow);
          let d = '';
          for (let i = 0; i < layer.contours.length; i++) {
            const contour = pose.contours[at][from + i];
            const refContour = baseContours?.[from + i] ?? contour;
            let sized = contour;
            if (grow < 0.999) {
              sized = [];
              for (let k = 0; k < contour.length; k += 2) {
                sized[k] = ax + (contour[k] - ax) * sx;
                sized[k + 1] = ay + (contour[k + 1] - ay) * sy;
              }
            }
            d += layer.open ? openPath(moment.turn(sized)) : closedPath(moment.turn(sized), refContour);
          }
          return d;
        });
      });
      return fading((moment) => moment.pose.mouth.opacity[at], children);
    });

  const nodes: FaceNode[] = [];
  for (const feature of head.features) {
    if (feature.role === 'eyeL') nodes.push(eyeNode(eyes[0], 0));
    else if (feature.role === 'eyeR') nodes.push(eyeNode(eyes[1], 1));
    else if (feature.role === 'mouth') nodes.push(...mouthNodes());
    else {
      const children = feature.shapes
        .filter((shape) => shape.contours.length > 0)
        .map((shape) => {
          const contours = shape.contours.map(parsePoints);
          return path({ fill: shape.fill }, (moment) =>
            contours.map((contour) => closedPath(moment.turn(contour), contour)).join('')
          );
        });
      nodes.push({ kind: 'group', children });
    }
  }

  return { clip: pathOf(FACE_CLIP[character] ?? head.clip), nodes, eyes, mouth, draws, fades };
}

const models = new Map<MascotCharacter, FaceModel>();

export function faceModel(character: MascotCharacter): FaceModel {
  const existing = models.get(character);
  if (existing) return existing;
  const model = buildFace(character);
  models.set(character, model);
  return model;
}

// ---------------------------------------------------------------------------------------------
// Poses and frames

const rests = new Map<string, FacePose>();

/** The settled face for an expression. */
export function restPose(character: MascotCharacter, expression: MascotExpression): FacePose {
  const key = `${character}|${expression}`;
  const cached = rests.get(key);
  if (cached) return cached;
  const pose = { ...EYES_FOR[expression], mouth: mouthRest(faceModel(character).mouth, expression) };
  rests.set(key, pose);
  return pose;
}

/** The face `t` of the way (0 to 1) from the pose `from`, whatever it is, to an expression's. */
export function blendPose(character: MascotCharacter, from: FacePose, to: MascotExpression, t: number): FacePose {
  const target = EYES_FOR[to];
  return {
    open: [mix(from.open[0], target.open[0], t), mix(from.open[1], target.open[1], t)],
    lid: mix(from.lid, target.lid, t),
    mouth: blendMouth(faceModel(character).mouth, from.mouth, to, t),
  };
}

const still = (points: Points) => points;

/** Where the pupil of one eye sits, as an offset from rest, for a gaze towards (x, y). */
export function pupilOffset(rig: EyeRig, x: number, y: number): [number, number] {
  return eyeOffset(rig.travel, rig.side, x, y);
}

export interface FaceFrame {
  /** The outline of every path of the face, in the order MascotHead draws them. */
  paths: string[];
  /** The opacity of every fading group, in the same order. */
  fades: number[];
}

/** The whole face at one moment. */
export function renderFace(character: MascotCharacter, pose: FacePose, look: FaceLook = FACING): FaceFrame {
  const model = faceModel(character);
  const moment: Moment = {
    pose,
    turn: turner(MASCOT_TURN[character], look.head[0], look.head[1]) ?? still,
    eyes: model.eyes.map((rig, index) => {
      const [x, y] = pupilOffset(rig, look.gaze[0], look.gaze[1]);
      const open = pose.open[index];
      return {
        leadX: look.gaze[0] * rig.lead,
        leadY: look.gaze[1] * rig.lead,
        x,
        y,
        // Shutting in a smile, the eye flattens as it gives way to the arc; a blink flattens it too.
        lid: pose.lid * (1 - 0.92 * look.blink) * mix(0.12, 1, open),
      };
    }),
  };
  return { paths: model.draws.map((draw) => draw(moment)), fades: model.fades.map((fade) => fade(moment)) };
}
