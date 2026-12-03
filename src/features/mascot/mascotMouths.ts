import type { MascotCharacter } from './mascotArt';
import { TRACED } from './mascotPaths';
import { mix, parsePoints, type MascotExpression, type MouthShape, type Points } from './mascotMotion';

/**
 * The mascots' mouths, one for each expression.
 *
 * A mouth is two lips, each a line of the same number of points from the left corner to the right,
 * drawn as one outline: along the upper lip and back along the lower. Closed, the two lips lie on
 * top of each other and the outline is just the lip line; open, the space between them is the inside
 * of the mouth, with a tongue. Because every mouth of a mascot is built the same way, any one can be
 * blended into any other, point by point.
 *
 * The lip lines at rest follow the middle of the lines traced from the frames (mascotPaths.ts), so
 * the resting faces are the characters' own; the other expressions bend those lines. Charmander's
 * laugh is the grin traced from its frame, teeth and all: it has more pieces than a pair of lips, so
 * it is swapped in rather than blended.
 */

interface Lips {
  upper: Points;
  /** The lower lip; the same as the upper one when the mouth is shut. */
  lower?: Points;
  /** How much tongue shows, from none to a mouthful. */
  tongue?: number;
}

interface MouthPaint {
  ink: string;
  inside: string;
  tongue: string;
}

const LINE = 1;

/** The outline round both lips: out along the upper one, back along the lower. */
function ring(upper: Points, lower: Points): Points {
  const out = upper.slice();
  for (let i = lower.length / 2 - 2; i >= 1; i--) out.push(lower[i * 2], lower[i * 2 + 1]);
  return out;
}

/** A tongue lying on the lower lip, across the middle half of the mouth. Shut or empty, it is flat. */
function tongueOf(upper: Points, lower: Points, amount: number): Points {
  const count = upper.length / 2;
  const first = Math.round((count - 1) * 0.25);
  const last = count - 1 - first;
  const top: number[] = [];
  const bottom: number[] = [];
  for (let i = first; i <= last; i++) {
    const rise = 0.1 + Math.sin((Math.PI * (i - first)) / (last - first)) * 0.5 * amount;
    for (const axis of [0, 1]) {
      const low = lower[i * 2 + axis];
      const high = upper[i * 2 + axis];
      top.push(mix(low, high, rise));
      bottom.push(mix(low, high, 0.1));
    }
  }
  return ring(top, bottom);
}

function lipsShape({ upper, lower = upper, tongue = 0 }: Lips, paint: MouthPaint): MouthShape {
  const count = upper.length / 2;
  let x = 0;
  let y = 0;
  for (let i = 0; i < count; i++) {
    x += upper[i * 2] / count;
    y += upper[i * 2 + 1] / count;
  }
  return {
    anchor: [x, y],
    layers: [
      { fill: paint.inside, stroke: paint.ink, width: LINE, contours: [ring(upper, lower)] },
      { fill: paint.tongue, contours: [tongueOf(upper, lower, tongue)] },
    ],
  };
}

/** A traced mouth, as it is in the frame. */
function tracedMouth(character: MascotCharacter): MouthShape {
  const mouth = TRACED[character].features.find((feature) => feature.role === 'mouth')!;
  const [x0, y0, x1] = mouth.box;
  return {
    anchor: [(x0 + x1) / 2, y0 + 3],
    layers: mouth.shapes
      .filter((shape) => shape.contours.length > 0)
      .map((shape) => ({ fill: shape.fill, contours: shape.contours.map(parsePoints) })),
  };
}

const PIKACHU: Record<MascotExpression, Lips> = {
  // The little "w".
  idle: {
    upper: [
      40, 79.2, 41.6, 80.25, 43.8, 80.65, 46.4, 80.1, 49.3, 78.4, 50.6, 78.4, 53.3, 80.05, 55.4, 80.65, 57.9, 80.4,
      59.8, 79.25,
    ],
  },
  // Open a little under the "w": keen.
  printing: {
    upper: [
      40, 79.2, 41.6, 80.25, 43.8, 80.65, 46.4, 80.1, 49.3, 78.4, 50.6, 78.4, 53.3, 80.05, 55.4, 80.65, 57.9, 80.4,
      59.8, 79.25,
    ],
    lower: [
      40, 79.2, 41.7, 80.5, 44, 81.4, 46.6, 82.5, 49.2, 83.1, 50.7, 83.1, 53.3, 82.5, 55.3, 81.4, 57.8, 80.6, 59.8,
      79.25,
    ],
    tongue: 0.5,
  },
  // One corner pulled up: a smirk to go with the wink.
  flip: {
    upper: [
      40.6, 80.3, 42.3, 81.1, 44.5, 81.2, 46.9, 80.4, 49.5, 78.7, 50.8, 78.6, 53.5, 79.9, 55.8, 80.2, 58.4, 79.3, 60.4,
      77.4,
    ],
  },
  // A laugh, wide open under the "w".
  happy: {
    upper: [41.2, 78.8, 43, 80, 45, 80.5, 47.2, 79.9, 49.4, 78.5, 50.6, 78.5, 52.8, 79.9, 55, 80.5, 57, 80, 58.8, 78.8],
    lower: [
      41.2, 78.8, 41.8, 82.6, 43.6, 86, 46.2, 88.3, 49, 89.3, 51, 89.3, 53.8, 88.3, 56.4, 86, 58.2, 82.6, 58.8, 78.8,
    ],
    tongue: 1,
  },
};

const CHARMANDER_LIP: Points = [
  24.3, 66.4, 27.3, 68.3, 32, 69.3, 43.2, 69.5, 47.5, 71.6, 50.7, 72.5, 54.2, 71.2, 57.6, 69.3, 67.5, 68.3, 74.8, 67,
  77.3, 64.9,
];

const CHARMANDER: Record<Exclude<MascotExpression, 'happy'>, Lips> = {
  // Its wide lip line, shut: the top edge of the grin it laughs with.
  idle: { upper: CHARMANDER_LIP },
  // Open in the middle, the ends of the lip line left as the corners of the mouth: eager.
  printing: {
    upper: CHARMANDER_LIP,
    lower: [
      24.3, 66.4, 27.3, 68.3, 32, 69.3, 40.6, 73.6, 46.5, 76.6, 50.7, 77.3, 55, 76.4, 60.6, 73.2, 67.5, 68.3, 74.8, 67,
      77.3, 64.9,
    ],
    tongue: 0.7,
  },
  // A lopsided grin, open on the raised side.
  flip: {
    upper: [
      24.6, 67.4, 27.5, 69.1, 32.2, 69.9, 43.2, 69.7, 47.5, 71.6, 50.7, 72.4, 54.2, 70.9, 57.6, 68.8, 67.5, 67.2, 74.6,
      65, 76.9, 62.4,
    ],
    lower: [
      24.6, 67.4, 27.5, 69.1, 32.2, 69.9, 43.2, 69.7, 47.5, 71.6, 50.7, 72.6, 54.5, 72.6, 58.2, 71.6, 67.3, 69.6, 74.2,
      66.4, 76.9, 62.4,
    ],
  },
};

const BULBASAUR: Record<MascotExpression, Lips> = {
  // The broad line with its dip in the middle.
  idle: {
    upper: [
      23.2, 84.2, 25.4, 86.5, 29.8, 88.5, 34.6, 89.6, 45.35, 91.15, 50.1, 92.75, 57.55, 90.35, 66, 89.45, 70.6, 88.45,
      74.4, 86.9, 76, 85.7,
    ],
  },
  // Open in the middle, under the dip: eager.
  printing: {
    upper: [
      23.2, 84.2, 25.4, 86.5, 29.8, 88.5, 34.6, 89.3, 45, 90.4, 50.1, 91.9, 57.6, 89.8, 66, 89.1, 70.6, 88.45, 74.4,
      86.9, 76, 85.7,
    ],
    lower: [
      23.2, 84.2, 25.4, 86.5, 29.8, 88.5, 35.4, 91, 44.8, 93.6, 50.1, 94.7, 56.8, 93.4, 65.2, 90.9, 70.6, 88.45, 74.4,
      86.9, 76, 85.7,
    ],
    tongue: 0.6,
  },
  // One corner pulled well up.
  flip: {
    upper: [
      23.6, 85.6, 25.9, 87.6, 30.2, 89.2, 35, 90, 45.4, 91.2, 50.1, 92.6, 57.5, 89.9, 66, 88.4, 70.6, 87, 74.2, 84.8,
      75.6, 82.6,
    ],
  },
  // A big open smile; the chin is its lower lip.
  happy: {
    upper: [
      23.2, 84, 25.4, 85.9, 29.8, 87.3, 34.6, 87.9, 45, 89.5, 50.1, 91.2, 57.6, 88.9, 66, 87.9, 70.6, 87.3, 74.4, 86.2,
      76, 85.4,
    ],
    lower: [
      23.2, 84, 25.4, 87.4, 29.6, 90.2, 34.8, 92.3, 44.4, 94.3, 50.1, 95, 56.4, 94.3, 65.6, 92.3, 70.6, 90.2, 74.2,
      87.6, 76, 85.4,
    ],
    tongue: 1,
  },
};

const EEVEE: Record<MascotExpression, Lips> = {
  // A short, almost level line, turned up at the ends.
  idle: {
    upper: [
      40.75, 74.85, 41.9, 75.95, 44.2, 76.35, 46.6, 76.1, 48.8, 75.9, 50.9, 75.85, 53, 75.95, 55.2, 76.2, 57.6, 76.45,
      59.9, 76.3, 61.1, 75.45,
    ],
  },
  // Open a little in the middle.
  printing: {
    upper: [
      40.75, 74.85, 41.9, 75.95, 44.2, 76.35, 46.6, 76.1, 48.8, 75.9, 50.9, 75.85, 53, 75.95, 55.2, 76.2, 57.6, 76.45,
      59.9, 76.3, 61.1, 75.45,
    ],
    lower: [
      40.75, 74.85, 41.9, 75.95, 44.4, 76.6, 46.4, 77.8, 48.5, 78.8, 50.9, 79.1, 53.3, 78.8, 55.4, 77.8, 57.4, 76.7,
      59.9, 76.3, 61.1, 75.45,
    ],
    tongue: 0.5,
  },
  // One corner pulled up.
  flip: {
    upper: [
      41.2, 76.4, 42.3, 77.1, 44.4, 77.2, 46.8, 76.8, 48.9, 76.3, 50.9, 76, 53, 75.9, 55.3, 75.8, 57.7, 75.5, 60, 74.6,
      61.3, 73.1,
    ],
  },
  // A laugh in the middle of the line; its ends stay as the corners of the mouth.
  happy: {
    upper: [
      40.75, 74.6, 42, 75.8, 44.4, 76.3, 46.6, 76.1, 48.8, 75.8, 50.9, 75.7, 53, 75.8, 55.2, 76.1, 57.4, 76.3, 59.8,
      75.8, 61.1, 74.6,
    ],
    lower: [
      40.75, 74.6, 42, 75.8, 44.6, 76.9, 46.2, 79.6, 48.3, 81.8, 50.9, 82.6, 53.5, 81.8, 55.6, 79.6, 57.2, 76.9, 59.8,
      75.8, 61.1, 74.6,
    ],
    tongue: 1,
  },
};

const SOFT: Omit<MouthPaint, 'ink'> = { inside: '#A8434A', tongue: '#EC8B8E' };
/** The colours of Charmander's traced grin, so its half-open mouth matches its laugh. */
const CHARMANDER_PAINT: Omit<MouthPaint, 'ink'> = { inside: '#AA4D55', tongue: '#DB817D' };

function mouthsOf<E extends MascotExpression>(
  character: MascotCharacter,
  lips: Record<E, Lips>,
  paint: Omit<MouthPaint, 'ink'>
): Record<E, MouthShape> {
  const out = {} as Record<E, MouthShape>;
  for (const expression of Object.keys(lips) as E[]) {
    out[expression] = lipsShape(lips[expression], { ...paint, ink: TRACED[character].ink });
  }
  return out;
}

/** Every mascot's mouth for every expression. */
export const MASCOT_MOUTHS: Record<MascotCharacter, Record<MascotExpression, MouthShape>> = {
  pikachu: mouthsOf('pikachu', PIKACHU, SOFT),
  charmander: { ...mouthsOf('charmander', CHARMANDER, CHARMANDER_PAINT), happy: tracedMouth('charmander') },
  bulbasaur: mouthsOf('bulbasaur', BULBASAUR, SOFT),
  eevee: mouthsOf('eevee', EEVEE, SOFT),
};
