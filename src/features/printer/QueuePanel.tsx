import { useId } from 'react';
import { CheckCircle2Icon, ExternalLinkIcon, Loader2Icon, RefreshCwIcon, XCircleIcon, XIcon } from 'lucide-react';
import type { PrinterStatus, QueueJob } from '@/shared/types';
import {
  describeReasons,
  inkAlert,
  inkShortLabel,
  jobLabel,
  queueSummary,
  TONE_DOT,
  type ReasonNote,
  type Tone,
} from './queue';
import { plural } from '@/shared/format';
import { cn } from '@/shared/utils';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useStore } from '@/shared/store';
import { outputStore } from '@/features/printing/output.store';
import { useWorkspace } from '@/features/workspace/workspace';
import { updateSettings } from '@/features/workspace/workspace.store';
import { cancelJob, openQueueWindow, pollNow, queueStore } from './printQueue.store';
import { runStore, type RecentRun } from '@/features/printing/printRun.store';

const PILL_TONE: Record<Tone, string> = {
  ready: 'bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 dark:text-emerald-400',
  printing: 'bg-sky-500/12 text-sky-700 ring-sky-500/25 dark:text-sky-400',
  warning: 'bg-amber-500/12 text-amber-700 ring-amber-500/25 dark:text-amber-400',
  error: 'bg-destructive/12 text-destructive ring-destructive/25',
  unknown: 'bg-muted text-muted-foreground ring-border',
};

const INK_LEVEL_TEXT = {
  critical: 'font-semibold text-destructive',
  low: 'font-semibold text-amber-600 dark:text-amber-400',
  ok: 'text-muted-foreground',
} as const;

const NOTE_TONE: Record<ReasonNote['tone'], string> = {
  error: 'border border-destructive/20 bg-destructive/10 text-destructive',
  warning: 'border border-amber-500/25 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  unknown: 'bg-muted text-muted-foreground',
};

const OUTCOME_SUFFIX: Record<RecentRun['outcome'], string> = {
  completed: '',
  canceled: ' · cancelled',
  failed: ' · failed',
  unknown: ' · left queue',
};

function isVeryDarkHex(hex: string | null): boolean {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return true;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 52;
}

function formatAge(timestampMs: number): string {
  const secs = Math.max(0, Math.round((Date.now() - timestampMs) / 1000));
  if (secs < 15) return 'just now';
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.round(mins / 60)}h ago`;
}

function jobStateText(job: QueueJob, totalSheets: number | null): string {
  switch (job.state) {
    case 'processing':
      if (totalSheets && totalSheets > 0) {
        const done = Math.min(totalSheets, Math.max(0, job.sheetsCompleted ?? 0));
        return done > 0 ? `Sheet ${done} of ${totalSheets} done` : `Printing ${plural(totalSheets, 'sheet')}…`;
      }
      return job.sheetsCompleted ? `Printing · ${job.sheetsCompleted} done` : 'Printing…';
    case 'pending':
      return totalSheets ? `Waiting · ${plural(totalSheets, 'sheet')}` : 'Waiting';
    case 'pending-held':
      return 'On hold';
    case 'processing-stopped':
      return 'Paused / stopped';
    default:
      return job.state;
  }
}

function InkLevels({ inks }: { inks: PrinterStatus['ink'] }) {
  return (
    <div className="grid gap-2 border-t pt-3">
      <div className="flex items-baseline justify-between text-[12px]">
        <span className="font-medium text-muted-foreground">Ink levels</span>
        <span className="text-[11px] tabular-nums text-muted-foreground">{inks.length} tanks</span>
      </div>
      <div className="grid gap-2">
        {inks.map((ink, idx) => {
          const alert = inkAlert(ink.level);
          const fill = isVeryDarkHex(ink.color) ? 'var(--ink-black)' : ink.color!;
          const filledSegments = ink.level >= 0 ? Math.round((ink.level / 100) * 10) : 0;

          return (
            <Tooltip key={`${ink.name}-${idx}`}>
              <TooltipTrigger
                render={
                  <div
                    tabIndex={0}
                    className="grid grid-cols-[40px_1fr_34px] items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                }
              >
                <span className="text-[11px] font-medium tracking-tight text-muted-foreground">
                  {inkShortLabel(ink.name)}
                </span>
                <div className="grid grid-cols-10 gap-1">
                  {Array.from({ length: 10 }, (_, seg) => (
                    <span
                      key={seg}
                      className={cn(
                        'h-2 rounded-[2px] transition-opacity',
                        seg < filledSegments ? 'shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.12)]' : 'bg-muted'
                      )}
                      style={seg < filledSegments ? { background: fill } : undefined}
                    />
                  ))}
                </div>
                <span className={cn('text-right text-[11px] tabular-nums', INK_LEVEL_TEXT[alert ?? 'ok'])}>
                  {ink.level >= 0 ? `${ink.level}%` : '?'}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {ink.name}
                {ink.level >= 0 ? ` (${ink.level}%)` : ' (level unknown)'}
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
}

export function QueuePanel() {
  const { printQueue: queue, error, cancellingIds } = useStore(queueStore);
  const recentJobs = useStore(runStore, (s) => s.recent);
  const sendingLabel = useStore(outputStore, (s) => s.sendingLabel);
  const { queuePrinterName, settings } = useWorkspace();
  const hasPrinter = queuePrinterName !== null;
  const onOpenQueueWindow = () => void openQueueWindow(false);
  const switchId = useId();
  const summary = queue ? queueSummary(queue) : null;
  const printing = !!queue && (queue.status.state === 'processing' || queue.jobs.length > 0);
  const notes = queue
    ? describeReasons(
        // While a job prints, the "asleep" hint from CUPS is stale; a real offline still shows.
        queue.status.reasons.filter((r) => !(printing && r === 'offline-report')),
        queue.status.message
      )
    : [];
  const isStopped = queue?.status.state === 'stopped' || queue?.jobs[0]?.state === 'processing-stopped';
  const statusTone = error ? 'error' : (summary?.tone ?? 'unknown');
  const statusText = !hasPrinter ? 'No printer' : error ? 'Unreachable' : (summary?.text ?? 'Checking…');

  return (
    <div id="panel-queue" className="flex flex-col gap-5">
      {/* Status & Ink Telemetry Card */}
      <div className="grid gap-3.5 rounded-2xl border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[14px] font-medium">{queue?.status.displayName ?? 'Printer status'}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1',
                PILL_TONE[statusTone]
              )}
            >
              <span className={cn('size-1.5 shrink-0 rounded-full', TONE_DOT[statusTone])} />
              {statusText}
            </span>
            {hasPrinter && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="rounded-lg"
                      onClick={pollNow}
                      aria-label="Refresh printer status"
                    />
                  }
                >
                  <RefreshCwIcon className="size-3.5 text-muted-foreground" />
                </TooltipTrigger>
                <TooltipContent>Refresh status</TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>

        {error && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
            <span className="min-w-0 flex-1 leading-snug">{error}</span>
            <Button variant="ghost" size="xs" onClick={pollNow} className="shrink-0 rounded-lg text-destructive">
              Retry
            </Button>
          </div>
        )}

        {notes.length > 0 && (
          <ul className="grid gap-1.5">
            {notes.map((note) => (
              <li key={note.text} className={cn('rounded-lg px-3 py-2 text-[12px] leading-snug', NOTE_TONE[note.tone])}>
                {note.text}
              </li>
            ))}
          </ul>
        )}

        {isStopped && (
          <Button variant="outline" size="xs" className="rounded-lg" onClick={onOpenQueueWindow}>
            <ExternalLinkIcon className="size-3.5" />
            Open queue to resume printer
          </Button>
        )}

        {queue && queue.status.ink.length > 0 && <InkLevels inks={queue.status.ink} />}
      </div>

      {/* Active Jobs */}
      <div className="grid gap-2">
        <p className="text-[12px] font-medium text-muted-foreground">Active jobs</p>
        {!sendingLabel && (!queue || queue.jobs.length === 0) ? (
          <div className="rounded-2xl border border-dashed py-6 text-center text-[12px] text-muted-foreground">
            Nothing printing right now.
          </div>
        ) : (
          <ul className="grid gap-2">
            {sendingLabel && (
              <li className="flex items-center gap-2.5 rounded-2xl border border-dashed bg-card px-3.5 py-2.5">
                <Loader2Icon className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{sendingLabel}</p>
                  <p className="text-[12px] text-muted-foreground">Sending to printer…</p>
                </div>
              </li>
            )}
            {(queue?.jobs ?? []).map((job) => {
              const totalSheets = null;
              const isCancelling = cancellingIds.has(job.id);
              const sheetsDone = job.sheetsCompleted ?? 0;
              const progressPct =
                job.state === 'processing' && totalSheets && totalSheets > 0 && sheetsDone > 0
                  ? Math.min(100, Math.round((sheetsDone / totalSheets) * 100))
                  : null;
              const createdMs = job.createdAt ? job.createdAt * 1000 : null;

              return (
                <li key={job.id} className="grid gap-2 rounded-2xl border bg-card px-3.5 py-3">
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="truncate text-[13px] font-medium">{jobLabel(job.name, job.id)}</p>
                        {createdMs && (
                          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                            {formatAge(createdMs)}
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] text-muted-foreground">
                        {isCancelling ? 'Cancelling…' : jobStateText(job, totalSheets)}
                      </p>
                    </div>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            className="rounded-lg"
                            onClick={() => void cancelJob(job.id)}
                            disabled={isCancelling}
                            aria-label={`Cancel ${jobLabel(job.name, job.id)}`}
                          />
                        }
                      >
                        {isCancelling ? (
                          <Loader2Icon className="size-3.5 animate-spin" />
                        ) : (
                          <XIcon className="size-3.5" />
                        )}
                      </TooltipTrigger>
                      <TooltipContent>Cancel job</TooltipContent>
                    </Tooltip>
                  </div>
                  {job.state === 'processing' && !isCancelling && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          'h-full rounded-full bg-sky-500 transition-[width] duration-300',
                          progressPct === null && 'w-2/5 animate-pulse'
                        )}
                        style={progressPct !== null ? { width: `${progressPct}%` } : undefined}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Recent Session History */}
      {recentJobs.length > 0 && (
        <div className="grid gap-2">
          <p className="text-[12px] font-medium text-muted-foreground">Recent</p>
          <ul className="divide-y rounded-2xl border bg-card">
            {recentJobs.map((item) => (
              <li
                key={`${item.id}-${item.finishedAt}`}
                className="flex items-center gap-2 px-3.5 py-2 text-[12px] text-muted-foreground"
              >
                {item.outcome === 'completed' ? (
                  <CheckCircle2Icon className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <XCircleIcon
                    className={cn(
                      'size-3.5 shrink-0',
                      item.outcome === 'failed' ? 'text-destructive' : 'text-muted-foreground'
                    )}
                  />
                )}
                <span className="min-w-0 flex-1 truncate text-foreground/85">
                  {item.label}
                  {item.sheets ? ` · ${plural(item.sheets, 'sheet')}` : ''}
                  {OUTCOME_SUFFIX[item.outcome]}
                </span>
                <span className="shrink-0 text-[11px] tabular-nums">{formatAge(item.finishedAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* macOS Queue Controls */}
      <div className="grid gap-3 border-t pt-4">
        <Button
          variant="outline"
          size="sm"
          className="h-8 rounded-lg text-[13px]"
          onClick={onOpenQueueWindow}
          disabled={!hasPrinter}
        >
          <ExternalLinkIcon className="size-3.5" />
          Open macOS printer queue
        </Button>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={switchId} className="text-[13px] font-normal leading-snug">
            Open queue when printing starts
          </Label>
          <Switch
            id={switchId}
            checked={settings.openQueueOnPrint}
            onCheckedChange={(value) => updateSettings({ openQueueOnPrint: value })}
          />
        </div>
      </div>
    </div>
  );
}
