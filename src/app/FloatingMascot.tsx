import { mascotStatus, PokemonMascot, useMascotCharacter, type MascotMood } from '@/features/mascot/PokemonMascot';

interface FloatingMascotProps {
  mood: MascotMood;
  /** At home in the middle of the empty canvas, rather than up in the title bar. */
  atHome: boolean;
}

/**
 * The app's mark: the one mascot of the window. It sits in the title bar next to the view switch,
 * and comes down to the middle of the canvas while there are no sheets to show.
 *
 * It is a single element pinned to one of two empty slots (`.mascot-slot` in the title bar,
 * `.mascot-home` in the empty state) with CSS anchor positioning, so the move between them is a
 * plain CSS transition (see sky.css) and the mascot stays itself on the way: same character, same
 * mood, still looking at the cursor.
 */
export function FloatingMascot({ mood, atHome }: FloatingMascotProps) {
  const character = useMascotCharacter();
  const status = mascotStatus(mood, character);
  return (
    <div className="sky-mascot" data-spot={atHome ? 'home' : 'bar'}>
      <PokemonMascot mood={mood} size="fill" hint={status} />
      {/* What it has to say is in its tooltip; this is for screen readers. */}
      <span role="status" className="sr-only">
        {status}
      </span>
    </div>
  );
}
