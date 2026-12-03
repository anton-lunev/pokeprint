import type { ReactNode } from 'react';
import { XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/shared/utils';
import type { PanelSide } from './panelLayout';

/**
 * A side panel that slides in over the canvas when the window is too narrow to dock it.
 * It stays mounted while closed, so the panel keeps its state (search, tab, scroll).
 * The close button sits just outside the panel's edge, clear of the panel's own header buttons.
 */
export function FloatingPanel({
  side,
  title,
  open,
  onOpenChange,
  children,
}: {
  side: PanelSide;
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => onOpenChange(next)}>
      <SheetContent
        side={side}
        keepMounted
        showCloseButton={false}
        // `!` beats the stock sheet's per-side width (3/4 of the screen) and its small-screen max width,
        // and its short fade-and-nudge: like a docked panel (see `.panel-dock` in index.css) it slides
        // in whole from the window's edge, close button and all, on the same curve.
        className={cn(
          'w-[min(calc(100vw-3.5rem),400px)]! max-w-none! gap-0 overflow-visible border-0 bg-sidebar p-0',
          'duration-[360ms]! ease-[cubic-bezier(0.22,1,0.36,1)]! data-ending-style:duration-[300ms]! motion-reduce:transition-none!',
          'data-ending-style:opacity-100! data-starting-style:opacity-100!',
          side === 'left'
            ? 'data-ending-style:-translate-x-[calc(100%+3.5rem)]! data-starting-style:-translate-x-[calc(100%+3.5rem)]!'
            : 'data-ending-style:translate-x-[calc(100%+3.5rem)]! data-starting-style:translate-x-[calc(100%+3.5rem)]!'
        )}
      >
        <SheetTitle className="sr-only">{title}</SheetTitle>
        {children}
        <SheetClose
          render={
            <Button
              variant="secondary"
              size="icon-sm"
              aria-label={`Close ${title.toLowerCase()}`}
              className={cn('absolute top-2.5 rounded-full shadow-md', side === 'left' ? '-right-11' : '-left-11')}
            />
          }
        >
          <XIcon className="size-4" />
        </SheetClose>
      </SheetContent>
    </Sheet>
  );
}
