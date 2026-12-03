import canyonImage from './assets/canyon.webp';
import canyonThumb from './assets/canyon-thumb.webp';
import dayImage from './assets/day.webp';
import dayThumb from './assets/day-thumb.webp';
import duskImage from './assets/dusk.webp';
import duskThumb from './assets/dusk-thumb.webp';
import forestImage from './assets/forest.webp';
import forestThumb from './assets/forest-thumb.webp';
import forestVideo from './assets/forest.mp4';
import meadowImage from './assets/meadow.webp';
import meadowThumb from './assets/meadow-thumb.webp';
import neonImage from './assets/neon.webp';
import neonThumb from './assets/neon-thumb.webp';
import startersImage from './assets/starters.webp';
import startersThumb from './assets/starters-thumb.webp';
import valleyImage from './assets/valley.webp';
import valleyThumb from './assets/valley-thumb.webp';

/** The paintings that can go behind the glass. */
export const BACKDROP_IDS = ['day', 'dusk', 'meadow', 'valley', 'starters', 'neon', 'canyon', 'forest'] as const;
export type BackdropId = (typeof BACKDROP_IDS)[number];

interface Backdrop {
  label: string;
  /** A daytime scene is offered for light mode, a night one for dark mode. */
  tone: 'day' | 'night';
  /** The full painting, or the still frame of an animated one. */
  image: string;
  /** A short muted loop, for the animated backdrop. */
  video?: string;
  /** A tiny preview for the picker, small enough to ship inside the bundle. */
  thumb: string;
}

/**
 * Only URLs here: the browser fetches a painting when it is first shown, never all of them.
 * How each one is framed, graded and calmed behind the glass lives in sky.css, keyed by `data-backdrop`.
 */
export const BACKDROPS: Record<BackdropId, Backdrop> = {
  day: { label: 'Day sky', tone: 'day', image: dayImage, thumb: dayThumb },
  dusk: { label: 'Dusk sky', tone: 'night', image: duskImage, thumb: duskThumb },
  meadow: { label: 'Dandelion meadow', tone: 'day', image: meadowImage, thumb: meadowThumb },
  valley: { label: 'Valley lookout', tone: 'day', image: valleyImage, thumb: valleyThumb },
  starters: { label: 'Starters', tone: 'day', image: startersImage, thumb: startersThumb },
  neon: { label: 'Neon skyline', tone: 'night', image: neonImage, thumb: neonThumb },
  canyon: { label: 'Neon canyon', tone: 'night', image: canyonImage, thumb: canyonThumb },
  forest: { label: 'Forest (animated)', tone: 'night', image: forestImage, video: forestVideo, thumb: forestThumb },
};

/** The paintings offered for a mode: daytime ones for light, night ones for dark, less any the user removed. */
export function backdropsFor(mode: 'light' | 'dark', hidden: readonly BackdropId[] = []): BackdropId[] {
  const tone = mode === 'light' ? 'day' : 'night';
  return BACKDROP_IDS.filter((id) => BACKDROPS[id].tone === tone && !hidden.includes(id));
}

/** A backdrop the user added: an image in the cards folder's Backdrops/Light or Backdrops/Dark. */
export type CustomBackdropId = `custom:${string}`;
/** What each mode shows: one of the paintings above, one the user added, or none: the plain backdrop. */
export type BackdropChoice = BackdropId | CustomBackdropId | 'none';

export const isCustomBackdrop = (id: string): id is CustomBackdropId => id.startsWith('custom:');

/** The painting shown in each mode until the user picks another. */
export const DEFAULT_BACKDROPS: Record<'light' | 'dark', BackdropId> = { light: 'day', dark: 'dusk' };
