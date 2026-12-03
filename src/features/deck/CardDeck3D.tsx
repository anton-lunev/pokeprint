import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, FlipHorizontal2, Sparkles } from 'lucide-react';
import type { CardAsset, PrintSettings } from '@/shared/types';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useStore } from '@/shared/store';
import { cn } from '@/shared/utils';
import { computeImageFitRect } from '@/features/sheets/printLayout';
import { usePrefersReducedMotion } from '@/shared/useMediaQuery';
import { FALLBACK_BORDER } from '@/features/printing/imageProcessing';
import { FACETS, FILMS, FINISH_LABEL, isFilm, type Finish } from './finish';
import { finishStore } from './finish.store';
import './card-deck-3d.css';

interface CardDeck3DProps {
  cards: CardAsset[];
  activeIndex: number;
  backAsset: CardAsset | null;
  settings: PrintSettings;
  onIndexChange: (index: number) => void;
  /** Focus the deck on mount so keyboard browsing works immediately. */
  autoFocus?: boolean;
}

type Direction = 'next' | 'prev';

/** A card with no element of its own left in the stack, shown for as long as it takes to leave. */
interface Ghost {
  id: number;
  card: CardAsset;
  flipped: boolean;
  /** Where it starts: its place in the deck, or wherever it was caught mid-move. */
  from: string;
  dim: number;
  /** The tilt the pointer had given it (the TILT_VARS), so it levels out on its way instead of snapping flat. */
  tilt: Record<string, string> | null;
  /** Dealt off to the left this far, or (a number of places back) sinking out of sight at the back. */
  leave: { dealPx: number } | { toDepth: number };
}

/* Real Pokémon card proportions (mm). */
const CARD_W_MM = 63;
const CARD_H_MM = 88;

/** Number of cards visible behind the active one. */
const MAX_DEPTH = 3;
/**
 * One more card is kept mounted, unseen, at the back of the stack: the one that shows next. Cards
 * join and leave the visible stack by fading at the back, never by popping in or out.
 */
const HIDDEN_DEPTH = MAX_DEPTH + 1;
const TILT_MAX_DEG = 14;
/** One move of the deck: the top card dealt off (or put back), and the stack shifting a place. */
const TURN_MS = 500;
const FLIP_MS = 720;
const WHEEL_COOLDOWN_MS = 300;
const WHEEL_THRESHOLD = 24;
const SWIPE_THRESHOLD = 44;

const EASE_SMOOTH = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_IN_OUT = 'cubic-bezier(0.45, 0, 0.25, 1)';
/**
 * The deck's own easing, and the whole deck moves on it in step. It settles like the app's curve
 * (EASE_SMOOTH) but sets off at an even pace: a card is a big thing to see jump.
 */
const EASE_TURN = 'cubic-bezier(0.3, 0.3, 0.15, 1)';

const TILT_VARS = ['--rx', '--ry', '--mx', '--my', '--angle', '--hyp', '--shine-opacity'] as const;

const PERSPECTIVE_PX = 1200;

interface Pose {
  x: number;
  y: number;
  z: number;
  /** In-plane turn, degrees. */
  rz: number;
  /** Swing about the vertical axis, degrees. */
  ry: number;
  scale: number;
}

/**
 * Resting place of a card `depth` positions behind the front of the deck.
 * Background cards sit far enough back in Z (<= -115px) that the active card
 * can never intersect them when tilted (±14°) or flipped 180° in 3D space.
 */
function restPose(depth: number): Pose {
  const d = Math.max(0, depth);
  if (d === 0) return { x: 0, y: 0, z: 0, rz: 0, ry: 0, scale: 1 };
  const z = -(115 + (d - 1) * 24);
  const pFactor = (PERSPECTIVE_PX - z) / PERSPECTIVE_PX;
  return { x: d * 15 * pFactor, y: -d * 11 * pFactor, z, rz: d * 2.4, ry: 0, scale: (1 - d * 0.035) * pFactor };
}

function poseTransform({ x, y, z, rz, ry, scale }: Pose): string {
  return `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, ${z.toFixed(1)}px) rotateZ(${rz.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
}

/** Resting transform for a card `depth` positions behind the front of the deck. */
function pose(depth: number): string {
  return poseTransform(restPose(depth));
}

/** How far a dealt card travels, as a share of its width, and how far past whatever clips the deck. */
const DEAL = 0.72;
const DEAL_PAST_EDGE = 0.3;

/**
 * Where a card dealt off the top of the deck ends up: out to the left, lifted a little and turned
 * as a card is when a hand takes it. It has faded out before it gets there.
 */
function dealtPose(dealPx: number): Pose {
  return { x: -dealPx, y: -10, z: 64, rz: -7, ry: 0, scale: 1 };
}

/**
 * The top card dealt off to the left: one straight, unbroken move, solid for the first stretch and
 * gone before it reaches the edge of the deck's area. The offsets are along the way travelled.
 */
function dealFrames(from: string, dealPx: number): Keyframe[] {
  return [
    { offset: 0, transform: from, opacity: 1 },
    { offset: 0.46, opacity: 1 },
    { offset: 0.93, opacity: 0 },
    { offset: 1, transform: poseTransform(dealtPose(dealPx)), opacity: 0 },
  ];
}

/** The same move the other way: a card comes in from the left and is set down on top of the deck. */
function returnFrames(dealPx: number): Keyframe[] {
  return [
    { offset: 0, transform: poseTransform(dealtPose(dealPx)), opacity: 0 },
    { offset: 0.07, opacity: 0 },
    { offset: 0.54, opacity: 1 },
    { offset: 1, transform: pose(0), opacity: 1 },
  ];
}

/** Index modulo `n`, always in `0 .. n-1` (JS `%` keeps the sign of the dividend). */
function wrapIndex(index: number, n: number): number {
  return ((index % n) + n) % n;
}

function depthOf(index: number, active: number, n: number): number {
  return wrapIndex(index - active, n);
}

/** When the user didn't pick a direction, take the shorter way around the ring. A tie stays `next`. */
function shorterTurn(active: number, previous: number, n: number): Direction {
  return depthOf(active, previous, n) <= n / 2 ? 'next' : 'prev';
}

/** WAAPI animations only — ignores CSS transitions/animations on the element (e.g. --dim). */
function scriptAnimations(el: Element): Animation[] {
  return el.getAnimations().filter((a) => !('transitionProperty' in a) && !('animationName' in a));
}

function animatedTransform(style: CSSStyleDeclaration): string | null {
  return style.transform && style.transform !== 'none' ? style.transform : null;
}

/** Transform to continue from if a script animation is in flight; otherwise the resting pose. */
function animatedPose(el: Element, resting: string): string {
  if (!scriptAnimations(el).length) return resting;
  return animatedTransform(getComputedStyle(el)) ?? resting;
}

/** A card in the stack shows fully down to MAX_DEPTH; the one behind that waits unseen. */
const shownAt = (depth: number) => (depth > MAX_DEPTH ? 0 : 1);
/** How much a card is darkened for sitting `depth` places back. */
const dimAt = (depth: number) => (depth === 0 ? 0 : 0.1 + depth * 0.13);

const TURN_TIMING = { duration: TURN_MS, easing: EASE_TURN };

/**
 * Moves one card of the deck to its new place. Everything runs for the same time on the same
 * easing, so the deck moves as one thing: the stack shifts a place while the top card is dealt
 * off (its ghost does that, see DeckGhost) or put back.
 */
function animateSlot(el: HTMLDivElement, depth: number, previousDepth: number, direction: Direction, dealPx: number) {
  // A card that was not mounted before starts where the unseen card at the back waits.
  const from = Math.min(previousDepth, HIDDEN_DEPTH);

  const running = scriptAnimations(el);
  if (running.length) {
    // Caught mid-move (browsing quickly): carry on from where it is, straight to its new place.
    const style = getComputedStyle(el);
    const transform = animatedTransform(style) ?? pose(from);
    const opacity = Number.parseFloat(style.opacity);
    running.forEach((a) => a.cancel());
    el.animate(
      [
        { transform, opacity: Number.isFinite(opacity) ? opacity : shownAt(from) },
        { transform: pose(depth), opacity: shownAt(depth) },
      ],
      TURN_TIMING
    );
    return;
  }

  if (depth === 0 && direction === 'prev') {
    el.animate(returnFrames(dealPx), TURN_TIMING);
    return;
  }
  // The card just dealt off the top is next seen (if at all) arriving at the back of the stack.
  const start = from === 0 && direction === 'next' ? Math.min(depth + 1, HIDDEN_DEPTH) : from;
  const startOpacity = from === 0 && direction === 'next' ? 0 : shownAt(from);
  if (start === depth && startOpacity === shownAt(depth)) return;
  el.animate(
    [
      { transform: pose(start), opacity: startOpacity },
      { transform: pose(depth), opacity: shownAt(depth) },
    ],
    TURN_TIMING
  );
}

/** How far a dealt card goes: its full way where there is room, less where the deck's area is cut close. */
function dealDistance(stage: HTMLElement): number {
  const width = stage.offsetWidth;
  for (let el = stage.parentElement; el; el = el.parentElement) {
    if (getComputedStyle(el).overflowX === 'visible') continue;
    const room = stage.getBoundingClientRect().left - el.getBoundingClientRect().left;
    return Math.min(width * DEAL, Math.max(width * 0.4, room + width * DEAL_PAST_EDGE));
  }
  return width * DEAL;
}

/** Ref callback body: keeps `map` pointing at the mounted element for `index`. */
function trackElement(map: Map<number, HTMLDivElement>, index: number, el: HTMLDivElement | null) {
  if (!el) {
    map.delete(index);
    return;
  }
  map.set(index, el);
  return () => {
    // Only drop this node. A newer card may already have claimed the index.
    if (map.get(index) === el) map.delete(index);
  };
}

function releaseDetached(map: Map<number, HTMLDivElement>) {
  map.forEach((el, index) => {
    if (!el.isConnected) map.delete(index);
  });
}

/** Pictures decoded ahead of the cards that show them (the few most recent). */
const warmImages = new Map<string, HTMLImageElement>();
const WARM_IMAGES = 12;

/**
 * Decodes a card's picture before it is needed. A card that joins the stack is mounted in the
 * middle of a slide; decoding a full-size scan right then holds up a frame or two of it.
 */
function warmImage(url: string) {
  if (warmImages.has(url)) return;
  const img = new Image();
  img.src = url;
  warmImages.set(url, img);
  if (warmImages.size > WARM_IMAGES) warmImages.delete(warmImages.keys().next().value!);
  // A picture that fails to decode here simply decodes (or fails) when its card is shown.
  void img.decode().catch(() => {});
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function slotLabel(card: CardAsset, depth: number, flipped: boolean): string | undefined {
  if (depth === 0) return `${card.displayName} — showing ${flipped ? 'back' : 'front'}. Press to flip.`;
  if (depth === 1) return `Next card: ${card.displayName}`;
}

function isTypingTarget(target: HTMLElement): boolean {
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

/** F flips from anywhere in the deck. Space does too, but not on a control that already uses it. */
function isDeckFlipKey(key: string, target: HTMLElement): boolean {
  if (key === 'f' || key === 'F') return true;
  return key === ' ' && !target.closest('button, a, [role="button"]');
}

/* ───────────────────────────── Card art ───────────────────────────── */

/** Renders card art into a 63×88 box honouring fit mode + auto-rotate. Never crops. */
function CardArt({ card, settings, lazy }: { card: CardAsset; settings: PrintSettings; lazy?: boolean }) {
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const w = card.naturalWidth ?? dims?.w;
  const h = card.naturalHeight ?? dims?.h;
  const pad = settings.imageFitMode === 'contain-pad';
  const fit =
    w && h
      ? computeImageFitRect(w, h, CARD_W_MM, CARD_H_MM, settings.imageFitMode, settings.autoRotateLandscape)
      : null;
  const rotated = fit?.rotated90 ?? false;

  return (
    <div className="cd3d-art" style={pad ? { background: card.borderColor ?? FALLBACK_BORDER } : undefined}>
      <img
        src={card.url}
        alt=""
        draggable={false}
        decoding="async"
        loading={lazy ? 'lazy' : 'eager'}
        className={cn('cd3d-art-img', rotated && 'is-rotated')}
        style={{ objectFit: pad ? 'contain' : 'fill' }}
        onLoad={(e) => {
          if (card.naturalWidth && card.naturalHeight) return;
          const img = e.currentTarget;
          setDims({ w: img.naturalWidth, h: img.naturalHeight });
        }}
      />
    </div>
  );
}

function FallbackBack() {
  return (
    <div className="cd3d-fallback-back">
      <div className="cd3d-fallback-emblem" />
      <div className="cd3d-fallback-label">PokéPrint</div>
    </div>
  );
}

function ShineLayers() {
  return (
    <>
      <div className="cd3d-shine cd3d-holo" />
      <div className="cd3d-shine cd3d-foil" />
      <div className="cd3d-shine cd3d-glare" />
    </>
  );
}

const FACET_GROUPS = Array.from({ length: FACETS }, (_, i) => i);

/**
 * The clear holo laminate over a card's front. A patterned film is its sparkles at rest plus one
 * layer per facet group, each lit by its own band of spectrum (see "Holo films" in the stylesheet).
 */
function FilmLayers() {
  const finish = useStore(finishStore);
  if (!isFilm(finish)) return null;
  if (finish === 'rainbow') return <div className="cd3d-film cd3d-film-sheen" />;
  return (
    <div className="cd3d-film">
      <div className="cd3d-film-rest" />
      {FACET_GROUPS.map((facet) => (
        <div key={facet} className="cd3d-film-facet" data-facet={facet} />
      ))}
    </div>
  );
}

function DoubleSidedCard({
  card,
  backAsset,
  settings,
  flipped,
}: {
  card: CardAsset;
  backAsset: CardAsset | null;
  settings: PrintSettings;
  flipped: boolean;
}) {
  return (
    <div className="cd3d-card" data-flipped={flipped}>
      <div className="cd3d-face cd3d-face--front">
        <CardArt key={`${card.id}:${card.url}`} card={card} settings={settings} />
        <FilmLayers />
        <ShineLayers />
        <div className="cd3d-dim" />
      </div>
      <div className="cd3d-face cd3d-face--back">
        {backAsset ? (
          <CardArt key={`${backAsset.id}:${backAsset.url}`} card={backAsset} settings={settings} />
        ) : (
          <FallbackBack />
        )}
        <ShineLayers />
        <div className="cd3d-dim" />
      </div>
    </div>
  );
}

/** A copy of a card that is leaving: it is dealt off, or sinks away at the back, and removes itself. */
function DeckGhost({
  ghost,
  backAsset,
  settings,
  onDone,
}: {
  ghost: Ghost;
  backAsset: CardAsset | null;
  settings: PrintSettings;
  onDone: (id: number) => void;
}) {
  const { id, from, leave } = ghost;

  // The animation lives exactly as long as the ghost's element.
  const ref = useCallback(
    (el: HTMLDivElement) => {
      const frames =
        'dealPx' in leave
          ? dealFrames(from, leave.dealPx)
          : [
              { transform: from, opacity: 1 },
              { transform: pose(leave.toDepth), opacity: 0 },
            ];
      const anim = el.animate(frames, { ...TURN_TIMING, fill: 'forwards' });
      anim.onfinish = () => onDone(id);
      return () => {
        anim.onfinish = null;
        anim.cancel();
      };
    },
    [id, from, leave, onDone]
  );

  // It starts with the tilt its card had, and lets go of it on the next frame.
  const tilt = ghost.tilt;
  const tiltRef = useCallback(
    (el: HTMLDivElement) => {
      if (!tilt) return;
      for (const [name, value] of Object.entries(tilt)) el.style.setProperty(name, value);
      const frame = requestAnimationFrame(() => {
        for (const name of Object.keys(tilt)) el.style.removeProperty(name);
      });
      return () => cancelAnimationFrame(frame);
    },
    [tilt]
  );

  return (
    <div
      ref={ref}
      className="cd3d-slot cd3d-ghost"
      aria-hidden="true"
      style={{ transform: from, '--dim': ghost.dim } as CSSProperties}
    >
      <div ref={tiltRef} className="cd3d-tilt is-settling">
        <div className="cd3d-lift">
          <DoubleSidedCard card={ghost.card} backAsset={backAsset} settings={settings} flipped={ghost.flipped} />
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────────── Deck ───────────────────────────── */

export function CardDeck3D({
  cards,
  activeIndex,
  backAsset,
  settings,
  onIndexChange,
  autoFocus = false,
}: CardDeck3DProps) {
  const n = cards.length;
  const active = n === 0 ? 0 : clamp(Number.isFinite(activeIndex) ? Math.trunc(activeIndex) : 0, 0, n - 1);

  // Flip state follows the card, not its position, so edits to the deck cannot flip another card.
  const [flippedId, setFlippedId] = useState<string | null>(null);
  const finish = useStore(finishStore);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const reducedMotion = usePrefersReducedMotion();

  const stripRef = useRef<HTMLDivElement>(null);
  const rootEl = useRef<HTMLDivElement | null>(null);
  const stageEl = useRef<HTMLDivElement | null>(null);
  const restoreFocus = useRef(false);
  const slotEls = useRef(new Map<number, HTMLDivElement>());
  const tiltEls = useRef(new Map<number, HTMLDivElement>());
  const liftEls = useRef(new Map<number, HTMLDivElement>());

  const mountedRef = useRef(false);
  const prevActiveRef = useRef(active);
  const prevCountRef = useRef(n);
  const dirRef = useRef<Direction | null>(null);
  const ghostSeq = useRef(0);
  const tiltRef = useRef({ raf: 0, x: 0.5, y: 0.5, el: null as HTMLDivElement | null });
  const swipeRef = useRef<{ x: number; y: number; id: number } | null>(null);
  const suppressClickRef = useRef(false);

  const activeCard = n > 0 ? cards[active] : null;
  const flipped = activeCard !== null && flippedId === activeCard.id;

  /* ── Tilt ── */

  /** Lets the card level out. `calm` is for a card that is about to be moved: it settles without the springy bounce. */
  const resetTilt = useCallback((calm = false) => {
    const t = tiltRef.current;
    if (t.raf) cancelAnimationFrame(t.raf);
    t.raf = 0;
    const el = t.el;
    t.el = null;
    if (!el) return;
    el.classList.remove('is-tilting');
    el.classList.toggle('is-settling', calm);
    for (const v of TILT_VARS) el.style.removeProperty(v);
  }, []);

  const applyTilt = () => {
    const t = tiltRef.current;
    t.raf = 0;
    const el = t.el;
    if (!el) return;
    const dx = t.x - 0.5;
    const dy = t.y - 0.5;
    el.style.setProperty('--rx', `${(-dy * 2 * TILT_MAX_DEG).toFixed(2)}deg`);
    el.style.setProperty('--ry', `${(dx * 2 * TILT_MAX_DEG).toFixed(2)}deg`);
    el.style.setProperty('--mx', `${(t.x * 100).toFixed(2)}%`);
    el.style.setProperty('--my', `${(t.y * 100).toFixed(2)}%`);
    el.style.setProperty('--angle', `${(118 + dx * 70 + dy * 40).toFixed(2)}deg`);
    el.style.setProperty('--hyp', Math.min(1, Math.hypot(dx, dy) * 2).toFixed(3));
    el.style.setProperty('--shine-opacity', '1');
  };

  const onSlotPointerMove = (e: ReactPointerEvent<HTMLDivElement>, index: number) => {
    if (index !== active || reducedMotion || e.pointerType === 'touch') return;
    const el = tiltEls.current.get(index);
    if (!el) return;
    const t = tiltRef.current;
    if (t.el && t.el !== el) resetTilt();
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    t.x = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    t.y = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    if (t.el !== el) {
      t.el = el;
      el.classList.remove('is-settling');
      el.classList.add('is-tilting');
    }
    if (!t.raf) t.raf = requestAnimationFrame(applyTilt);
  };

  /* ── Navigation ── */

  const go = useCallback(
    (target: number, dir: Direction) => {
      if (n < 2) return;
      const wrapped = wrapIndex(target, n);
      if (wrapped === active) return;

      const root = rootEl.current;
      const focused = document.activeElement;
      // The front card unmounts once it leaves the visible stack. Remember to put focus back.
      restoreFocus.current = root !== null && focused !== null && root.contains(focused);

      // Cards that leave do so as ghosts: their own elements are needed at once elsewhere, or are gone.
      const stage = stageEl.current;
      const outgoing = slotEls.current.get(active);
      if (!reducedMotion && stage && outgoing) {
        const leaving: Array<Omit<Ghost, 'id'>> = [];
        const tilted = tiltRef.current.el;
        const tilt = tilted && Object.fromEntries(TILT_VARS.map((name) => [name, tilted.style.getPropertyValue(name)]));
        const front = { card: cards[active], flipped: flippedId === cards[active].id, dim: 0, tilt };
        if (dir === 'next') {
          // Forwards, the top card is dealt off to the left.
          leaving.push({ ...front, from: animatedPose(outgoing, pose(0)), leave: { dealPx: dealDistance(stage) } });
        } else {
          // Backwards (a jump far back), a top card with no place left in the stack sinks away behind it.
          if (depthOf(active, wrapped, n) > HIDDEN_DEPTH) {
            leaving.push({ ...front, from: animatedPose(outgoing, pose(0)), leave: { toDepth: HIDDEN_DEPTH } });
          }
          // The card coming back to the top may still be showing at the back of a small deck.
          const wasAt = depthOf(wrapped, active, n);
          const incoming = slotEls.current.get(wrapped);
          if (incoming && wasAt <= MAX_DEPTH) {
            leaving.push({
              card: cards[wrapped],
              flipped: false,
              tilt: null,
              dim: dimAt(wasAt),
              from: animatedPose(incoming, pose(wasAt)),
              leave: { toDepth: wasAt + 1 },
            });
          }
        }
        if (leaving.length > 0) {
          setGhosts((g) => [...g, ...leaving.map((ghost) => ({ ...ghost, id: ++ghostSeq.current }))].slice(-3));
        }
      }

      resetTilt(true);
      dirRef.current = dir;
      setFlippedId(null);
      onIndexChange(wrapped);
    },
    [n, active, cards, flippedId, onIndexChange, reducedMotion, resetTilt]
  );

  const next = useCallback(() => go(active + 1, 'next'), [go, active]);
  const prev = useCallback(() => go(active - 1, 'prev'), [go, active]);

  const removeGhost = useCallback((id: number) => {
    setGhosts((g) => g.filter((x) => x.id !== id));
  }, []);

  /* ── Flip ── */

  const toggleFlip = () => {
    if (n === 0) return;
    const id = cards[active].id;
    setFlippedId((f) => (f === id ? null : id));
    if (reducedMotion) return;
    const lift = liftEls.current.get(active);
    if (!lift) return;
    scriptAnimations(lift).forEach((a) => a.cancel());
    lift.animate(
      [
        { transform: 'translateZ(0px) scale(1)', easing: EASE_SMOOTH },
        { transform: 'translateZ(95px) scale(1.04)', offset: 0.42, easing: EASE_IN_OUT },
        { transform: 'translateZ(0px) scale(1)' },
      ],
      { duration: FLIP_MS }
    );
  };

  /* ── Deal / cycle animation (runs before paint after activeIndex changes) ── */

  // The one Effect left: animating the DOM after React has moved the cards is a real sync with the DOM.
  useLayoutEffect(() => {
    releaseDetached(slotEls.current);
    releaseDetached(tiltEls.current);
    releaseDetached(liftEls.current);
    if (restoreFocus.current) {
      restoreFocus.current = false;
      const root = rootEl.current;
      const focused = document.activeElement;
      if (root && (!focused || !root.contains(focused))) {
        (slotEls.current.get(active) ?? root).focus({ preventScroll: true });
      }
    }

    const prevActive = prevActiveRef.current;
    const prevN = prevCountRef.current;
    const firstRun = !mountedRef.current;
    mountedRef.current = true;
    prevActiveRef.current = active;
    prevCountRef.current = n;
    const hint = dirRef.current;
    dirRef.current = null;

    if (firstRun || prevActive !== active || prevN !== n) {
      // A new active card (e.g. picked in the library) drops any stale tilt and scrolls its thumbnail into view.
      if (!firstRun) resetTilt();
      const strip = stripRef.current;
      const thumb = strip?.querySelector<HTMLElement>('[data-active="true"]');
      if (strip && thumb) {
        const left = thumb.offsetLeft - strip.clientWidth / 2 + thumb.offsetWidth / 2;
        strip.scrollTo({ left: Math.max(0, left), behavior: reducedMotion ? 'auto' : 'smooth' });
      }
    }

    // The cards one step away in either direction are not in the stack yet: have their pictures ready.
    if (n > HIDDEN_DEPTH + 1) {
      warmImage(cards[wrapIndex(active + HIDDEN_DEPTH + 1, n)].url);
      warmImage(cards[wrapIndex(active - 1, n)].url);
    }

    if (prevActive === active || prevN !== n || n < 2 || reducedMotion) return;
    const direction = hint ?? shorterTurn(active, prevActive, n);

    const stage = stageEl.current;
    const dealPx = stage ? dealDistance(stage) : 0;
    slotEls.current.forEach((el, i) => {
      const depth = depthOf(i, active, n);
      if (depth > HIDDEN_DEPTH) return;
      animateSlot(el, depth, depthOf(i, prevActive, n), direction, dealPx);
    });
  }, [active, n, cards, reducedMotion, resetTilt]);

  /* ── Keyboard ── */

  // Keys only drive the deck while focus is inside it, so they never fight other controls.
  const onDeckKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (isTypingTarget(target)) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      next();
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prev();
      return;
    }
    if (!isDeckFlipKey(e.key, target)) return;
    e.preventDefault();
    if (!e.repeat) toggleFlip();
  };

  /* ── Wheel / trackpad swipe ── */

  const wheelState = useRef({ acc: 0, last: 0, resetTimer: 0 });

  // A non-passive wheel listener (so the page does not scroll), attached for as long as the stage exists.
  const stageRef = useCallback(
    (stage: HTMLDivElement) => {
      const onWheel = (e: WheelEvent) => {
        if (e.ctrlKey) return; // pinch-zoom
        // One card (or none) does not use the wheel, so the page or dialog can scroll.
        if (n < 2) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (delta === 0) return;
        const w = wheelState.current;
        const now = performance.now();
        window.clearTimeout(w.resetTimer);
        w.resetTimer = window.setTimeout(() => (w.acc = 0), 180);
        // Swallow the rest of a flick that already turned a card; don't block scroll before that.
        if (now - w.last < WHEEL_COOLDOWN_MS) {
          e.preventDefault();
          return;
        }
        w.acc += e.deltaMode === 1 ? delta * 16 : delta;
        if (Math.abs(w.acc) < WHEEL_THRESHOLD) return;
        e.preventDefault();
        w.last = now;
        if (w.acc > 0) next();
        else prev();
        w.acc = 0;
      };
      stageEl.current = stage;
      stage.addEventListener('wheel', onWheel, { passive: false });
      return () => {
        stage.removeEventListener('wheel', onWheel);
        if (stageEl.current === stage) stageEl.current = null;
      };
    },
    [n, next, prev]
  );

  // Focus the deck when asked (so ← → and F work right away); clear tilt and timers when it goes away.
  const rootRef = useCallback(
    (root: HTMLDivElement | null) => {
      rootEl.current = root;
      if (!root) return;
      if (autoFocus) root.focus({ preventScroll: true });
      return () => {
        if (rootEl.current === root) rootEl.current = null;
        resetTilt();
        window.clearTimeout(wheelState.current.resetTimer);
      };
    },
    [autoFocus, resetTilt]
  );

  /* ── Pointer swipe (touch, pen, or mouse drag) ── */

  const onStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    suppressClickRef.current = false;
    if (e.button !== 0) return;
    swipeRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onStagePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = swipeRef.current;
    swipeRef.current = null;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.abs(dx) > SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy) * 1.2) {
      suppressClickRef.current = true;
      if (dx < 0) next();
      else prev();
    }
  };

  const onSlotClick = (index: number) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (index === active) toggleFlip();
    else if (depthOf(index, active, n) === 1) next();
  };

  const onSlotKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>, index: number) => {
    if (index !== active) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!e.repeat) toggleFlip();
    }
  };

  /* ── Render ── */

  const slots: number[] = [];
  for (let i = 0; i < n; i++) {
    if (depthOf(i, active, n) <= HIDDEN_DEPTH) slots.push(i);
  }

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      aria-label="Card deck"
      className="cd3d"
      data-shine={finish === 'off' ? 'off' : 'on'}
      data-finish={finish}
      onKeyDown={onDeckKeyDown}
    >
      <div className="cd3d-viewport" onPointerDown={onStagePointerDown} onPointerUp={onStagePointerUp}>
        <div
          ref={stageRef}
          className="cd3d-stage"
          role="group"
          aria-roledescription="card deck"
          aria-label={activeCard ? `${activeCard.displayName}, card ${active + 1} of ${n}` : 'Empty deck'}
        >
          {n === 0 && <div className="cd3d-empty">No cards in the deck yet</div>}

          {slots.map((i) => {
            const card = cards[i];
            const d = depthOf(i, active, n);
            const isActive = d === 0;
            return (
              <div
                key={`${card.id}#${i}`}
                ref={(el) => trackElement(slotEls.current, i, el)}
                className="cd3d-slot"
                data-depth={d}
                style={
                  {
                    transform: pose(d),
                    opacity: shownAt(d),
                    zIndex: 20 - d,
                    '--dim': dimAt(d),
                  } as CSSProperties
                }
                role={isActive ? 'button' : undefined}
                tabIndex={isActive ? 0 : -1}
                aria-label={slotLabel(card, d, flipped)}
                aria-hidden={d > 1 ? true : undefined}
                onClick={() => onSlotClick(i)}
                onKeyDown={(e) => onSlotKeyDown(e, i)}
                onPointerMove={(e) => onSlotPointerMove(e, i)}
                onPointerLeave={() => {
                  if (isActive) resetTilt();
                }}
              >
                <div ref={(el) => trackElement(tiltEls.current, i, el)} className="cd3d-tilt">
                  <div ref={(el) => trackElement(liftEls.current, i, el)} className="cd3d-lift">
                    <DoubleSidedCard
                      card={card}
                      backAsset={backAsset}
                      settings={settings}
                      flipped={isActive && flipped}
                    />
                  </div>
                </div>
              </div>
            );
          })}

          {ghosts.map((g) => (
            <DeckGhost key={g.id} ghost={g} backAsset={backAsset} settings={settings} onDone={removeGhost} />
          ))}
        </div>
      </div>

      <div className="cd3d-controls">
        <div className="cd3d-nav">
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={prev}
            disabled={n < 2}
            aria-label="Previous card (←)"
            title="Previous (←)"
          >
            <ChevronLeft />
          </Button>
          <span className="cd3d-counter" aria-live="polite">
            {n === 0 ? '0' : active + 1}
            <span className="cd3d-counter-total"> / {n}</span>
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={next}
            disabled={n < 2}
            aria-label="Next card (→)"
            title="Next (→)"
          >
            <ChevronRight />
          </Button>
        </div>

        <Button
          variant={flipped ? 'default' : 'outline'}
          size="sm"
          className="tabular-nums"
          onClick={toggleFlip}
          disabled={n === 0}
          aria-pressed={flipped}
          title="Flip card (F / Space)"
        >
          <FlipHorizontal2 />
          {flipped ? 'Back' : 'Front'}
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant={finish === 'off' ? 'outline' : 'default'}
                size="sm"
                title="Card finish: shine and holo film"
              />
            }
          >
            <Sparkles />
            {/* As wide as the longest name, so choosing one does not shift the row. */}
            <span className="min-w-14 text-left">{FINISH_LABEL[finish]}</span>
            <ChevronDown className="opacity-70" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" side="top" className="min-w-40">
            <DropdownMenuRadioGroup value={finish} onValueChange={(value: Finish) => finishStore.set(value)}>
              <DropdownMenuRadioItem value="off" closeOnClick>
                {FINISH_LABEL.off}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="gloss" closeOnClick>
                {FINISH_LABEL.gloss}
              </DropdownMenuRadioItem>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel className="text-[12px] text-muted-foreground">Holo film</DropdownMenuLabel>
                {FILMS.map((film) => (
                  <DropdownMenuRadioItem key={film} value={film} closeOnClick>
                    {FINISH_LABEL[film]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {n > 1 && (
        <div ref={stripRef} className="cd3d-strip" role="listbox" aria-label="Cards in deck">
          {cards.map((card, i) => (
            <button
              key={`${card.id}#${i}`}
              type="button"
              role="option"
              aria-selected={i === active}
              data-active={i === active}
              tabIndex={i === active ? 0 : -1}
              className="cd3d-thumb"
              title={card.displayName}
              aria-label={`${card.displayName} (${i + 1} of ${n})`}
              onClick={() => go(i, i > active ? 'next' : 'prev')}
            >
              <CardArt key={`${card.id}:${card.url}`} card={card} settings={settings} lazy />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
