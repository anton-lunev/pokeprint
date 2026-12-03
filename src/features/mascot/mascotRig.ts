import type { MascotCharacter } from './mascotArt';
import { blendPose, renderFace, restPose, type FacePose } from './mascotFace';
import {
  clamp,
  easeOut,
  EYE_SPRING,
  HEAD_SPRING,
  headLean,
  MASCOT_TURN,
  petStroke,
  petTransform,
  springStep,
  type MascotExpression,
  type PetSample,
  type Spring,
} from './mascotMotion';

/** How long one expression takes to become another. */
const MORPH_MS = 220;
/** How long a click keeps the mascot laughing. */
const CHEER_MS = 620;
/** How long the happy smile lingers after you stop petting. */
const PET_LINGER_MS = 680;
/** Minimum gap between floating heart/sparkle pulses while actively petting. */
const PET_PULSE_MS = 340;
/** How long the eyes stay shut in a blink. */
const BLINK_MS = 120;

/** The cursor this far from the mascot (px) turns the head, and the eyes, most of the way. */
const HEAD_REACH = 240;
const EYE_REACH = 150;

/** Blinks every few seconds; returns a function that stops it. */
function startBlinking(setShut: (shut: boolean) => void): () => void {
  let blinkTimer: ReturnType<typeof setTimeout>;
  let endTimer: ReturnType<typeof setTimeout>;
  const schedule = () => {
    const delay = 2600 + Math.random() * 3200;
    blinkTimer = setTimeout(() => {
      setShut(true);
      endTimer = setTimeout(() => {
        setShut(false);
        schedule();
      }, BLINK_MS);
    }, delay);
  };
  schedule();
  return () => {
    clearTimeout(blinkTimer);
    clearTimeout(endTimer);
  };
}

/** A value on a spring, in two directions. */
class Sprung {
  at: [number, number] = [0, 0];
  target: [number, number] = [0, 0];
  private speed: [number, number] = [0, 0];

  constructor(private readonly spring: Spring) {}

  /** Moves on by `seconds`; false once it has come to rest on its target. */
  step(seconds: number): boolean {
    let moving = false;
    for (const axis of [0, 1] as const) {
      const [at, speed] = springStep(this.at[axis], this.speed[axis], this.target[axis], seconds, this.spring);
      if (Math.abs(this.target[axis] - at) < 0.0015 && Math.abs(speed) < 0.01) {
        this.at[axis] = this.target[axis];
        this.speed[axis] = 0;
      } else {
        this.at[axis] = at;
        this.speed[axis] = speed;
        moving = true;
      }
    }
    return moving;
  }

  /** Puts it on a value at once. */
  rest(x: number, y: number): void {
    this.at = [x, y];
    this.target = [x, y];
    this.speed = [0, 0];
  }
}

/**
 * Moves one mascot on the page: turns its head and eyes after the cursor, blinks, and blends its
 * face from one expression to the next. It writes straight to the drawing MascotHead put there
 * (the outlines of the face's paths, the opacity of its fading groups, the lean of the whole head),
 * one frame at a time and only while something is moving, so React renders nothing for any of it.
 *
 * Where it is looking and what its face is doing are kept here, apart from the drawing, so they
 * carry on unbroken when the drawing is replaced (another character) or the mood changes mid-blend.
 * With reduced motion it keeps still: an expression is swapped in at once, and it only blinks.
 */
export class MascotRig {
  private svg: SVGSVGElement | null = null;
  private paths: SVGPathElement[] = [];
  private fades: Element[] = [];
  /** What was last written to the page, so that only what changed is written again. */
  private written: { paths: string[]; fades: string[]; lean: string } = { paths: [], fades: [], lean: '' };

  private character: MascotCharacter | null = null;
  /** The mood it has been given, and whether a click or petting has it smiling happily over that. */
  private mood: MascotExpression = 'idle';
  private cheering = false;
  private cheerTimer: ReturnType<typeof setTimeout> | undefined;

  private petting = false;
  private petLingerTimer: ReturnType<typeof setTimeout> | undefined;
  private petSample: PetSample = { energy: 0, dirX: 0 };
  private petLastPos: [number, number] | null = null;
  private petLastAt = 0;
  private petLastPulseAt = 0;
  /** Smoothed 0..1 enjoyment envelope for the cozy nuzzle wobble. */
  private petJoy = 0;
  private petPhase = 0;
  private petStrokeX = 0;
  private petStrokeTargetX = 0;
  private onPetPulse: ((normX: number) => void) | null = null;

  /** The expression it shows, or is on its way to; the face right now; and the blend, if one is under way. */
  private showing: MascotExpression = 'idle';
  private pose: FacePose | null = null;
  private blend: { from: FacePose; since: number } | null = null;

  private readonly head = new Sprung(HEAD_SPRING);
  private readonly gaze = new Sprung(EYE_SPRING);
  private blink = 0;
  private shut = false;

  private still = false;
  private frame = 0;
  private last = 0;

  /**
   * Takes charge of a drawn head, showing `mood` on it. The same head again with another mood blends
   * to it; another character's head takes up the current gaze and expression at once. Returns the
   * function that lets the drawing go.
   */
  attach(svg: SVGSVGElement, character: MascotCharacter, mood: MascotExpression): () => void {
    const face = svg.querySelector('[data-face]');
    this.svg = svg;
    this.paths = face ? [...face.querySelectorAll('path')] : [];
    this.fades = face ? [...face.querySelectorAll('[data-fade]')] : [];
    this.written = { paths: [], fades: [], lean: '' };
    this.mood = mood;
    const wanted = this.wantedExpression();
    if (character !== this.character || !this.pose) {
      this.character = character;
      this.showing = wanted;
      this.pose = restPose(character, wanted);
      this.blend = null;
    } else {
      this.show(wanted);
    }
    this.draw();
    return () => {
      if (this.svg !== svg) return;
      this.svg = null;
      this.paths = [];
      this.fades = [];
    };
  }

  /**
   * Starts it living: blinking, petting, and following the cursor wherever it is in the window
   * (unless motion is to be reduced). `root` is the element the cursor's direction is measured from.
   * Returns the function that stops it.
   */
  start(root: HTMLElement, reducedMotion: boolean, onPetPulse?: (normX: number) => void): () => void {
    this.still = reducedMotion;
    this.onPetPulse = onPetPulse ?? null;
    const stopBlinking = startBlinking((shut) => {
      this.shut = shut;
      if (this.still) {
        this.blink = shut ? 1 : 0;
        this.draw();
      } else {
        this.wake();
      }
    });

    const onPetMove = (event: PointerEvent) => this.handlePetMove(root, event);
    const onPetLeave = () => this.handlePetLeave();
    root.addEventListener('pointermove', onPetMove, { passive: true });
    root.addEventListener('pointerleave', onPetLeave);

    const stop = () => {
      stopBlinking();
      clearTimeout(this.cheerTimer);
      this.clearPetLingerTimer();
      this.onPetPulse = null;
      root.removeEventListener('pointermove', onPetMove);
      root.removeEventListener('pointerleave', onPetLeave);
      this.petSample = { energy: 0, dirX: 0 };
      this.petLastPos = null;
      this.petJoy = 0;
      this.petStrokeX = 0;
      this.petStrokeTargetX = 0;
      if (this.cheering || this.petting) {
        this.cheering = false;
        this.petting = false;
        this.show(this.mood);
      }
      if (this.frame) cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.last = 0;
    };

    if (reducedMotion) {
      // Facing front, settled in whatever it was turning into.
      this.head.rest(0, 0);
      this.gaze.rest(0, 0);
      this.petJoy = 0;
      this.blink = this.shut ? 1 : 0;
      if (this.character) this.pose = restPose(this.character, this.showing);
      this.blend = null;
      this.draw();
      return stop;
    }

    const onMove = (event: PointerEvent) => this.handlePointerMove(root, event);
    const onLeave = () => this.handlePointerLeave();
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    this.wake();
    return () => {
      stop();
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
    };
  }

  /** A click: it laughs for a moment, then goes back to its mood. */
  cheer(): void {
    clearTimeout(this.cheerTimer);
    this.clearPetLingerTimer();
    this.petting = false;
    this.petSample = { energy: 0, dirX: 0 };
    this.petStrokeTargetX = 0;
    this.cheering = true;
    this.cheerTimer = setTimeout(() => {
      this.cheering = false;
      this.show(this.wantedExpression());
    }, CHEER_MS);
    this.show('happy');
  }

  private clearPetLingerTimer(): void {
    clearTimeout(this.petLingerTimer);
    this.petLingerTimer = undefined;
  }

  private handlePetMove(root: HTMLElement, event: PointerEvent): void {
    const now = performance.now();
    const rect = root.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    if (!this.petLastPos) {
      this.petLastPos = [event.clientX, event.clientY];
      this.petLastAt = now;
      return;
    }

    const dx = event.clientX - this.petLastPos[0];
    const dy = event.clientY - this.petLastPos[1];
    const elapsed = (now - this.petLastAt) / 1000;
    this.petLastPos = [event.clientX, event.clientY];
    this.petLastAt = now;

    if (Math.hypot(dx, dy) < 0.75) return;

    const { sample, triggered } = petStroke(this.petSample, dx, dy, rect.width, elapsed);
    this.petSample = sample;

    const normX = clamp((event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2), -1, 1);

    if (!triggered && !this.petting) return;

    this.petStrokeTargetX = normX;
    clearTimeout(this.petLingerTimer);
    this.petLingerTimer = setTimeout(() => {
      this.petLingerTimer = undefined;
      this.petting = false;
      this.petSample = { energy: 0, dirX: 0 };
      this.petStrokeTargetX = 0;
      this.show(this.wantedExpression());
      this.wake();
    }, PET_LINGER_MS);

    if (!this.petting) {
      this.petting = true;
      this.show(this.wantedExpression());
    }
    if (this.still) return;

    // Lift its head softly into your hand while being petted.
    this.head.target = [normX * 0.45, -0.35];
    this.gaze.target = [normX * 0.45, -0.35];
    if (now - this.petLastPulseAt >= PET_PULSE_MS) {
      this.petLastPulseAt = now;
      this.onPetPulse?.(normX);
    }
    this.wake();
  }

  private handlePetLeave(): void {
    this.petLastPos = null;
    this.petSample = { energy: 0, dirX: 0 };
    this.petStrokeTargetX = 0;
  }

  private handlePointerMove(root: HTMLElement, event: PointerEvent): void {
    if (this.petting) return;
    const rect = root.getBoundingClientRect();
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    // Soft limits, so the look reaches the corners without snapping. The eyes are keener than the
    // head: a cursor close by is mostly looked at, one far off is turned to.
    this.head.target = [Math.tanh(dx / HEAD_REACH), Math.tanh(dy / HEAD_REACH)];
    this.gaze.target = [Math.tanh(dx / EYE_REACH), Math.tanh(dy / EYE_REACH)];
    this.wake();
  }

  private handlePointerLeave(): void {
    this.clearPetLingerTimer();
    this.petSample = { energy: 0, dirX: 0 };
    this.petLastPos = null;
    this.petStrokeTargetX = 0;
    if (this.petting) {
      this.petting = false;
      this.show(this.wantedExpression());
    }
    this.head.target = [0, 0];
    this.gaze.target = [0, 0];
    this.wake();
  }

  private wantedExpression(): MascotExpression {
    return this.cheering || this.petting ? 'happy' : this.mood;
  }

  /** Turns the face towards an expression, from wherever it is now. */
  private show(expression: MascotExpression): void {
    if (expression === this.showing || !this.character || !this.pose) return;
    this.showing = expression;
    if (this.still) {
      this.pose = restPose(this.character, expression);
      this.blend = null;
      this.draw();
      return;
    }
    this.blend = { from: this.pose, since: performance.now() };
    this.wake();
  }

  private wake(): void {
    if (!this.frame && !this.still) this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.frame = 0;
    // The first frame after a rest has no frame before it to measure from.
    const seconds = this.last ? Math.min((now - this.last) / 1000, 0.05) : 1 / 60;
    this.last = now;

    let moving = this.head.step(seconds);
    moving = this.gaze.step(seconds) || moving;

    const lid = this.shut ? 1 : 0;
    if (this.blink !== lid) {
      // Shut fast, open a little slower.
      this.blink += (lid - this.blink) * (1 - Math.exp(-seconds * (this.shut ? 60 : 28)));
      if (Math.abs(lid - this.blink) < 0.02) this.blink = lid;
      else moving = true;
    }

    if (this.blend && this.character) {
      const t = (now - this.blend.since) / MORPH_MS;
      if (t >= 1) {
        this.pose = restPose(this.character, this.showing);
        this.blend = null;
      } else {
        this.pose = blendPose(this.character, this.blend.from, this.showing, easeOut(t));
        moving = true;
      }
    }

    const targetJoy = this.petting ? 1 : 0;
    if (this.petJoy !== targetJoy || this.petJoy > 0) {
      this.petJoy += (targetJoy - this.petJoy) * (1 - Math.exp(-seconds * (this.petting ? 10 : 7)));
      this.petStrokeX += (this.petStrokeTargetX - this.petStrokeX) * (1 - Math.exp(-seconds * 12));
      if (!this.petting && this.petJoy < 0.004) {
        this.petJoy = 0;
        this.petPhase = 0;
        this.petStrokeX = 0;
      } else {
        this.petPhase += seconds * 6.5;
        moving = true;
      }
    }

    this.draw();
    if (moving) this.frame = requestAnimationFrame(this.tick);
    else this.last = 0;
  };

  /** Writes the face as it is now to the page. */
  private draw(): void {
    const { svg, character, pose, written } = this;
    if (!svg || !character || !pose) return;
    const frame = renderFace(character, pose, { head: this.head.at, gaze: this.gaze.at, blink: this.blink });
    for (let i = 0; i < this.paths.length; i++) {
      const d = frame.paths[i];
      if (d !== undefined && d !== written.paths[i]) this.paths[i].setAttribute('d', (written.paths[i] = d));
    }
    for (let i = 0; i < this.fades.length; i++) {
      const opacity = (frame.fades[i] ?? 1).toFixed(3);
      if (opacity !== written.fades[i]) this.fades[i].setAttribute('opacity', (written.fades[i] = opacity));
    }
    const baseLean = headLean(MASCOT_TURN[character], this.head.at[0], this.head.at[1]);
    const pet = this.still ? '' : petTransform(this.petJoy, this.petPhase, this.petStrokeX);
    const lean = pet ? `${baseLean} ${pet}` : baseLean;
    if (lean !== written.lean) svg.style.transform = written.lean = lean;
  }
}
