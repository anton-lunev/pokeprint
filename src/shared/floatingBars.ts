/**
 * The bar that floats over the top of a scrolling panel (docked or sliding), and the room kept for
 * whatever floats over its foot. The bar's tint fades over its height: solid at the panel's edge,
 * blurred and see-through where the content passes under it.
 *
 * Usage: a `relative` panel holds the top bar and a ScrollArea with `floatingScroll`; the scrolled
 * content gets `padForBars` so it starts and ends clear of what floats over it.
 */
const BAR =
  'floating-bar z-10 [--bar-bg:var(--sidebar)] from-(--bar-bg) to-(--bar-bg)/70 backdrop-blur-xl backdrop-saturate-150 absolute inset-x-0';

// `floating-bar` is the hook for sky.css, which draws the fading tint.
export const floatingTop = `${BAR} floating-bar-top bg-linear-to-b top-0`;

/** Ref callback: publishes the element's height as a CSS variable on its parent. */
const publishHeight = (name: string) => (el: HTMLElement | null) => {
  const parent = el?.parentElement;
  if (!el || !parent) return;
  const observer = new ResizeObserver(([entry]) =>
    parent.style.setProperty(name, `${entry.borderBoxSize[0].blockSize}px`)
  );
  observer.observe(el);
  return () => {
    observer.disconnect();
    parent.style.removeProperty(name);
  };
};

export const trackTopBar = publishHeight('--bar-top');
export const trackBottomBar = publishHeight('--bar-bottom');

/**
 * ScrollArea props: keeps focused items and the scrollbar clear of the bars. `isolate` gives the
 * scrolled content its own stacking context, so badges, blurred overlays and other layers inside it
 * can never paint over the bars (not even for a frame while scrolling).
 */
export const floatingScroll = {
  viewportClassName: 'isolate scroll-pt-[var(--bar-top,0px)] scroll-pb-[var(--bar-bottom,0px)]',
  // Panels may have only one bar, so each inset needs a 0px fallback (an unset var would make it `auto`).
  scrollbarClassName: 'top-[var(--bar-top,0px)]! bottom-[var(--bar-bottom,0px)]! h-auto!',
};

/** Padding for the scrolled content (1rem plus the bar heights on wide windows). */
export const padForBars = 'p-4 pt-[calc(var(--bar-top,0px)+1rem)] pb-[calc(var(--bar-bottom,0px)+1rem)]';
