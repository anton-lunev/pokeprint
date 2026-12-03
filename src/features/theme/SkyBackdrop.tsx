import { useEffect, useState } from 'react';
import { usePrefersReducedMotion } from '@/shared/useMediaQuery';
import { useStore } from '@/shared/store';
import { BACKDROPS, isCustomBackdrop, type BackdropChoice } from './backdrops';
import { customBackdropsStore, findCustomBackdrop, type CustomBackdrops } from './customBackdrops';
import { useTheme, type Mode } from './theme';

/** Ref callback: plays the loop only while the window can be seen, to spare the CPU and the battery. */
function playWhileVisible(video: HTMLVideoElement | null) {
  if (!video) return;
  const sync = () => {
    if (document.hidden) video.pause();
    // A refused autoplay leaves the still frame up, which is fine.
    else video.play().catch(() => {});
  };
  sync();
  document.addEventListener('visibilitychange', sync);
  return () => {
    document.removeEventListener('visibilitychange', sync);
    video.pause();
  };
}

/** What a layer draws: a picture, or a short loop with its still frame. */
interface Media {
  /** Names the painting for its framing in sky.css; "custom" for one the user added. */
  name: string;
  image: string;
  video?: string;
}

/**
 * The media for a mode's choice: null for none (the plain backdrop), undefined while an added
 * one is still being looked up. One gone from the folder is replaced as soon as the folder is read
 * (customBackdrops.ts); until then the painting on screen stays.
 */
function resolveMedia(choice: BackdropChoice, mode: Mode, custom: CustomBackdrops | null): Media | null | undefined {
  if (choice === 'none') return null;
  if (!isCustomBackdrop(choice)) return { name: choice, ...BACKDROPS[choice] };
  const found = findCustomBackdrop(custom, mode, choice);
  return found ? { name: 'custom', image: found.image } : undefined;
}

function BackdropMedia({ media, still, onReady }: { media: Media; still: boolean; onReady: () => void }) {
  const { image, video } = media;
  // A failed load counts as ready too: better the fallback colour than a painting stuck hidden.
  if (video && !still) {
    return (
      <video
        ref={playWhileVisible}
        src={video}
        poster={image}
        muted
        loop
        autoPlay
        playsInline
        disablePictureInPicture
        onLoadedData={onReady}
        onError={onReady}
      />
    );
  }
  return <img src={image} alt="" draggable={false} onLoad={onReady} onError={onReady} />;
}

/** Drop a painting that never finishes loading so the previous loop cannot play forever. */
const BACKDROP_READY_TIMEOUT_MS = 3000;

/**
 * The painting behind the glass panels: a fixed, full-window picture (or a short loop).
 * Only the chosen one is ever requested. A newly chosen painting loads unseen above the current
 * one and takes over once it can be drawn, so switching never flashes the bare fallback colour.
 * With the plain backdrop chosen there is no painting, and the page's own colour shows.
 * Framing and grading per painting are in sky.css.
 */
export function SkyBackdrop() {
  const { backdrop, resolvedTheme } = useTheme();
  const custom = useStore(customBackdropsStore);
  // With reduced motion the animated backdrop shows its still frame.
  const still = usePrefersReducedMotion();
  /** The painting that has loaded and is on screen. */
  const [shown, setShown] = useState<Media | null>(null);
  const target = resolveMedia(backdrop, resolvedTheme, custom);
  // Plain: the last painting is forgotten, so the next one fades in over the colour, not over it.
  if (target === null && shown) setShown(null);

  useEffect(() => {
    if (!target || shown === null || shown.image === target.image) return;
    const timeout = window.setTimeout(() => setShown(target), BACKDROP_READY_TIMEOUT_MS);
    return () => window.clearTimeout(timeout);
  }, [target, shown]);

  let layers: Media[] = [];
  if (target) layers = shown && shown.image !== target.image ? [shown, target] : [target];
  else if (target === undefined && shown) layers = [shown];
  return (
    <div className="sky-backdrop" aria-hidden="true">
      {layers.map((media) => (
        <div
          key={media.image}
          className="sky-layer"
          data-backdrop={media.name}
          data-loading={media.image === shown?.image ? undefined : ''}
        >
          <BackdropMedia media={media} still={still} onReady={() => setShown(media)} />
        </div>
      ))}
    </div>
  );
}
