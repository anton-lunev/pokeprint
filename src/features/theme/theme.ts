import { z } from 'zod';
import { desktop } from '@/shared/desktop';
import { parseJson } from '@/shared/schemas';
import { mediaQuery, useMediaQuery } from '@/shared/useMediaQuery';
import { createStore, useStore } from '@/shared/store';
import { readStorage, removeStorage, writeStorage } from '@/shared/storage';
import {
  BACKDROP_IDS,
  backdropsFor,
  DEFAULT_BACKDROPS,
  isCustomBackdrop,
  type BackdropChoice,
  type BackdropId,
} from './backdrops';

type Theme = 'light' | 'dark' | 'system';
export type Mode = 'light' | 'dark';

const STORAGE_KEY = 'pokeprint.theme';
const BACKDROP_KEY = 'pokeprint.backdrop';
const HIDDEN_BACKDROPS_KEY = 'pokeprint.hiddenBackdrops';
const DARK_QUERY = '(prefers-color-scheme: dark)';
/** Where the panels float with gaps around them; narrower windows go edge to edge. Matches sky.css. */
const FLOATING_QUERY = '(min-width: 768px)';
/**
 * Electron: how far the window's traffic lights move from their usual place, in px, so they
 * sit level with the title bar's controls (36px tall, see sky.css): 12px down from the window's
 * edge where the panels float, 8px where they don't.
 */
const TRAFFIC_LIGHTS_FLOATING = { dx: 2, dy: 7 };
const TRAFFIC_LIGHTS_EDGE = { dx: 0, dy: 3 };

const themeSchema = z.enum(['light', 'dark', 'system']).catch('system');
/**
 * A stored pick from the other mode's set (e.g. a night painting for light) falls back to the
 * default. An added backdrop is checked against the folder once it has been read (customBackdrops.ts).
 */
const backdropFor = (mode: Mode) =>
  z
    .union([
      z.enum(BACKDROP_IDS).refine((id) => backdropsFor(mode).includes(id)),
      z.templateLiteral(['custom:', z.string().min(1)]),
      z.literal('none'),
    ])
    .catch(DEFAULT_BACKDROPS[mode]);
const backdropsSchema = z.object({ light: backdropFor('light'), dark: backdropFor('dark') });
const hiddenSchema = z.array(z.enum(BACKDROP_IDS));

function resolveTheme(theme: Theme, systemDark: boolean): Mode {
  if (theme !== 'system') return theme;
  return systemDark ? 'dark' : 'light';
}

/** Keeps <html> in step with the chosen mode and backdrops, and with the OS setting. */
function applyTheme(): void {
  const root = document.documentElement;
  const mode = resolveTheme(themeStore.get(), mediaQuery(DARK_QUERY).matches());
  root.classList.toggle('dark', mode === 'dark');
  // The painting itself is drawn by <SkyBackdrop>; this attribute tunes the glass for it (see sky.css).
  // An added backdrop gets the default glass; "none" is the plain backdrop, a colour and no painting.
  const backdrop = backdropStore.get()[mode];
  root.dataset.backdrop = isCustomBackdrop(backdrop) ? 'custom' : backdrop;
  // Electron: the window's traffic lights line up with the title bar's controls.
  const lights = mediaQuery(FLOATING_QUERY).matches() ? TRAFFIC_LIGHTS_FLOATING : TRAFFIC_LIGHTS_EDGE;
  void desktop?.moveTrafficLights(lights.dx, lights.dy);
}

const themeStore = createStore<Theme>(themeSchema.parse(readStorage(STORAGE_KEY)), {
  onChange: (theme) => {
    writeStorage(STORAGE_KEY, theme);
    applyTheme();
  },
});

export const backdropStore = createStore<Record<Mode, BackdropChoice>>(
  parseJson(readStorage(BACKDROP_KEY) ?? 'null', backdropsSchema) ?? DEFAULT_BACKDROPS,
  {
    onChange: (backdrops) => {
      writeStorage(BACKDROP_KEY, JSON.stringify(backdrops));
      applyTheme();
    },
  }
);

/** Built-in paintings the user removed from the picker (they ship with the app, so they are only hidden). */
export const hiddenBackdropsStore = createStore<BackdropId[]>(
  parseJson(readStorage(HIDDEN_BACKDROPS_KEY) ?? 'null', hiddenSchema) ?? [],
  { onChange: (hidden) => writeStorage(HIDDEN_BACKDROPS_KEY, JSON.stringify(hidden)) }
);

// App-wide setup, done once when the module loads.
// There used to be a second look to choose from; its saved choice means nothing now.
removeStorage('pokeprint.style');
applyTheme();
mediaQuery(DARK_QUERY).subscribe(applyTheme);
mediaQuery(FLOATING_QUERY).subscribe(applyTheme);

function setTheme(theme: Theme): void {
  themeStore.set(theme);
}

/** Picks the backdrop for light or for dark mode: a painting, or the plain colour. */
export function setBackdrop(mode: Mode, id: BackdropChoice): void {
  backdropStore.set((prev) => (prev[mode] === id ? prev : { ...prev, [mode]: id }));
}

/** Light/dark/system mode, and the backdrop for each mode. */
export function useTheme() {
  const theme = useStore(themeStore);
  const backdrops = useStore(backdropStore);
  const systemDark = useMediaQuery(DARK_QUERY);
  const resolvedTheme = resolveTheme(theme, systemDark);
  return { theme, resolvedTheme, setTheme, backdrops, backdrop: backdrops[resolvedTheme] };
}
