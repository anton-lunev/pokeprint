import type { ReactNode } from 'react';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronRightIcon,
  DownloadIcon,
  Loader2Icon,
  PrinterIcon,
} from 'lucide-react';
import { inkAlert, jobLabel, queueSummary, TONE_DOT, type Tone } from '@/features/printer/queue';
import { plural } from '@/shared/format';
import { desktop } from '@/shared/desktop';
import { cn } from '@/shared/utils';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useStore } from '@/shared/store';
import { queueStore } from '@/features/printer/printQueue.store';
import { requestBack } from '@/features/library/library.store';
import { useWorkspace } from '@/features/workspace/workspace';
import { clearSelection, countCards } from '@/features/workspace/workspace.store';
import { batchStore, confirmPrinted, dispatchBatch, remainingBackSheets, type PrintMode } from './batch.store';
import { output, outputStore } from './output.store';
import { AlignmentTest } from './AlignmentTest';
import { DpiNotice } from './DpiNotice';
import { InkForecast } from './InkForecast';
import { runProgress, type PrintRun } from './printRun';
import { runStore } from './printRun.store';
import { printStageStore, showPrintStage } from './printStage.store';

interface PrintPanelProps {
  onOpenQueueTab: () => void;
}

type StepState = 'default' | 'active' | 'done';

const STEP_BADGE: Record<StepState, string> = {
  done: 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/30 dark:text-emerald-400',
  active: 'bg-primary text-primary-foreground shadow-2xs',
  default: 'bg-muted text-muted-foreground',
};

function stepState(done: boolean, active: boolean): StepState {
  if (done) return 'done';
  if (active) return 'active';
  return 'default';
}

function formatSheetPhrase(count: number): string {
  if (count === 0) return 'the printed sheets';
  if (count === 1) return 'the sheet';
  return `the ${count} sheets`;
}

function runBannerTitle(
  run: { label: string; done: number; total: number },
  stopped: boolean,
  currentError: string | null
): string {
  if (stopped) return 'Printer stopped';
  if (currentError) return 'Printer queue unavailable';
  return `Printing ${run.label.toLowerCase()} · sheet ${Math.min(run.done + 1, run.total)} of ${run.total}`;
}

function printerDotTone(
  hasRunAlert: boolean,
  sendingLabel: string | null,
  queueError: string | null,
  queueTone: Tone | undefined
): Tone {
  if (hasRunAlert) return 'error';
  if (sendingLabel) return 'printing';
  if (queueError) return 'error';
  return queueTone ?? 'unknown';
}

function Step({
  n,
  state = 'default',
  last = false,
  children,
}: {
  n: number;
  state?: StepState;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="relative flex items-start gap-3">
      <div className="flex flex-col items-center">
        <span
          className={cn(
            'mt-1.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-medium tabular-nums transition-colors',
            STEP_BADGE[state]
          )}
        >
          {state === 'done' ? <CheckIcon className="size-3" /> : n}
        </span>
        {!last && <div className="mt-1.5 h-full min-h-4 w-px bg-border" />}
      </div>
      <div className={cn('min-w-0 flex-1', !last && 'pb-5')}>{children}</div>
    </div>
  );
}

function PrintSideButton({
  mode,
  label,
  shortcut,
  primary,
  printingNow,
  busy,
  disabled,
}: {
  mode: PrintMode;
  label: string;
  shortcut: string;
  primary: boolean;
  printingNow: boolean;
  busy: string | null;
  disabled: boolean;
}) {
  return (
    <div className="flex gap-1.5">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              className={cn(
                'h-9 flex-1 text-[13px] font-medium transition-all',
                primary ? 'rounded-full shadow-2xs' : 'rounded-lg'
              )}
              variant={primary ? 'default' : 'outline'}
              onClick={() => void output(mode, 'print')}
              disabled={disabled}
            />
          }
        >
          {busy === `${mode}-print` || printingNow ? (
            <Loader2Icon className="size-3.5 animate-spin" />
          ) : (
            <PrinterIcon className="size-3.5" />
          )}
          {printingNow ? `Printing ${mode}…` : label}
        </TooltipTrigger>
        <TooltipContent>{shortcut}</TooltipContent>
      </Tooltip>
    </div>
  );
}

function ExportPdfMenu({
  canExportBacks,
  busy,
  disabled,
  paperLabel,
}: {
  canExportBacks: boolean;
  busy: string | null;
  disabled: boolean;
  paperLabel: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="xs"
            className="h-7 rounded-lg bg-card px-2.5 text-[12px]"
            disabled={disabled}
          />
        }
      >
        {busy?.endsWith('-export') ? (
          <Loader2Icon className="size-3.5 animate-spin" />
        ) : (
          <DownloadIcon className="size-3.5 text-muted-foreground" />
        )}
        Export PDF
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem disabled={!canExportBacks} onClick={() => void output('duplex', 'export')}>
          <div className="grid gap-0.5">
            <span>Fronts and backs</span>
            <span className="text-[11px] whitespace-normal text-muted-foreground">
              One file, each back right after its front
            </span>
          </div>
          {desktop && <DropdownMenuShortcut>⌘E</DropdownMenuShortcut>}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void output('fronts', 'export')}>Fronts only</DropdownMenuItem>
        <DropdownMenuItem disabled={!canExportBacks} onClick={() => void output('backs', 'export')}>
          Backs only
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <p className="px-2 py-1.5 text-[11px] leading-snug text-muted-foreground">
          Exactly what would print: {paperLabel} paper, real card size, with your back alignment.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PrinterStatusCard({
  currentRun,
  runActive,
  stopped,
  currentError,
  onOpenQueueTab,
}: {
  currentRun: PrintRun | null;
  runActive: boolean;
  stopped: boolean;
  currentError: string | null;
  onOpenQueueTab: () => void;
}) {
  const { directTarget, paperLabel } = useWorkspace();
  const sendingLabel = useStore(outputStore, (s) => s.sendingLabel);
  const { printQueue, error: queueError } = useStore(queueStore);

  const status = printQueue ? queueSummary(printQueue) : null;
  const activeJob = printQueue?.jobs[0] ?? null;
  const lowInk = (printQueue?.status.ink ?? []).filter((i) => inkAlert(i.level) !== null);
  const dotTone = printerDotTone(Boolean(currentError) || stopped, sendingLabel, queueError, status?.tone);

  const activityText = (): string => {
    if (currentError) return currentError;
    if (stopped && runActive) return `${currentRun?.printerLabel} · job stopped`;
    if (activeJob?.state === 'processing-stopped') return `${jobLabel(activeJob.name, activeJob.id)} · stopped`;
    if (sendingLabel) return `Sending ${sendingLabel}…`;
    if (activeJob) {
      const progress = activeJob.sheetsCompleted ? ` · ${activeJob.sheetsCompleted} done` : '…';
      return `Printing ${jobLabel(activeJob.name, activeJob.id)}${progress}`;
    }
    return queueError || directTarget?.summary || `Print dialog · ${paperLabel} · 100% scale · borderless off`;
  };

  return (
    <button
      type="button"
      onClick={onOpenQueueTab}
      className="group flex flex-col gap-2 rounded-2xl border bg-card p-3.5 text-left transition-colors hover:bg-accent/50"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('size-2 shrink-0 rounded-full', TONE_DOT[dotTone])} />
          <span className="truncate text-[13px] font-medium">
            {directTarget?.displayName ?? printQueue?.status.displayName ?? 'System print dialog'}
          </span>
        </div>
        <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      </div>

      <p className="text-[12px] leading-snug text-muted-foreground">{activityText()}</p>

      {lowInk.length > 0 && !activeJob && !queueError && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {lowInk.map((ink, idx) => (
            <span
              key={`${ink.name}-${idx}`}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums',
                inkAlert(ink.level) === 'critical'
                  ? 'bg-destructive/12 text-destructive'
                  : 'bg-amber-500/12 text-amber-700 dark:text-amber-400'
              )}
            >
              {ink.name} {ink.level}%
            </span>
          ))}
        </div>
      )}
    </button>
  );
}

export function PrintPanel({ onOpenQueueTab }: PrintPanelProps) {
  const { sheets, cardCount, back, paperLabel, settings, batchKey, cardsDir } = useWorkspace();
  const batch = useStore(batchStore);
  const busy = useStore(outputStore, (s) => s.busy);
  const runError = useStore(queueStore, (s) => s.runError);
  const { stage: batchStage, pending, printedCount } = batch;
  const frozen = batch.batch?.plan;
  const sheetCount = sheets.length;
  const { flipEdge } = frozen?.settings ?? settings;
  const currentRun = useStore(runStore, (s) => s.current);
  const run = runProgress(currentRun);
  const stageOpen = useStore(printStageStore);
  /** Cards (not a test page) are printing: the checks for the next print are just noise then. */
  const printingCards = run !== null && currentRun?.mode !== 'calibration';

  const frontsPrinting = batchStage === 'fronts-printing';
  const backsPrinting = batchStage === 'backs-printing';
  const awaitingFlip = batchStage === 'fronts-done';
  const backsPrimary = awaitingFlip || backsPrinting;
  const frontsDone = backsPrimary || batchStage === 'complete' || pending?.mode === 'backs';
  const frontsPrimary = !backsPrimary;

  const backSheets = awaitingFlip ? remainingBackSheets(batch) : [];
  const feedCount = awaitingFlip ? backSheets.length : (frozen?.sheets.length ?? sheetCount);
  const sheetPhrase = formatSheetPhrase(feedCount);

  const canPrintFronts = sheetCount > 0;
  const canExportBacks = canPrintFronts && back !== null;
  const canPrintBacks = awaitingFlip
    ? backSheets.length > 0 && batch.batch?.cardsDir === cardsDir && frozen?.backUrl === back?.url
    : batchStage !== 'complete' && canExportBacks;
  const confirmingFronts = pending?.mode === 'fronts' && pending.snapshot.hasBack;
  const stopped = currentRun?.sheets.some((sheet) => sheet.state === 'stopped') ?? false;
  const currentError = run && runError && runError.runId === currentRun?.id ? runError.message : null;
  const printBlocked = busy !== null || run !== null || pending !== null;

  return (
    // --pop-gap: what a block that comes or goes opens and closes with it (see "Presence" in index.css).
    <div className="flex flex-col gap-5 [--pop-gap:1.25rem]">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-medium">Two-sided print</h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            {sheetCount === 0
              ? 'Select cards to build your sheets.'
              : `${plural(sheetCount, 'sheet')} of ${paperLabel} paper`}
          </p>
        </div>
        <div className="flex items-center gap-2 [--pop-gap:0.5rem]">
          {batchStage === 'complete' && (
            <span className="pop-x inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-500/25 dark:text-emerald-400">
              <CheckIcon className="size-3" />
              Done
            </span>
          )}
          <ExportPdfMenu
            canExportBacks={canExportBacks}
            busy={busy}
            disabled={!canPrintFronts || busy !== null}
            paperLabel={paperLabel}
          />
        </div>
      </div>

      {run && !stageOpen && (
        <button
          type="button"
          onClick={() => showPrintStage(true)}
          className="pop-y flex items-center gap-2.5 rounded-2xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-left text-[12px] transition-colors hover:bg-sky-500/15"
        >
          <span className="size-2 shrink-0 animate-pulse rounded-full bg-sky-500" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">{runBannerTitle(run, stopped, currentError)}</span>
            <span className="block text-muted-foreground">Watch it in the print view</span>
          </span>
          <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      )}

      {!printingCards && (
        <>
          <DpiNotice />
          <InkForecast />
        </>
      )}

      {awaitingFlip && batch.batch?.key !== batchKey && (
        <div className="pop-y flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 text-[12px] leading-snug text-amber-800 dark:text-amber-300">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>Backs use the layout saved when the fronts were printed.</span>
        </div>
      )}

      <div>
        <Step n={1} state={stepState(frontsDone, canPrintFronts)}>
          <PrintSideButton
            mode="fronts"
            label={frontsDone ? 'Reprint fronts' : 'Print fronts'}
            shortcut="⌘P"
            primary={frontsPrimary}
            printingNow={frontsPrinting}
            busy={busy}
            disabled={!canPrintFronts || backsPrinting || printBlocked}
          />
        </Step>

        <Step n={2} state={stepState(frontsDone && !awaitingFlip, awaitingFlip)}>
          <div
            className={cn(
              'rounded-xl text-[13px] leading-snug transition-colors',
              awaitingFlip
                ? 'border border-primary/40 bg-primary/10 px-3 py-2.5 text-foreground'
                : 'pt-1 text-muted-foreground'
            )}
          >
            <p>
              {awaitingFlip ? 'Fronts are done. ' : ''}
              Turn {sheetPhrase} over{' '}
              <span className="font-medium text-foreground">
                {flipEdge === 'long' ? 'sideways like a book' : 'end over end'}
              </span>
              {flipEdge === 'long' ? ', same edge going in first.' : ', so the other edge goes in first.'}
            </p>
            {awaitingFlip && (
              <p className="pop-y mt-1 text-[12px] text-muted-foreground [--pop-gap:0px]">
                {batch.completedBacks?.length
                  ? `Load only sheets ${backSheets.map((sheet) => sheet.sheetIndex + 1).join(', ')}, in that order.`
                  : 'Let glossy ink dry ~1 min before re-feeding.'}
              </p>
            )}
          </div>
        </Step>

        <Step n={3} last state={stepState(batchStage === 'complete', backsPrimary && canPrintBacks)}>
          <div className="grid gap-1.5 [--pop-gap:0.375rem]">
            <PrintSideButton
              mode="backs"
              label="Print backs"
              shortcut="⇧⌘P"
              primary={backsPrimary}
              printingNow={backsPrinting}
              busy={busy}
              disabled={!canPrintBacks || frontsPrinting || printBlocked}
            />
            {awaitingFlip && !canPrintBacks && (
              <p className="pop-y text-[12px] text-muted-foreground">
                {frozen
                  ? 'Open the original cards folder with its original back image.'
                  : 'Print new fronts to save the layout for the backs.'}
              </p>
            )}
            {canPrintFronts && !back && !awaitingFlip && (
              <p className="pop-y text-[12px] text-muted-foreground">
                Backs need a card back image.{' '}
                <button
                  type="button"
                  onClick={requestBack}
                  className="rounded-sm font-medium text-foreground underline underline-offset-2 outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Add back…
                </button>
              </p>
            )}
          </div>
        </Step>
      </div>

      {pending && (
        <div className="pop-y grid gap-2.5 rounded-2xl border border-primary/40 bg-primary/10 p-3.5">
          <p className="text-[12px] font-medium">Did the {pending.mode} print correctly?</p>
          <p className="text-[12px] leading-snug text-muted-foreground">
            {confirmingFronts
              ? 'Confirm only if every front printed correctly. Then you can print the backs.'
              : `Confirm to mark ${plural(countCards(pending.snapshot.entries), 'card')} as printed.`}
          </p>
          <div className="flex gap-1.5">
            <Button size="xs" className="flex-1 rounded-full" onClick={confirmPrinted}>
              {confirmingFronts ? 'Yes, fronts printed' : 'Yes, mark printed'}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              className="rounded-lg"
              onClick={() => dispatchBatch({ type: 'notPrinted' })}
            >
              Not printed
            </Button>
          </div>
        </div>
      )}

      {batchStage === 'complete' && cardCount > 0 && (
        <div className="pop-y grid gap-2.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/8 p-3.5">
          <div className="flex items-center gap-2 text-[12px] font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2Icon className="size-4 shrink-0" />
            <span>Batch finished · {plural(printedCount, 'card')} marked printed</span>
          </div>
          <div className="flex gap-1.5">
            <Button
              size="xs"
              className="flex-1 rounded-full"
              onClick={() => {
                clearSelection();
                dispatchBatch({ type: 'reset' });
              }}
            >
              Clear selection
            </Button>
            <Button size="xs" variant="ghost" className="rounded-lg" onClick={() => dispatchBatch({ type: 'reset' })}>
              Keep
            </Button>
          </div>
        </div>
      )}

      <PrinterStatusCard
        currentRun={currentRun}
        runActive={run !== null}
        stopped={stopped}
        currentError={currentError}
        onOpenQueueTab={onOpenQueueTab}
      />

      {!printingCards && (
        <div className="border-t pt-4">
          <AlignmentTest />
        </div>
      )}
    </div>
  );
}
