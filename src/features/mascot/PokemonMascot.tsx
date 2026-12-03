import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '@/shared/useMediaQuery';
import { readStorage, writeStorage } from '@/shared/storage';
import { createStore, useStore } from '@/shared/store';
import { cn } from '@/shared/utils';
import { MASCOT_ART, MASCOT_ORDER, MascotHead, type MascotCharacter } from './mascotArt';
import type { MascotExpression } from './mascotMotion';
import { MascotRig } from './mascotRig';

export type MascotMood = 'idle' | 'printing' | 'flip' | 'done' | 'alert';

const STORAGE_KEY = 'pokeprint.mascot';

function readMascotCharacter(): MascotCharacter {
  const raw = readStorage(STORAGE_KEY);
  // Gengar's place was taken by Charmander.
  if (raw === 'gengar') return 'charmander';
  return MASCOT_ORDER.find((character) => character === raw) ?? 'pikachu';
}

const mascotStore = createStore<MascotCharacter>(readMascotCharacter(), {
  onChange: (character) => writeStorage(STORAGE_KEY, character),
});

/** The chosen mascot, shared by every mascot on screen and remembered across launches. */
export function useMascotCharacter(): MascotCharacter {
  return useStore(mascotStore);
}

function switchMascot(): void {
  mascotStore.set((current) => MASCOT_ORDER[(MASCOT_ORDER.indexOf(current) + 1) % MASCOT_ORDER.length]);
}

const MOOD_STATUS: Partial<Record<MascotMood, string>> = {
  alert: 'Check the printer!',
  printing: 'Printing your cards…',
  flip: 'Time to flip the sheets!',
  done: 'All done—looking sharp!',
};

/** What the mascot says: news about the printer or the print when there is any, otherwise its tagline. */
export function mascotStatus(mood: MascotMood, character: MascotCharacter): string {
  return MOOD_STATUS[mood] ?? MASCOT_ART[character].tagline;
}

interface PokemonMascotProps {
  mood?: MascotMood;
  /** Side length in px, or 'fill' to take the size of the box it is in. */
  size?: number | 'fill';
  /** What the mascot is saying, for its tooltip, where no text sits beside it. */
  hint?: string;
}

/** The face each mood puts on. A finished print and a click share the laugh; alerts keep the normal face. */
const MOOD_EXPRESSION: Record<MascotMood, MascotExpression> = {
  idle: 'idle',
  printing: 'printing',
  flip: 'flip',
  done: 'happy',
  alert: 'idle',
};

/**
 * A Pokémon's head that watches the cursor wherever it is in the window: its head turns to look at
 * it and its eyes get there first, each on its own spring, and its face blends from one mood's
 * expression to the next. The drawing is in mascotArt.tsx and the movement in mascotRig.ts, which
 * works on the page directly: nothing here renders again for a frame of it.
 */
export function PokemonMascot({ mood = 'idle', size = 56, hint }: PokemonMascotProps) {
  const character = useMascotCharacter();
  // Each mascot on screen clips its face to its own head.
  const clipId = `mascot-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const reducedMotion = usePrefersReducedMotion();
  const expression = MOOD_EXPRESSION[mood];
  /** What moves this mascot. It outlives a change of character or mood, so the gaze never snaps back. */
  const rig = useRef<MascotRig | null>(null);

  const [popping, setPopping] = useState(false);
  const [petSparks, setPetSparks] = useState<Array<{ id: number; x: number; kind: 'heart' | 'spark' }>>([]);
  const popTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sparkTimers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const nextSparkId = useRef(0);

  useEffect(() => {
    const timers = sparkTimers.current;
    return () => {
      clearTimeout(popTimer.current);
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const emitPetSpark = useCallback((normX: number) => {
    const id = ++nextSparkId.current;
    const kind = id % 3 === 0 ? 'spark' : 'heart';
    const x = Math.round(50 + normX * 26 + (Math.random() * 12 - 6));
    setPetSparks((prev) => [...prev.slice(-4), { id, x, kind }]);
    const timer = setTimeout(() => {
      sparkTimers.current.delete(timer);
      setPetSparks((prev) => prev.filter((spark) => spark.id !== id));
    }, 900);
    sparkTimers.current.add(timer);
  }, []);

  // The rig takes the drawing as it is put on the page, and again when the character or mood changes.
  const headRef = useCallback(
    (svg: SVGSVGElement) => (rig.current ??= new MascotRig()).attach(svg, character, expression),
    [character, expression]
  );

  // Blinking, petting, and cursor tracking run for as long as the mascot is on screen.
  const rootRef = useCallback(
    (root: HTMLButtonElement) => (rig.current ??= new MascotRig()).start(root, reducedMotion, emitPetSpark),
    [reducedMotion, emitPetSpark]
  );

  const handleClick = () => {
    clearTimeout(popTimer.current);
    setPopping(true);
    popTimer.current = setTimeout(() => setPopping(false), 260);
    rig.current?.cheer();
    switchMascot();
  };

  return (
    <button
      ref={rootRef}
      type="button"
      onClick={handleClick}
      aria-label={`${MASCOT_ART[character].name} mascot — pet to make smile, click to switch Pokémon`}
      title={`${MASCOT_ART[character].name}${hint ? `: ${hint}` : ''} · Pet me or click to switch`}
      style={size === 'fill' ? undefined : { width: size, height: size }}
      className={cn(
        // The keyboard focus mark hugs the drawing's own outline; a box ring round a head looked broken.
        'group/mascot relative grid shrink-0 place-items-center outline-none focus-visible:[&_svg]:[filter:drop-shadow(0_0_1.5px_var(--ring))_drop-shadow(0_0_1.5px_var(--ring))_drop-shadow(0_0_1.5px_var(--ring))]',
        size === 'fill' && 'size-full'
      )}
    >
      <MascotHead
        character={character}
        clipId={clipId}
        svgRef={headRef}
        className={cn(
          'block size-full drop-shadow-xs transition-[scale] duration-150 ease-out',
          popping && 'scale-110'
        )}
      />
      {petSparks.map((spark) => (
        <span
          key={spark.id}
          aria-hidden="true"
          className="mascot-pet-spark pointer-events-none absolute top-0.5 z-10 select-none"
          style={{ left: `${spark.x}%` }}
        >
          {spark.kind === 'heart' ? (
            <svg viewBox="0 0 12 12" className="size-3 fill-rose-400 drop-shadow-2xs">
              <path d="M6 10.6 1.8 6.5a2.7 2.7 0 0 1 3.8-3.8L6 3.1l.4-.4a2.7 2.7 0 0 1 3.8 3.8Z" />
            </svg>
          ) : (
            <svg viewBox="0 0 12 12" className="size-3 fill-amber-400 drop-shadow-2xs">
              <path d="M6 0.8 7.3 4.7 11.2 6 7.3 7.3 6 11.2 4.7 7.3 0.8 6 4.7 4.7Z" />
            </svg>
          )}
        </span>
      ))}
    </button>
  );
}
