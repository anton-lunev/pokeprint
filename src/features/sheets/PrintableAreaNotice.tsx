import { Popover } from '@base-ui/react/popover';
import { InfoIcon, ScissorsIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { printerDisplayName } from '@/features/printer/printer';
import { useWorkspace } from '@/features/workspace/workspace';
import { updateSettings } from '@/features/workspace/workspace.store';
import {
  checkPrintableArea,
  describeMargins,
  describePrintableAreaFix,
  describePrintableAreaProblem,
  targetMargins,
} from './printableArea';

/** Why cards must stay clear of the paper edges, with the printer's real numbers. */
function WhyPopover({
  printerName,
  paperLabel,
  margins,
}: {
  printerName: string;
  paperLabel: string;
  margins: string;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label="Why edges get cut"
        className="inline-grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <InfoIcon className="size-3.5" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="isolate z-50">
          <Popover.Popup className="grid w-72 max-w-(--available-width) origin-(--transform-origin) gap-2 rounded-[10px] bg-popover p-3 text-[12px] leading-snug text-popover-foreground shadow-lg ring-1 ring-border duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <Popover.Title className="text-[13px] font-medium">Why edges get cut</Popover.Title>
            <Popover.Description render={<div className="grid gap-2 text-muted-foreground" />}>
              <p>
                Printers can't put ink in a thin strip at each edge of the paper. On {printerName} with {paperLabel}{' '}
                paper that's {margins}. Anything there is cut off.
              </p>
              <p>
                "Borderless" paper sizes avoid this by enlarging the page slightly so ink runs off the edges. That crops
                the picture and makes cards the wrong size, so PokéPrint never uses borderless and keeps cards inside
                the printable area instead.
              </p>
            </Popover.Description>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Warns when cards reach into the strip the chosen printer can't print, and offers a one-click fix. */
export function PrintableAreaNotice() {
  const { settings, directTarget, paperLabel, sheets, back } = useWorkspace();
  const margins = targetMargins(directTarget);
  if (!directTarget || !margins) return null;
  const report = checkPrintableArea(settings, margins, sheets, back ? 'duplex' : 'fronts');
  const message = describePrintableAreaProblem(report);
  if (!message) return null;
  const { fix } = report;

  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-2xl border border-destructive/30 bg-card px-3 py-2.5 text-[12px] leading-snug"
    >
      <ScissorsIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
      <div className="grid min-w-0 flex-1 gap-2">
        <p>
          {message}
          {!fix && ' Try a smaller gap or card size.'}
        </p>
        {fix && (
          <Button
            variant="outline"
            size="xs"
            className="justify-self-start rounded-lg bg-card"
            onClick={() =>
              updateSettings(fix.kind === 'gap' ? { gapMm: fix.gapMm } : { scalePercent: fix.scalePercent })
            }
          >
            {describePrintableAreaFix(fix)}
          </Button>
        )}
      </div>
      <WhyPopover
        printerName={printerDisplayName(directTarget.printer.name)}
        paperLabel={paperLabel}
        margins={describeMargins(margins)}
      />
    </div>
  );
}
