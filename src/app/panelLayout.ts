import { z } from 'zod';
import { createStore } from '@/shared/store';
import { readStorage, writeStorage } from '@/shared/storage';
import { parseJson } from '@/shared/schemas';
import { useMediaQuery } from '@/shared/useMediaQuery';
import { captureFlip } from '@/shared/flip';

export type PanelSide = 'left' | 'right';

const KEY = 'pokeprint.panels';
export const PANEL_DEFAULTS: Record<PanelSide, number> = { left: 440, right: 340 };
/** What a drag can set. The grid's CSS clamps further to the window (see `.panel-layout` in index.css). */
export const PANEL_LIMITS: Record<PanelSide, readonly [number, number]> = { left: [300, 760], right: [280, 560] };

const widthsSchema = z.object({
  left: z.number().catch(PANEL_DEFAULTS.left),
  right: z.number().catch(PANEL_DEFAULTS.right),
});

/** The preferred widths (px) of the card list and the side panel, remembered between launches. */
export const panelStore = createStore<Record<PanelSide, number>>(
  parseJson(readStorage(KEY) ?? 'null', widthsSchema) ?? PANEL_DEFAULTS,
  { onChange: (widths) => writeStorage(KEY, JSON.stringify(widths)) }
);

export function clampPanelWidth(side: PanelSide, px: number): number {
  const [min, max] = PANEL_LIMITS[side];
  return Math.round(Math.min(max, Math.max(min, px)));
}

export function setPanelWidth(side: PanelSide, px: number): void {
  const width = clampPanelWidth(side, px);
  if (panelStore.get()[side] === width) return;
  // The panel jumps to its new width (arrow keys, a double-click reset): the mascot jumps with it.
  markPanelMotion(0);
  panelStore.set((prev) => ({ ...prev, [side]: width }));
}

const COLLAPSED_KEY = 'pokeprint.panels.collapsed';
const collapsedSchema = z.object({ left: z.boolean().catch(false), right: z.boolean().catch(false) });

/** Side panels the user tucked away: they stay out of the grid until shown again from the title bar. */
export const collapsedStore = createStore<Record<PanelSide, boolean>>(
  parseJson(readStorage(COLLAPSED_KEY) ?? 'null', collapsedSchema) ?? { left: false, right: false },
  { onChange: (collapsed) => writeStorage(COLLAPSED_KEY, JSON.stringify(collapsed)) }
);

/** A panel arrives a little slower than it leaves. */
const PANEL_OPEN_MS = 360;
const PANEL_CLOSE_MS = 300;
let panelMotionTimer: number | undefined;

/**
 * Marks <html> for the length of one slide (or one jump): the Sky mascot moves with its slot
 * instead of chasing it (sky.css).
 */
function markPanelMotion(duration: number): void {
  const root = document.documentElement;
  root.dataset.panelMotion = '';
  window.clearTimeout(panelMotionTimer);
  panelMotionTimer = window.setTimeout(() => delete root.dataset.panelMotion, duration + 100);
}

/**
 * Tucks a side panel away or brings it back. The layout changes in one step and what is on screen
 * slides to its new place (see flip.ts): the panels, whatever the canvas shows, and in the Sky
 * style the view switch and the mascot, which sit over the canvas.
 *
 * The canvas has its wider layout for the whole slide, so nothing in it is cut off on the way.
 * Tucking a panel away gives it that at once. Bringing one back holds the columns as they are
 * (<html data-panel-hold>, see index.css) until the slide is over.
 */
export function setPanelCollapsed(side: PanelSide, collapsed: boolean): void {
  if (collapsedStore.get()[side] === collapsed) return;
  const root = document.documentElement;
  const flip = captureFlip(
    document.querySelectorAll('.panel-dock .app-panel, .sky-mascot'),
    document.querySelectorAll('.app-canvas, .titlebar-center')
  );
  const duration = collapsed ? PANEL_CLOSE_MS : PANEL_OPEN_MS;
  markPanelMotion(duration);
  if (!collapsed) root.dataset.panelHold = side;
  collapsedStore.set((prev) => ({ ...prev, [side]: collapsed }));
  // React has rendered the change by the next frame, and nothing has been painted yet.
  requestAnimationFrame(() => {
    const timing = { duration, easing: getComputedStyle(root).getPropertyValue('--ease-out').trim() };
    if (collapsed) {
      flip.from(timing);
      return;
    }
    const release = () => delete root.dataset.panelHold;
    flip.to(
      timing,
      (measure) => {
        release();
        measure();
        root.dataset.panelHold = side;
      },
      release
    );
  });
}

/**
 * Which panels sit beside the canvas. Wide windows dock both; medium ones keep the card list and
 * float the print panel; narrow ones (phones included) float both, so the canvas gets the width.
 */
export type LayoutMode = 'three' | 'two' | 'one';
const DOCK_BOTH = '(min-width: 1200px)';
const DOCK_CARDS = '(min-width: 768px)';

export function useLayoutMode(): LayoutMode {
  const both = useMediaQuery(DOCK_BOTH);
  const cards = useMediaQuery(DOCK_CARDS);
  if (both) return 'three';
  return cards ? 'two' : 'one';
}
