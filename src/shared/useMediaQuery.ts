import { useSyncExternalStore } from 'react';

interface MediaQuerySource {
  subscribe: (onChange: () => void) => () => void;
  matches: () => boolean;
}

const sources = new Map<string, MediaQuerySource>();

/** One stable subscribe/snapshot pair per query, as useSyncExternalStore requires. */
export function mediaQuery(query: string): MediaQuerySource {
  let source = sources.get(query);
  if (!source) {
    const list = window.matchMedia(query);
    source = {
      subscribe: (onChange) => {
        list.addEventListener('change', onChange);
        return () => list.removeEventListener('change', onChange);
      },
      matches: () => list.matches,
    };
    sources.set(query, source);
  }
  return source;
}

/** Live result of a CSS media query. */
export function useMediaQuery(query: string): boolean {
  const { subscribe, matches } = mediaQuery(query);
  return useSyncExternalStore(subscribe, matches);
}

export function usePrefersReducedMotion(): boolean {
  return useMediaQuery('(prefers-reduced-motion: reduce)');
}
