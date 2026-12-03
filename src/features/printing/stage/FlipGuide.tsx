import type { ReactNode } from 'react';
import { ArrowUpIcon, Loader2Icon, PrinterIcon, TimerIcon } from 'lucide-react';
import type { CardAsset } from '@/shared/types';
import { getPaperPreset } from '@/features/sheets/presets';
import { inputSlotLabel } from '@/features/printer/printer';
import { plural } from '@/shared/format';
import { useNow } from '@/shared/useNow';
import { cn } from '@/shared/utils';
import { Button } from '@/components/ui/button';
import type { PrintRun } from '../printRun';
import { SheetFace } from './PrintingSheet';

/** Where the blank side goes for each paper source. Canon's rear tray prints the side facing up, the cassette the side facing down. */
function loadingHint(slot: string): string {
  if (slot === 'rear' || slot === 'manual') return 'blank side facing up (towards you)';
  if (slot === 'main') return 'blank side facing down';
  return 'blank side where the printer prints (facing up in the rear tray, down in the cassette)';
}

/** Seconds to let fronts dry before they go back in: glossy ink stays wet longer. */
function dryingSeconds(mediaType: string): number {
  return mediaType === 'photographic' ? 60 : 20;
}

interface FlipGuideProps {
  run: PrintRun;
  cardsById: Record<string, CardAsset>;
  back: CardAsset | null;
  canPrintBacks: boolean;
  busy: boolean;
  onPrintBacks: () => void;
}

/** After the fronts: shows how to turn the stack over and load it, then prints the backs. */
export function FlipGuide({ run, cardsById, back, canPrintBacks, busy, onPrintBacks }: FlipGuideProps) {
  const now = useNow();
  const { flipEdge, paperPresetId } = run.settings;
  const media = run.snapshot.plan?.target?.options.MediaType ?? run.settings.printerMediaType;
  const tray = run.snapshot.plan?.target?.options.InputSlot ?? run.settings.printerInputSlot;
  const paper = getPaperPreset(paperPresetId);
  const sheets = run.sheets.filter((s) => s.state === 'done').length;
  const dryLeft = Math.max(0, Math.ceil(dryingSeconds(media) - (now - (run.finishedAt ?? now)) / 1000));
  const firstSheet = run.sheets[0];
  const long = flipEdge === 'long';

  return (
    <div className="mx-auto grid max-h-full w-full max-w-md items-center gap-5 overflow-y-auto rounded-2xl bg-card p-5 shadow-[0_24px_60px_-30px_rgb(0_0_0/0.35)] ring-1 ring-foreground/8 @lg:max-w-2xl @lg:grid-cols-[minmax(0,10rem)_1fr] @lg:gap-7 @lg:p-7 @xl:grid-cols-[minmax(0,12rem)_1fr] @xl:gap-9 @xl:p-8 dark:bg-gradient-to-b dark:from-white/[0.055] dark:to-white/[0.02] dark:shadow-[0_30px_70px_-30px_rgb(0_0_0/0.9),inset_0_1px_0_rgb(255_255_255/0.06)] dark:ring-white/8">
      {/* The stack turning over, with the edge that goes in first marked on both sides. */}
      <div className="mx-auto w-24 [perspective:900px] @lg:w-full" aria-hidden="true">
        <div
          className="flip-card relative"
          data-edge={flipEdge}
          style={{ aspectRatio: `${paper.widthMm} / ${paper.heightMm}` }}
        >
          <div className="flip-face absolute inset-0 overflow-hidden rounded-[6px] shadow-xl">
            {firstSheet && (
              <SheetFace
                mode="fronts"
                sheet={firstSheet}
                totalSheets={run.sheets.length}
                settings={run.settings}
                cardsById={cardsById}
                back={back}
              />
            )}
            <EdgeMark label="Went in first" />
          </div>
          <div
            className="flip-face flip-face-back absolute inset-0 grid place-items-center rounded-[6px] bg-white shadow-xl ring-1 ring-black/10"
            data-edge={flipEdge}
          >
            <span className="text-[11px] font-semibold tracking-[0.2em] text-zinc-300 uppercase">Blank side</span>
            <EdgeMark label={long ? 'Same edge in first' : 'This edge in first now'} highlight />
          </div>
        </div>
      </div>

      <div className="grid gap-5">
        <div>
          <p className="text-[12px] font-medium text-emerald-600 dark:text-emerald-400">
            Fronts done · {plural(sheets, 'sheet')}
          </p>
          <h2 className="mt-1 font-heading text-[22px] font-medium tracking-tight">Turn the stack over</h2>
        </div>
        <ol className="grid gap-3 text-[13px] leading-snug">
          <Step n={1}>
            Take the {plural(sheets, 'sheet')} out
            {dryLeft > 0 ? (
              <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 tabular-nums dark:text-amber-400">
                <TimerIcon className="size-3" />
                let the ink dry {dryLeft}s
              </span>
            ) : (
              <span className="text-muted-foreground"> · the ink is dry enough now</span>
            )}
          </Step>
          <Step n={2}>
            Turn them over{' '}
            <span className="font-medium">{long ? 'sideways, like a book page' : 'end over end, top to bottom'}</span>
            {long ? ', so the same edge goes in first.' : ', so the other edge goes in first.'}
          </Step>
          <Step n={3}>
            Load them in the{' '}
            <span className="font-medium">
              {tray && tray !== 'auto' ? inputSlotLabel(tray).toLowerCase() : 'paper tray'}
            </span>
            , {loadingHint(tray)}.
          </Step>
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="h-10 rounded-full px-5 text-[14px]"
            onClick={onPrintBacks}
            disabled={!canPrintBacks || busy}
          >
            {busy ? <Loader2Icon className="size-4 animate-spin" /> : <PrinterIcon className="size-4" />}
            Print backs
          </Button>
          {!canPrintBacks && <p className="text-[12px] text-muted-foreground">Add a Back.png to print backs.</p>}
        </div>
      </div>
    </div>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-px grid size-5 shrink-0 place-items-center rounded-full bg-primary/20 text-[11px] font-semibold text-foreground tabular-nums dark:bg-primary/15 dark:text-primary">
        {n}
      </span>
      <span>{children}</span>
    </li>
  );
}

function EdgeMark({ label, highlight = false }: { label: string; highlight?: boolean }) {
  return (
    <div
      className={cn(
        'absolute inset-x-0 top-0 flex items-center justify-center gap-1 py-1 text-[9px] font-semibold tracking-wide uppercase',
        highlight ? 'bg-primary text-primary-foreground' : 'bg-zinc-900/70 text-white'
      )}
    >
      <ArrowUpIcon className="size-2.5" strokeWidth={3} />
      {label}
    </div>
  );
}
