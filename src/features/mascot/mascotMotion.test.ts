import { describe, expect, it } from 'vitest';
import { MASCOT_ORDER } from './mascotArt';
import { blendPose, faceModel, pupilOffset, renderFace, restPose } from './mascotFace';
import {
  alignClosed,
  blendMouth,
  blendPoints,
  buildMouthRig,
  canMorph,
  EXPRESSIONS,
  EYE_SPRING,
  eyeOffset,
  HEAD_SPRING,
  headAngles,
  headLean,
  MASCOT_TURN,
  MORPH_POINTS,
  mouthRest,
  mouthTransition,
  PET_THRESHOLD,
  petStroke,
  petTransform,
  resampleClosed,
  resampleOpen,
  springStep,
  turner,
  type MouthShape,
  type Points,
} from './mascotMotion';
import { MASCOT_MOUTHS } from './mascotMouths';

const DEGREES = 180 / Math.PI;

/** The nine ways to look: straight ahead and the eight directions round it. */
const LOOKS = [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => [x, y] as const));

function boxOf(points: Points) {
  const xs = points.filter((_, i) => i % 2 === 0);
  const ys = points.filter((_, i) => i % 2 === 1);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

/** How far a point is outside a closed outline: 0 when it is inside. */
function outside(outline: Points, x: number, y: number): number {
  const count = outline.length / 2;
  let inside = false;
  let nearest = Infinity;
  for (let i = 0; i < count; i++) {
    const ax = outline[i * 2];
    const ay = outline[i * 2 + 1];
    const bx = outline[((i + 1) % count) * 2];
    const by = outline[((i + 1) % count) * 2 + 1];
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
    const length = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = length > 0 ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(x - (ax + (bx - ax) * t), y - (ay + (by - ay) * t)));
  }
  return inside ? 0 : nearest;
}

describe('head turn', () => {
  it('gives every mascot its own range, wider than the old shared 24° by 17°', () => {
    for (const character of MASCOT_ORDER) {
      const turn = MASCOT_TURN[character];
      expect(headAngles(turn, 1, 0).yaw * DEGREES).toBeGreaterThan(24);
      expect(headAngles(turn, 0, -1).pitch * DEGREES).toBeLessThan(-17);
    }
    const ranges = new Set(MASCOT_ORDER.map((character) => JSON.stringify(MASCOT_TURN[character])));
    expect(ranges.size).toBeGreaterThan(1);
  });

  it('lets Bulbasaur tip back much further than it nods, and further than the others', () => {
    const { pitchUp, pitchDown, lean } = MASCOT_TURN.bulbasaur;
    expect(pitchUp).toBeGreaterThanOrEqual(28);
    expect(pitchUp).toBeGreaterThan(pitchDown * 2);
    for (const other of ['pikachu', 'charmander', 'eevee'] as const) {
      expect(pitchUp).toBeGreaterThan(MASCOT_TURN[other].pitchUp);
      expect(lean.up).toBeGreaterThan(MASCOT_TURN[other].lean.up);
    }
    expect(headAngles(MASCOT_TURN.bulbasaur, 0, -1).pitch * DEGREES).toBeCloseTo(-pitchUp);
    expect(headAngles(MASCOT_TURN.bulbasaur, 0, 1).pitch * DEGREES).toBeCloseTo(pitchDown);
  });

  it("carries Bulbasaur's eyes well up the face when it looks up", () => {
    const [eye] = faceModel('bulbasaur').eyes;
    const up = turner(MASCOT_TURN.bulbasaur, 0, -1)!([...eye.centre]);
    // 17° of pitch, the old limit, moved them about 7 units.
    expect(eye.centre[1] - up[1]).toBeGreaterThan(10);
    // Looking up-left and up-right mirror each other.
    const left = turner(MASCOT_TURN.bulbasaur, -1, -1)!([49.6, 75]);
    const right = turner(MASCOT_TURN.bulbasaur, 1, -1)!([49.6, 75]);
    expect(left[1]).toBeCloseTo(right[1]);
    expect(49.6 - left[0]).toBeCloseTo(right[0] - 49.6);
  });

  it('stays still facing front, and never turns past its range', () => {
    for (const character of MASCOT_ORDER) {
      const turn = MASCOT_TURN[character];
      expect(turner(turn, 0, 0)).toBeNull();
      expect(headAngles(turn, 5, -5)).toEqual(headAngles(turn, 1, -1));
      expect(headLean(turn, 0, 0)).toBe('translate(0.00%, 0.00%) rotate(0.00deg)');
      expect(headLean(turn, 3, -3)).toBe(headLean(turn, 1, -1));
    }
  });

  it('keeps every point of the face on the ball, whichever of the nine ways it looks', () => {
    for (const character of MASCOT_ORDER) {
      const turn = MASCOT_TURN[character];
      const [cx, cy, rx, ry] = turn.ball;
      // Points all over the ball's face.
      const points: Points = [];
      for (let u = -0.9; u <= 0.9; u += 0.3) {
        for (let v = -0.9; v <= 0.9; v += 0.3) if (u * u + v * v <= 0.9) points.push(cx + u * rx, cy + v * ry);
      }
      for (const [x, y] of LOOKS) {
        const turned = turner(turn, x, y)?.(points) ?? points;
        for (let i = 0; i < turned.length; i += 2) {
          // The edge of the face keeps a little of a nod, so it may ride just past the ball's rim.
          expect(Math.hypot((turned[i] - cx) / rx, (turned[i + 1] - cy) / ry)).toBeLessThan(1.15);
        }
      }
    }
  });

  it('leans Bulbasaur further up than down', () => {
    const lift = (y: number) => Number(/, (-?[\d.]+)%/.exec(headLean(MASCOT_TURN.bulbasaur, 0, y))![1]);
    expect(lift(-1)).toBeLessThan(-4);
    expect(Math.abs(lift(-1))).toBeGreaterThan(Math.abs(lift(1)) * 2);
  });
});

describe('eyes', () => {
  const travel = { inward: 1, outward: 3, up: 0.5, down: 2 };

  it('slides a pupil within its own limits, each way', () => {
    expect(eyeOffset(travel, -1, 0, 0)).toEqual([0, 0]);
    // The left eye: left is away from the nose, right is towards it.
    expect(eyeOffset(travel, -1, -1, 0)).toEqual([-3, 0]);
    expect(eyeOffset(travel, -1, 1, 0)).toEqual([1, 0]);
    // The right eye is its mirror image.
    expect(eyeOffset(travel, 1, 1, 0)).toEqual([3, 0]);
    expect(eyeOffset(travel, 1, -1, 0)).toEqual([-1, 0]);
    expect(eyeOffset(travel, 1, 0, -1)).toEqual([0, -0.5]);
    expect(eyeOffset(travel, 1, 0, 1)).toEqual([0, 2]);
  });

  it('never goes past a limit, however far away the cursor is', () => {
    for (const side of [-1, 1] as const) {
      for (let angle = 0; angle < Math.PI * 2; angle += 0.2) {
        for (const reach of [0.3, 1, 4, 50]) {
          const [x, y] = eyeOffset(travel, side, Math.cos(angle) * reach, Math.sin(angle) * reach);
          const outward = x * side;
          expect(outward).toBeLessThanOrEqual(travel.outward + 1e-9);
          expect(-outward).toBeLessThanOrEqual(travel.inward + 1e-9);
          expect(-y).toBeLessThanOrEqual(travel.up + 1e-9);
          expect(y).toBeLessThanOrEqual(travel.down + 1e-9);
        }
      }
    }
    // A diagonal look reaches no further than a level one.
    const [x, y] = eyeOffset(travel, 1, 1, 1);
    expect(Math.hypot(x / travel.outward, y / travel.down)).toBeCloseTo(1);
  });

  it('keeps every pupil and catchlight inside its eye, wherever the mascot looks', () => {
    for (const character of MASCOT_ORDER) {
      for (const eye of faceModel(character).eyes) {
        const looks = [...LOOKS, [0.7, -0.7], [-0.7, 0.7], [3, -3], [-9, 2]] as const;
        for (const [gx, gy] of looks) {
          const [dx, dy] = pupilOffset(eye, gx, gy);
          const { contour, follow } = eye.keep;
          for (let i = 0; i < contour.length; i += 2) {
            const away = outside(eye.socket, contour[i] + dx * follow, contour[i + 1] + dy * follow);
            expect(away).toBeLessThan(0.05);
          }
        }
      }
    }
  });

  it("moves what is inside an eye without moving the eye's own outline", () => {
    for (const character of MASCOT_ORDER) {
      const model = faceModel(character);
      const pose = restPose(character, 'idle');
      const ahead = renderFace(character, pose);
      // The head held still, only the eyes looking aside.
      const aside = renderFace(character, pose, { head: [0, 0], gaze: [1, 0.4], blink: 0 });
      const changed = ahead.paths.filter((d, i) => d !== aside.paths[i]).length;
      expect(changed).toBeGreaterThan(0);
      for (const eye of model.eyes) expect(pupilOffset(eye, 1, 0.4)).not.toEqual([0, 0]);
    }
    // Bulbasaur's sockets stay exactly where they are: only its irises slide.
    const pose = restPose('bulbasaur', 'idle');
    const ahead = renderFace('bulbasaur', pose);
    const aside = renderFace('bulbasaur', pose, { head: [0, 0], gaze: [-1, 0], blink: 0 });
    const moved = ahead.paths.map((d, i) => d !== aside.paths[i]);
    expect(moved.filter(Boolean).length).toBeGreaterThanOrEqual(6);
    expect(moved.filter(Boolean).length).toBeLessThan(moved.length / 2);
  });

  it('gives Bulbasaur, whose eyes have the most white, the furthest to look', () => {
    const reach = (character: (typeof MASCOT_ORDER)[number]) => faceModel(character).eyes[0].travel.outward;
    expect(reach('bulbasaur')).toBeGreaterThanOrEqual(3);
    for (const other of ['pikachu', 'charmander', 'eevee'] as const) {
      expect(reach('bulbasaur')).toBeGreaterThan(reach(other));
    }
  });

  it('shuts an eye flat in a blink and shows the arc instead in a smile', () => {
    const flat = (d: string) => {
      const ys = [...d.matchAll(/-?[\d.]+ (-?[\d.]+)/g)].map((match) => Number(match[1]));
      return Math.max(...ys) - Math.min(...ys);
    };
    const idle = restPose('eevee', 'idle');
    const open = renderFace('eevee', idle);
    const blinking = renderFace('eevee', idle, { head: [0, 0], gaze: [0, 0], blink: 1 });
    // The first path of the face that a blink changes is an eye's outline.
    const eye = open.paths.findIndex((d, i) => d !== blinking.paths[i]);
    expect(flat(blinking.paths[eye])).toBeLessThan(flat(open.paths[eye]) * 0.15);

    // Fading groups: the mouth, then for each eye the eye itself and its arc.
    expect(open.fades).toEqual([1, 1, 0, 1, 0]);
    expect(renderFace('eevee', restPose('eevee', 'happy')).fades).toEqual([1, 0, 1, 0, 1]);
    // A wink shuts the right eye only.
    expect(renderFace('eevee', restPose('eevee', 'flip')).fades).toEqual([1, 1, 0, 0, 1]);
  });
});

describe('springs', () => {
  const run = (spring: typeof HEAD_SPRING, seconds: number) => {
    let value = 0;
    let speed = 0;
    for (let t = 0; t < seconds; t += 1 / 60) [value, speed] = springStep(value, speed, 1, 1 / 60, spring);
    return value;
  };

  it('settle on their target', () => {
    expect(run(HEAD_SPRING, 2)).toBeCloseTo(1, 3);
    expect(run(EYE_SPRING, 2)).toBeCloseTo(1, 3);
  });

  it('let the eyes get there before the head', () => {
    for (const seconds of [0.05, 0.1, 0.15]) {
      expect(run(EYE_SPRING, seconds)).toBeGreaterThan(run(HEAD_SPRING, seconds) + 0.05);
    }
    // The eyes overshoot only faintly; the head not at all.
    let peak = 0;
    for (let seconds = 0; seconds < 1; seconds += 1 / 60) peak = Math.max(peak, run(EYE_SPRING, seconds));
    expect(peak).toBeLessThan(1.06);
    expect(run(HEAD_SPRING, 0.4)).toBeLessThanOrEqual(1.001);
  });

  it('stay steady through a long frame', () => {
    const [value, speed] = springStep(0, 0, 1, 0.25, EYE_SPRING);
    expect(value).toBeGreaterThan(0.8);
    expect(value).toBeLessThan(1.1);
    expect(Number.isFinite(speed)).toBe(true);
  });
});

describe('blending outlines', () => {
  const square: Points = [0, 0, 10, 0, 10, 10, 0, 10];

  it('spreads points evenly along a line, keeping its ends', () => {
    const line = resampleOpen([0, 0, 10, 0, 10, 10], 5);
    expect(line).toEqual([0, 0, 5, 0, 10, 0, 10, 5, 10, 10]);
  });

  it('spreads points evenly round a closed outline', () => {
    const round = resampleClosed(square, 8);
    expect(round).toEqual([0, 0, 5, 0, 10, 0, 10, 5, 10, 10, 5, 10, 0, 10, 0, 5]);
    expect(resampleClosed(square, MORPH_POINTS)).toHaveLength(MORPH_POINTS * 2);
  });

  it('lines two outlines up before blending, whatever point or direction each starts from', () => {
    // The same square, started from another corner and drawn the other way round.
    const turned: Points = [10, 10, 10, 0, 0, 0, 0, 10];
    expect(alignClosed(square, turned)).toEqual(square);
    // Blended as they are they would fold through each other; lined up, nothing moves.
    expect(blendPoints(square, alignClosed(square, turned), 0.5)).toEqual(square);
    expect(blendPoints(square, turned, 0.5)).not.toEqual(square);
  });

  it('blends point by point', () => {
    const wide: Points = [0, 0, 20, 0, 20, 10, 0, 10];
    expect(blendPoints(square, wide, 0)).toEqual(square);
    expect(blendPoints(square, wide, 1)).toEqual(wide);
    expect(blendPoints(square, wide, 0.5)).toEqual([0, 0, 15, 0, 15, 10, 0, 10]);
  });
});

describe('mouths', () => {
  it('gives every mascot a different mouth for every expression', () => {
    for (const character of MASCOT_ORDER) {
      const drawn = EXPRESSIONS.map((expression) =>
        renderFace(character, restPose(character, expression)).paths.join()
      );
      expect(new Set(drawn).size).toBe(EXPRESSIONS.length);
      const { poses } = faceModel(character).mouth;
      const mouths = EXPRESSIONS.map((expression) => JSON.stringify(poses[expression]));
      expect(new Set(mouths).size).toBe(EXPRESSIONS.length);
    }
  });

  it('blends between mouths made of the same pieces', () => {
    for (const character of MASCOT_ORDER) {
      const { mouth } = faceModel(character);
      for (const to of ['printing', 'flip'] as const) {
        expect(mouthTransition(mouth, 'idle', to)).toBe('morph');
        expect(canMorph(MASCOT_MOUTHS[character].idle, MASCOT_MOUTHS[character][to])).toBe(true);
      }
      expect(mouthTransition(mouth, 'flip', 'flip')).toBe('none');
    }
    // Three of them open into their laugh the same way.
    for (const character of ['pikachu', 'bulbasaur', 'eevee'] as const) {
      expect(mouthTransition(faceModel(character).mouth, 'idle', 'happy')).toBe('morph');
    }
  });

  it('moves every point steadily from one mouth to the other', () => {
    const { mouth } = faceModel('pikachu');
    const from = mouthRest(mouth, 'idle');
    const target = mouthRest(mouth, 'happy');
    expect(blendMouth(mouth, from, 'happy', 0)).toEqual(from);
    expect(blendMouth(mouth, from, 'happy', 1)).toEqual(target);

    const half = blendMouth(mouth, from, 'happy', 0.5);
    // One family the whole way: nothing fades, the outline itself changes.
    expect(half.opacity).toEqual([1]);
    expect(half.grow).toEqual([1]);
    half.contours[0].forEach((contour, at) => {
      contour.forEach((value, i) => {
        expect(value).toBeCloseTo((from.contours[0][at][i] + target.contours[0][at][i]) / 2);
      });
    });
    // The mouth is half as far open as the laugh: the lips' outline, the first, is half as tall.
    const tall = (pose: typeof half) => boxOf(pose.contours[0][0]).y1 - boxOf(pose.contours[0][0]).y0;
    expect(tall(half)).toBeGreaterThan(tall(from) + 2);
    expect(tall(half)).toBeLessThan(tall(target) - 2);
  });

  it('carries on from wherever it is when the mood changes part-way', () => {
    const { mouth } = faceModel('bulbasaur');
    const partWay = blendMouth(mouth, mouthRest(mouth, 'idle'), 'happy', 0.4);
    expect(blendMouth(mouth, partWay, 'flip', 0)).toEqual(partWay);
    expect(blendMouth(mouth, partWay, 'flip', 1)).toEqual(mouthRest(mouth, 'flip'));
  });

  it("swaps Charmander's lips for its traced grin by fading, since the pieces differ", () => {
    const { mouth } = faceModel('charmander');
    expect(canMorph(MASCOT_MOUTHS.charmander.idle, MASCOT_MOUTHS.charmander.happy)).toBe(false);
    expect(mouth.families).toHaveLength(2);
    expect(mouthTransition(mouth, 'idle', 'happy')).toBe('crossfade');
    expect(mouthTransition(mouth, 'happy', 'flip')).toBe('crossfade');

    const from = mouthRest(mouth, 'idle');
    expect(from.opacity).toEqual([1, 0]);
    const half = blendMouth(mouth, from, 'happy', 0.5);
    expect(half.opacity).toEqual([0.5, 0.5]);
    // The lips shrink away as the grin grows in.
    expect(half.grow).toEqual([0.5, 0.5]);
    // Neither set of outlines is bent towards the other.
    expect(half.contours[0]).toEqual(from.contours[0]);
    expect(half.contours[1]).toEqual(mouthRest(mouth, 'happy').contours[1]);
    expect(blendMouth(mouth, from, 'happy', 1)).toEqual(mouthRest(mouth, 'happy'));

    // Back again, the lips come in already in their new shape.
    const back = blendMouth(mouth, mouthRest(mouth, 'happy'), 'flip', 0.5);
    expect(back.contours[0]).toEqual(mouthRest(mouth, 'flip').contours[0]);
  });

  it('redraws outlines with different point counts so they can be blended', () => {
    const line = (y: number, points: number): MouthShape => ({
      anchor: [5, y],
      layers: [{ fill: 'red', contours: [resampleClosed([0, y, 10, y, 10, y + 4, 0, y + 4], points)] }],
    });
    const other: MouthShape = {
      anchor: [5, 0],
      layers: [
        { fill: 'red', contours: [[0, 0, 4, 0, 4, 4]] },
        { fill: 'pink', contours: [] },
      ],
    };
    const rig = buildMouthRig({
      idle: line(0, 6),
      printing: line(2, 9),
      flip: line(4, 14),
      happy: other,
    });
    expect(rig.families).toHaveLength(2);
    for (const expression of ['idle', 'printing', 'flip'] as const) {
      expect(rig.poses[expression].family).toBe(0);
      expect(rig.poses[expression].contours[0]).toHaveLength(MORPH_POINTS * 2);
    }
    expect(rig.poses.happy).toEqual({ family: 1, contours: [[0, 0, 4, 0, 4, 4]] });
    // Matched up point for point: half-way between two heights is the height between.
    const half = blendMouth(rig, mouthRest(rig, 'idle'), 'flip', 0.5);
    const box = boxOf(half.contours[0][0]);
    expect(box.y0).toBeCloseTo(2);
    expect(box.y1).toBeCloseTo(6);
    expect(box.x1 - box.x0).toBeCloseTo(10);
  });

  it('opens widest for the laugh', () => {
    for (const character of ['pikachu', 'bulbasaur', 'eevee'] as const) {
      const { mouth } = faceModel(character);
      const tall = (expression: (typeof EXPRESSIONS)[number]) => {
        const box = boxOf(mouthRest(mouth, expression).contours[0][0]);
        return box.y1 - box.y0;
      };
      expect(tall('happy')).toBeGreaterThan(tall('printing'));
      expect(tall('printing')).toBeGreaterThan(tall('idle'));
    }
  });
});

describe('whole face', () => {
  it('has the same pieces for every expression and look, so nothing is ever redrawn from scratch', () => {
    for (const character of MASCOT_ORDER) {
      const model = faceModel(character);
      for (const expression of EXPRESSIONS) {
        for (const [x, y] of LOOKS) {
          const frame = renderFace(character, restPose(character, expression), {
            head: [x, y],
            gaze: [x, y],
            blink: 0,
          });
          expect(frame.paths).toHaveLength(model.draws.length);
          expect(frame.fades).toHaveLength(model.fades.length);
          expect(frame.paths.join()).not.toMatch(/NaN|Infinity/);
          for (const fade of frame.fades) {
            expect(fade).toBeGreaterThanOrEqual(0);
            expect(fade).toBeLessThanOrEqual(1);
          }
        }
      }
    }
  });

  it('blends a whole face, eyes and mouth together', () => {
    const from = restPose('pikachu', 'idle');
    expect(blendPose('pikachu', from, 'happy', 0)).toEqual(from);
    expect(blendPose('pikachu', from, 'happy', 1)).toEqual(restPose('pikachu', 'happy'));
    const half = blendPose('pikachu', from, 'flip', 0.5);
    // Half-way into a wink: the left eye is open, the right half shut.
    expect(half.open).toEqual([1, 0.5]);
  });
});

describe('petting', () => {
  it('triggers after a couple of back-and-forth rubs, not on a single jump or slow drift', () => {
    let sample = { energy: 0, dirX: 0 as -1 | 0 | 1 };
    // A single sudden teleport across the mascot is capped below threshold.
    const jump = petStroke(sample, 120, 0, 60, 0.016);
    expect(jump.triggered).toBe(false);
    expect(jump.sample.energy).toBeLessThan(PET_THRESHOLD);

    // Gentle back-and-forth head rubs build energy quickly and trigger petting.
    let triggered = false;
    for (const dx of [16, -18, 18, -18]) {
      const next = petStroke(sample, dx, 2, 60, 0.04);
      sample = next.sample;
      triggered = triggered || next.triggered;
    }
    expect(triggered).toBe(true);

    // Pausing for a couple seconds decays energy back below threshold.
    const cooled = petStroke(sample, 0, 0, 60, 2);
    expect(cooled.triggered).toBe(false);
  });

  it('produces no transform at zero joy and a gentle squash/tilt while enjoying a pet', () => {
    expect(petTransform(0, 0, 0)).toBe('');
    const active = petTransform(1, Math.PI / 2, 0.5);
    expect(active).toContain('translateY(');
    expect(active).toContain('rotate(');
    expect(active).toContain('scale(');
  });
});
