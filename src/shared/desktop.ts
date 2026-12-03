import type { DesktopApi } from '../../electron/preload';

declare global {
  interface Window {
    pokeprint?: DesktopApi;
  }
}

/** Native features when running inside the Electron app; null in a browser. */
export const desktop: DesktopApi | null = typeof window !== 'undefined' ? (window.pokeprint ?? null) : null;
