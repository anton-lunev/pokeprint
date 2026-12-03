import { useState, type ReactNode } from 'react';
import { CheckIcon, Loader2Icon, PauseIcon, RefreshCwIcon, XIcon } from 'lucide-react';
import type { CardAsset } from '@/shared/types';
import { getPaperPreset } from '@/features/sheets/presets';
import { cn } from '@/shared/utils';
import {
  isSheetFinal,
  stripGroups,
  type PrintRun,
  type RunMode,
  type RunSheet,
  type SheetState,
  type StripGroup,
} from '../printRun';
import { SheetFace, sheetTiming } from './PrintingSheet';

const STATE_LABEL: Record<SheetState, string> = {
  sending: 'Sending',
  queued: 'Waiting',
  held: 'Paused',
  printing: 'Printing',
  stopped: 'Stopped',
  done: 'Printed',
  failed: 'Failed',
  canceled: 'Cancelled',
};

const SIDE_LABEL: Record<StripGroup['side'], string> = { fronts: 'Fronts', backs: 'Backs', test: 'Test page' };
const SIDE_MODE: Record<StripGroup['side'], RunMode> = { fronts: 'fronts', backs: 'backs', test: 'calibration' };

function groupSideCaption(live: boolean, upcoming: boolean, printed: number, sheetCount: number): string {
  if (upcoming) return 'after the flip';
  if (live) return `${printed} of ${sheetCount} printed`;
  return 'printed';
}

function SheetThumbOverlay({ children }: { children: ReactNode }) {
  return (
    <span className="absolute inset-0 grid place-items-center bg-background/40" style={{ borderRadius: THUMB_RADIUS }}>
      {children}
    </span>
  );
}

const THUMB_W = 64;
const THUMB_RADIUS = 5;
/** The outline runs this far outside the thumbnail (to the middle of its stroke). */
const OUTLINE_GAP = 3;

/** A rounded rectangle around the thumbnail, drawn clockwise from the top centre. */
function outlinePath(width: number, height: number): string {
  const r = THUMB_RADIUS + OUTLINE_GAP;
  const [x0, y0, x1, y1] = [1, 1, width - 1, height - 1];
  return (
    `M${width / 2} ${y0}H${x1 - r}A${r} ${r} 0 0 1 ${x1} ${y0 + r}V${y1 - r}A${r} ${r} 0 0 1 ${x1 - r} ${y1}` +
    `H${x0 + r}A${r} ${r} 0 0 1 ${x0} ${y1 - r}V${y0 + r}A${r} ${r} 0 0 1 ${x0 + r} ${y0}Z`
  );
}

interface ProgressOutlineProps {
  sheet: RunSheet;
  sheetMs: number;
  blocked: boolean;
  thumbHeight: number;
}

/**
 * The outline around the current sheet, which doubles as its progress: a faint track with a stroke
 * that runs round it over the sheet's print time. The timing is read once, when it appears.
 */
function ProgressOutline({ sheet, sheetMs, blocked, thumbHeight }: ProgressOutlineProps) {
  const [mountedAt] = useState(() => Date.now());
  const pad = OUTLINE_GAP + 1;
  const width = THUMB_W + 2 * pad;
  const height = thumbHeight + 2 * pad;
  const d = outlinePath(width, height);
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="strip-outline pointer-events-none absolute text-primary"
      style={{ inset: -pad, width, height, ...sheetTiming(sheet, sheetMs, mountedAt) }}
      data-state={sheet.state}
      data-blocked={blocked || undefined}
      aria-hidden="true"
    >
      <path d={d} fill="none" stroke="currentColor" strokeOpacity={0.28} strokeWidth={2} />
      {(sheet.state === 'printing' || sheet.state === 'done') && (
        <path className="strip-trace" d={d} pathLength={100} fill="none" stroke="currentColor" strokeWidth={2} />
      )}
    </svg>
  );
}

/**
 * Keeps the sheet printing now in view as the run moves along. Scrolls the strip only:
 * scrollIntoView would also move the page when something else on it is wider than the window.
 */
function scrollIntoView(node: HTMLElement | null): void {
  const strip = node?.closest<HTMLElement>('[data-strip]');
  if (!node || !strip) return;
  const offset = node.getBoundingClientRect().left - strip.getBoundingClientRect().left;
  strip.scrollTo({ left: strip.scrollLeft + offset - (strip.clientWidth - node.offsetWidth) / 2, behavior: 'smooth' });
}

interface SheetStripProps {
  run: PrintRun;
  current: RunSheet | null;
  sheetMs: number;
  blocked: boolean;
  cardsById: Record<string, CardAsset>;
  back: CardAsset | null;
}

/**
 * Every sheet of the batch in order, both sides in one queue: printed ones ticked, the current one
 * outlined with its progress, the rest waiting. The backs sit after the flip until the fronts are done.
 */
export function SheetStrip({ run, current, sheetMs, blocked, cardsById, back }: SheetStripProps) {
  const paper = getPaperPreset(run.settings.paperPresetId);
  const thumbHeight = (THUMB_W * paper.heightMm) / paper.widthMm;
  const groups = stripGroups(run);
  // Between the last sheet coming out and the run closing, that sheet keeps its outline, complete.
  const done = run.sheets.filter((s) => s.state === 'done');
  const justDone = current === null && run.finishedAt === null ? done[done.length - 1] : null;

  return (
    <div
      className="canvas-tray flex shrink-0 overflow-x-auto border-t bg-sidebar/60 px-4 pt-2.5 pb-3 [scrollbar-width:thin] @md:px-6"
      data-strip
    >
      {groups.map((group, index) => {
        const printed = group.sheets.filter((s) => s.state === 'done').length;
        const upcoming = group.sheets.some((s) => s.upcoming);
        return (
          <section key={group.side} className="flex shrink-0" aria-label={SIDE_LABEL[group.side]}>
            {index > 0 && (
              <div className="mx-4 flex flex-col items-center gap-1.5 pt-0.5" aria-hidden="true">
                <span className="w-px flex-1 bg-border" />
                <span
                  className="grid size-6 place-items-center rounded-full bg-background text-muted-foreground ring-1 ring-foreground/10"
                  title="Turn the stack over"
                >
                  <RefreshCwIcon className="size-3" />
                </span>
                <span className="w-px flex-1 bg-border" />
              </div>
            )}
            <div>
              <p className="text-[12px] font-medium whitespace-nowrap">
                {SIDE_LABEL[group.side]}
                {group.side !== 'test' && (
                  <span className="font-normal text-muted-foreground">
                    {' · '}
                    {groupSideCaption(group.live, upcoming, printed, group.sheets.length)}
                  </span>
                )}
              </p>
              <ol className="mt-2.5 flex gap-3.5">
                {group.sheets.map((sheet) => {
                  const isCurrent = group.live && sheet === current;
                  const outlined = isCurrent || (group.live && sheet === justDone);
                  return (
                    <li
                      key={sheet.sheetIndex}
                      ref={isCurrent ? scrollIntoView : undefined}
                      className="flex shrink-0 flex-col items-center gap-2"
                      style={{ width: THUMB_W }}
                      aria-current={isCurrent ? 'step' : undefined}
                    >
                      <div className="relative w-full" style={{ height: thumbHeight }}>
                        <div
                          className={cn(
                            'size-full overflow-hidden transition-opacity duration-300',
                            sheet.state === 'done' && !outlined && 'opacity-90',
                            (sheet.state === 'canceled' || sheet.state === 'failed') && 'opacity-40 grayscale',
                            sheet.upcoming ? 'opacity-35' : !isSheetFinal(sheet) && !isCurrent && 'opacity-60'
                          )}
                          style={{ borderRadius: THUMB_RADIUS }}
                        >
                          <SheetFace
                            mode={SIDE_MODE[group.side]}
                            sheet={sheet}
                            totalSheets={
                              run.refeed
                                ? (run.snapshot.plan?.sheets.length ?? group.sheets.length)
                                : group.sheets.length
                            }
                            settings={run.settings}
                            cardsById={cardsById}
                            back={back}
                          />
                        </div>
                        {outlined && (
                          <ProgressOutline
                            key={sheet.startedAt ?? 0}
                            sheet={sheet}
                            sheetMs={sheetMs}
                            blocked={blocked}
                            thumbHeight={thumbHeight}
                          />
                        )}
                        {sheet.state === 'done' && (
                          <span className="absolute top-1 right-1 grid size-4 place-items-center rounded-full bg-emerald-500 text-white shadow-sm">
                            <CheckIcon className="size-2.5" strokeWidth={3} />
                          </span>
                        )}
                        {(sheet.state === 'failed' || sheet.state === 'canceled') && (
                          <span className="absolute inset-0 grid place-items-center">
                            <XIcon className="size-5 text-destructive" />
                          </span>
                        )}
                        {sheet.state === 'held' && (
                          <SheetThumbOverlay>
                            <PauseIcon className="size-4 text-foreground/70" />
                          </SheetThumbOverlay>
                        )}
                        {sheet.state === 'sending' && (
                          <SheetThumbOverlay>
                            <Loader2Icon className="size-4 animate-spin text-foreground/70" />
                          </SheetThumbOverlay>
                        )}
                      </div>
                      <span
                        className={cn(
                          'text-[10px] whitespace-nowrap tabular-nums',
                          isCurrent ? 'font-medium text-foreground' : 'text-muted-foreground',
                          sheet.upcoming && 'opacity-60'
                        )}
                      >
                        {sheet.sheetIndex + 1}
                        {!sheet.upcoming && ` · ${STATE_LABEL[sheet.state]}`}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          </section>
        );
      })}
    </div>
  );
}
