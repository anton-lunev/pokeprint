import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { useStore } from '@/shared/store';
import {
  PANEL_DEFAULTS,
  PANEL_LIMITS,
  clampPanelWidth,
  panelStore,
  setPanelWidth,
  type PanelSide,
} from './panelLayout';

/** The width a panel really has now: the grid may have clamped the preferred width to fit the window. */
function shownWidth(grid: HTMLElement, side: PanelSide): number {
  const style = getComputedStyle(grid);
  const columns = style.gridTemplateColumns.split(' ').map(parseFloat);
  // A side column also holds the gap between its panel and the canvas (see `.panel-layout` in index.css).
  const gap = parseFloat(style.getPropertyValue('--shell-gap')) || 0;
  const shown = ((side === 'left' ? columns[0] : columns.at(-1)) ?? NaN) - gap;
  return Number.isFinite(shown) ? Math.round(shown) : PANEL_DEFAULTS[side];
}

/** Set on <html> while dragging so a re-render of `--left-w` / `--right-w` cannot snap the pane. */
function dragVariable(side: PanelSide): string {
  return `--${side}-drag`;
}

/**
 * Drag handle on the border between a side panel and the canvas (wide windows only).
 * While dragging it writes the width straight to a CSS variable on <html>, so the panes don't
 * re-render on every move and a printer poll cannot overwrite the live width. The width is saved
 * when the drag ends. Arrow keys nudge it, and a double-click restores the default.
 */
export function PanelResizer({ side }: { side: PanelSide }) {
  const width = useStore(panelStore)[side];
  const drag = useRef<{ startX: number; startWidth: number; width: number } | null>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const [announced, setAnnounced] = useState(width);
  // Moving the divider right widens the left panel but narrows the right one.
  const direction = side === 'left' ? 1 : -1;
  const variable = dragVariable(side);

  const publishShown = useCallback(
    (grid: HTMLElement) => {
      const shown = shownWidth(grid, side);
      setAnnounced((prev) => (prev === shown ? prev : shown));
    },
    [side]
  );

  useLayoutEffect(() => {
    if (drag.current) return;
    // The stored width is on the grid now; drop the drag override so it cannot stick.
    document.documentElement.style.removeProperty(variable);
    const grid = handleRef.current?.parentElement;
    if (grid) publishShown(grid);
  }, [publishShown, variable, width]);

  useEffect(() => {
    const grid = handleRef.current?.parentElement;
    if (!grid) return;
    const observer = new ResizeObserver(() => publishShown(grid));
    observer.observe(grid);
    return () => observer.disconnect();
  }, [publishShown]);

  // A layout change can unmount the handle mid-drag (the window crossing 768px or 1200px).
  useEffect(() => {
    return () => {
      if (!drag.current) return;
      drag.current = null;
      document.documentElement.classList.remove('panel-resizing');
      document.documentElement.style.removeProperty(variable);
    };
  }, [variable]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const grid = event.currentTarget.parentElement!;
    event.currentTarget.setPointerCapture(event.pointerId);
    const startWidth = shownWidth(grid, side);
    drag.current = { startX: event.clientX, startWidth, width: startWidth };
    event.currentTarget.dataset.dragging = '';
    document.documentElement.classList.add('panel-resizing');
    document.documentElement.style.setProperty(variable, `${startWidth}px`);
    setAnnounced(startWidth);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    current.width = clampPanelWidth(side, current.startWidth + (event.clientX - current.startX) * direction);
    document.documentElement.style.setProperty(variable, `${current.width}px`);
    const grid = event.currentTarget.parentElement;
    if (grid) setAnnounced(shownWidth(grid, side));
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    delete event.currentTarget.dataset.dragging;
    document.documentElement.classList.remove('panel-resizing');
    const unchanged = panelStore.get()[side] === clampPanelWidth(side, current.width);
    setPanelWidth(side, current.width);
    // A matching store width will not re-render, so nothing else would clear the override.
    if (unchanged) document.documentElement.style.removeProperty(variable);
    const grid = event.currentTarget.parentElement;
    if (grid) setAnnounced(shownWidth(grid, side));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 64 : 16;
    const delta = { ArrowLeft: -step, ArrowRight: step }[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    setPanelWidth(side, shownWidth(event.currentTarget.parentElement!, side) + delta * direction);
  };

  return (
    <div
      ref={handleRef}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === 'left' ? 'Resize the card list' : 'Resize the side panel'}
      aria-valuenow={announced}
      aria-valuemin={PANEL_LIMITS[side][0]}
      aria-valuemax={PANEL_LIMITS[side][1]}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      onDoubleClick={() => setPanelWidth(side, PANEL_DEFAULTS[side])}
      className="group absolute inset-y-0 z-30 w-2 -translate-x-1/2 cursor-col-resize touch-none outline-none"
      // Sky floats the panels with a gap between them; the handle sits in the middle of it.
      style={{
        left:
          side === 'left'
            ? 'calc(var(--left-eff) + var(--shell-gap, 0px) / 2)'
            : 'calc(100% - var(--right-eff) - var(--shell-gap, 0px) / 2)',
      }}
    >
      {/*
       * A short light grip in the middle of the gap, white with a soft shadow so it shows on bright
       * and dark paintings alike. It grows a little and turns fully white under the pointer, and
       * longer still, in the accent colour, while it is dragged or has keyboard focus.
       */}
      <span className="absolute top-1/2 left-1/2 h-8 w-1 -translate-1/2 rounded-full bg-white/75 shadow-[0_0_0_0.5px_rgb(0_0_0/0.12),0_1px_3px_rgb(0_0_0/0.3)] transition-[height,background-color] duration-200 ease-(--ease-out) group-hover:h-14 group-hover:bg-white group-focus-visible:h-20 group-focus-visible:bg-primary group-data-dragging:h-20 group-data-dragging:bg-primary motion-reduce:transition-none" />
    </div>
  );
}
