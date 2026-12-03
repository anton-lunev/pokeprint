import { useState, type ReactNode } from 'react';
import { AlertTriangleIcon, CheckCircle2Icon, PauseIcon, PlayIcon, XCircleIcon, XIcon } from 'lucide-react';
import { useStore } from '@/shared/store';
import { useNow } from '@/shared/useNow';
import { plural } from '@/shared/format';
import { cn } from '@/shared/utils';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/features/workspace/workspace';
import { clearSelection } from '@/features/workspace/workspace.store';
import { queueStore } from '@/features/printer/printQueue.store';
import { describeReasons } from '@/features/printer/queue';
import { batchStore, dispatchBatch, remainingBackSheets } from '../batch.store';
import { cancelRun, output, outputStore, pauseRun, resumeRun, settleRemovedQueue } from '../output.store';
import { formatDuration, isSheetFinal, remainingMs, runOutcome, type PrintRun, type RunSheet } from '../printRun';
import { dismissRun, expectedSheetMs, runStore, sheetTimingStore } from '../printRun.store';
import { showPrintStage } from '../printStage.store';
import { FlipGuide } from './FlipGuide';
import { PrintingSheet, type MachineState, type SheetNote } from './PrintingSheet';
import { SheetStrip } from './SheetStrip';
import './printStage.css';

/** The sheet the printer is on now, or the next one waiting; null once every sheet is final. */
function currentSheet(run: PrintRun): RunSheet | null {
  return (
    run.sheets.find((s) => s.state === 'printing' || s.state === 'stopped') ??
    run.sheets.find((s) => !isSheetFinal(s)) ??
    null
  );
}

/** The sheet that came out most recently. */
function lastDone(run: PrintRun): RunSheet | null {
  return run.sheets.reduce<RunSheet | null>((last, sheet) => {
    if (sheet.state !== 'done') return last;
    if (!last || (sheet.finishedAt ?? 0) >= (last.finishedAt ?? 0)) return sheet;
    return last;
  }, null);
}

/** Printer problems that stop a sheet (no paper, a jam, an open cover, the queue paused). */
function blockingNotes(reasons: string[], message: string) {
  return describeReasons(
    reasons.filter((r) => r.endsWith('-error') || r === 'paused' || r === 'offline'),
    reasons.some((r) => r.endsWith('-error')) ? message : ''
  );
}

function stageTitle(
  run: PrintRun,
  finished: boolean,
  outcome: ReturnType<typeof runOutcome> | null,
  stopped: boolean
): string {
  if (!finished) return stopped ? `${run.label} paused by printer` : `Printing ${run.label.toLowerCase()}`;
  const suffix = outcome === 'completed' ? 'printed' : outcome === 'canceled' ? 'cancelled' : 'stopped';
  return `${run.label} ${suffix}`;
}

function sheetSubtitle(
  run: PrintRun,
  finished: boolean,
  current: RunSheet | null,
  total: number,
  originalTotal: number,
  done: number,
  outcome: ReturnType<typeof runOutcome> | null,
  blocked: boolean,
  stopped: boolean,
  sheetMs: number,
  now: number
): string {
  if (finished) {
    return outcome === 'completed'
      ? `${plural(done, 'sheet')} printed on ${run.printerLabel}`
      : `${done} of ${total} sheets printed`;
  }
  if (!current) return 'Finishing…';
  const position = `Sheet ${current.sheetIndex + 1} of ${run.refeed ? originalTotal : total}`;
  if (run.cancelRequested) return `${position} · awaiting cancellation`;
  if (stopped) return `${position} · printer stopped`;
  if (blocked) return `${position} · waiting for the printer`;
  if (current.state === 'sending') return `${position} · sending to ${run.printerLabel}…`;
  if (current.state === 'held' || run.paused) return `${position} · paused`;
  if (current.state === 'queued') return `${position} · waiting for ${run.printerLabel}…`;
  return `${position} · ${formatDuration(remainingMs(run, sheetMs, now))} left`;
}

function sheetNoteForCurrent(
  run: PrintRun,
  finished: boolean,
  current: RunSheet | null,
  blocked: boolean,
  stopped: boolean
): SheetNote | null {
  if (finished || !current) return null;
  if (run.cancelRequested) return { tone: 'busy', text: 'Awaiting cancellation' };
  if (blocked) return { tone: 'blocked', text: stopped ? 'Printer stopped' : 'Waiting for the printer' };
  if (current.state === 'printing') return null;
  if (current.state === 'held' || run.paused) return { tone: 'paused', text: 'Paused · press Resume' };
  if (current.state === 'sending') return { tone: 'busy', text: 'Sending to the printer…' };
  if (current.state === 'queued') return { tone: 'busy', text: 'Getting ready…' };
  return null;
}

/**
 * The live print view: while a print runs it takes over the canvas and shows the sheet coming out
 * of the printer, every sheet's state along the bottom, and what to do next when it is done.
 */
export function PrintStage() {
  const run = useStore(runStore, (s) => s.current);
  const timings = useStore(sheetTimingStore);
  const status = useStore(queueStore, (s) => s.runStatus);
  const queueError = useStore(queueStore, (s) => s.runError);
  const stage = useStore(batchStore, (s) => s.stage);
  const busy = useStore(outputStore, (s) => s.busy);
  const { cardsById, back, cardsDir } = useWorkspace();
  const now = useNow();
  const [confirmCancel, setConfirmCancel] = useState(false);

  if (!run) return null;

  const finished = run.finishedAt !== null;
  const current = currentSheet(run);
  const outgoing = lastDone(run);
  const sheetMs = expectedSheetMs(run, timings);
  const notes = status && status.name === run.printer && !finished ? blockingNotes(status.reasons, status.message) : [];
  const runError = !finished && queueError?.runId === run.id ? queueError : null;
  const held = run.paused || run.sheets.some((s) => s.state === 'held');
  const stopped = current?.state === 'stopped';
  const blocked = notes.length > 0 || stopped || runError !== null || (!finished && status?.state === 'stopped');
  const done = run.sheets.filter((s) => s.state === 'done').length;
  const outcome = finished ? runOutcome(run) : null;
  const total = run.sheets.length;
  const originalTotal = run.snapshot.plan?.sheets.length || total;

  const machineState: MachineState = !current ? 'done' : current.state === 'printing' ? 'printing' : 'waiting';
  const shownSheet = current ?? outgoing ?? run.sheets[0];

  const subtitle = sheetSubtitle(
    run,
    finished,
    current,
    total,
    originalTotal,
    done,
    outcome,
    blocked,
    stopped,
    sheetMs,
    now
  );
  const note = sheetNoteForCurrent(run, finished, current, blocked, stopped);

  const close = () => {
    showPrintStage(false);
    dismissRun();
  };

  const showFlip =
    finished && outcome === 'completed' && run.mode === 'fronts' && run.snapshot.hasBack && stage === 'fronts-done';

  return (
    <div className="canvas-stage flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-4 @md:px-6 @md:pt-5">
        <div className="canvas-plate min-w-0 flex-1">
          <h2 className="flex items-center gap-2 font-heading text-[18px] font-medium tracking-tight">
            {!finished && <span className="size-2 shrink-0 animate-pulse rounded-full bg-sky-500" />}
            {stageTitle(run, finished, outcome, stopped)}
          </h2>
          <p className="mt-0.5 truncate text-[12px] text-muted-foreground tabular-nums">{subtitle}</p>
        </div>
        {!finished ? (
          <div className="flex items-center gap-1.5">
            {held ? (
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => void resumeRun()}
                disabled={run.cancelRequested}
              >
                <PlayIcon className="size-3.5" />
                Resume
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => void pauseRun()}
                disabled={run.cancelRequested || !run.sheets.some((s) => s.state === 'queued' || s.state === 'sending')}
                title="The sheet printing now finishes; the rest wait"
              >
                <PauseIcon className="size-3.5" />
                Pause after this sheet
              </Button>
            )}
            <Button
              variant={confirmCancel ? 'destructive' : 'ghost'}
              size="sm"
              className="rounded-full"
              onClick={() => {
                if (!confirmCancel) {
                  setConfirmCancel(true);
                  setTimeout(() => setConfirmCancel(false), 3000);
                  return;
                }
                setConfirmCancel(false);
                void cancelRun();
              }}
            >
              <XIcon className="size-3.5" />
              {confirmCancel
                ? `Cancel ${plural(total - done, 'sheet')}?`
                : run.cancelRequested
                  ? 'Retry cancel'
                  : 'Cancel'}
            </Button>
          </div>
        ) : (
          <Button variant="outline" size="sm" className="rounded-full" onClick={close}>
            Back to sheets
          </Button>
        )}
      </header>

      {blocked && (
        <div className="canvas-solid mx-4 mt-3 flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/10 px-3 py-2.5 text-[13px] leading-snug text-destructive @md:mx-6">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
          <div className="grid gap-0.5">
            {notes.map((item) => (
              <p key={item.text}>{item.text}</p>
            ))}
            {runError && (
              <p>
                {run.printerLabel} · {runError.message}
              </p>
            )}
            {(stopped || status?.state === 'stopped') && notes.length === 0 && (
              <p>The printer reported a stopped job or queue.</p>
            )}
            {runError?.removed && (
              <Button
                className="mt-1 w-fit rounded-full"
                variant="outline"
                size="xs"
                onClick={() => void settleRemovedQueue()}
              >
                End unavailable run
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="print-area relative min-h-0 flex-1 px-4 py-4 @md:px-6">
        <div className="grid size-full place-items-center">
          {showFlip ? (
            <FlipGuide
              run={run}
              cardsById={cardsById}
              back={back}
              canPrintBacks={back !== null && run.snapshot.cardsDir === cardsDir}
              busy={busy !== null}
              onPrintBacks={() => void output('backs', 'print')}
            />
          ) : finished && outcome !== 'completed' ? (
            <Summary
              icon={<XCircleIcon className="size-10 text-muted-foreground" />}
              title={outcome === 'canceled' ? 'Printing was cancelled' : 'The printer stopped'}
              text={
                done > 0
                  ? `${plural(done, 'sheet')} came out before that. Print again when you're ready.`
                  : 'No sheets came out.'
              }
              actions={
                <>
                  {run.refeed && stage === 'fronts-done' && (
                    <Button
                      className="rounded-full"
                      disabled={busy !== null}
                      onClick={() => void output('backs', 'print')}
                    >
                      Retry remaining backs ({remainingBackSheets(batchStore.get()).length})
                    </Button>
                  )}
                  <Button className="rounded-full" onClick={close}>
                    Back to sheets
                  </Button>
                </>
              }
            />
          ) : finished && run.mode !== 'calibration' && (run.mode === 'backs' || !run.snapshot.hasBack) ? (
            <Summary
              icon={<CheckCircle2Icon className="size-10 text-emerald-500" />}
              title="Your cards are ready to cut"
              text={`${plural(
                run.snapshot.entries.reduce((n, e) => n + e.quantity, 0),
                'card'
              )} marked as printed.`}
              actions={
                <>
                  <Button
                    className="rounded-full"
                    onClick={() => {
                      clearSelection();
                      dispatchBatch({ type: 'reset' });
                      close();
                    }}
                  >
                    Clear selection
                  </Button>
                  <Button
                    variant="ghost"
                    className="rounded-full"
                    onClick={() => {
                      dispatchBatch({ type: 'reset' });
                      close();
                    }}
                  >
                    Keep selection
                  </Button>
                </>
              }
            />
          ) : (
            <div className={cn('size-full', finished && 'opacity-95')}>
              {shownSheet && (
                <div className="grid size-full place-items-center">
                  <PrintingSheet
                    key={shownSheet.sheetIndex}
                    mode={run.mode}
                    sheet={shownSheet}
                    totalSheets={run.refeed ? originalTotal : total}
                    settings={run.settings}
                    cardsById={cardsById}
                    back={back}
                    state={finished ? 'done' : machineState}
                    sheetMs={sheetMs}
                    blocked={blocked}
                    note={note}
                    outgoing={outgoing && outgoing !== shownSheet ? outgoing : null}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <SheetStrip
        run={run}
        current={finished ? null : current}
        sheetMs={sheetMs}
        blocked={blocked}
        cardsById={cardsById}
        back={back}
      />
    </div>
  );
}

function Summary({ icon, title, text, actions }: { icon: ReactNode; title: string; text: string; actions: ReactNode }) {
  return (
    <div className="canvas-plate grid max-w-sm justify-items-center gap-3 text-center" data-flip="whole">
      {icon}
      <h3 className="font-heading text-[20px] font-medium tracking-tight">{title}</h3>
      <p className="text-[13px] leading-snug text-muted-foreground">{text}</p>
      <div className="mt-1 flex flex-wrap justify-center gap-2">{actions}</div>
    </div>
  );
}
