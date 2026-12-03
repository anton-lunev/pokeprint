import { TriangleAlertIcon } from 'lucide-react';
import { trackBottomBar } from '@/shared/floatingBars';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/features/workspace/workspace';
import { requestBack } from './library.store';

/**
 * Shown only while the cards folder has no back image, which stops the backs from printing. It
 * floats over the foot of the card list as one small piece; with a back in place there is nothing
 * here at all (the back and the folder are in the menu on the panel's title).
 */
export function MissingBackNotice() {
  const { back, loading } = useWorkspace();
  if (back || loading) return null;

  return (
    // The wrapper only measures and positions: the list pads its end by this height (see floatingBars.ts).
    <div
      ref={trackBottomBar}
      className="pop pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-3"
    >
      <div
        role="status"
        className="library-notice pointer-events-auto flex max-w-full items-center gap-2 rounded-xl border border-destructive/30 bg-popover py-1.5 pr-1.5 pl-3 text-[12px] shadow-lg"
      >
        <TriangleAlertIcon className="size-3.5 shrink-0 text-destructive" />
        <p className="min-w-0 truncate">
          <span className="font-medium text-destructive">No card back</span>
          <span className="hidden text-muted-foreground @[24rem]:inline"> · backs can’t be printed</span>
        </p>
        <Button variant="outline" size="xs" className="h-6 shrink-0 rounded-md px-2 text-[12px]" onClick={requestBack}>
          Add back…
        </Button>
      </div>
    </div>
  );
}
