import { toast } from 'sonner';
import type { PrinterStatus, PrintQueue } from '@/shared/types';
import {
  cancelPrintJob,
  fetchPrintQueue,
  openPrinterQueueWindow,
  PrintQueueError,
  withPrinterOperation,
} from '@/features/printer/api';
import { desktop } from '@/shared/desktop';
import { errorMessage } from '@/shared/format';
import { readStorage, writeStorage } from '@/shared/storage';
import { getWorkspace } from '@/features/workspace/workspace';
import { printersStore } from '@/features/printer/printers.store';
import { createStore } from '@/shared/store';
import { settingsStore } from '@/features/workspace/workspace.store';
import { followedJobs, runActive, syncRun } from '@/features/printing/printRun.store';
import { alertOnNewReasons } from './printerAlerts';

interface QueueState {
  /** The selected printer's status and jobs; null when there is no printer. */
  printQueue: PrintQueue | null;
  error: string | null;
  cancellingIds: ReadonlySet<number>;
  runStatus: PrinterStatus | null;
  runError: { runId: number; message: string; removed: boolean } | null;
}

export const queueStore = createStore<QueueState>(
  { printQueue: null, error: null, cancellingIds: new Set(), runStatus: null, runError: null },
  {
    start: startPolling,
    onChange: (next, prev) => {
      const count = next.printQueue?.jobs.length ?? 0;
      if (count !== (prev.printQueue?.jobs.length ?? 0)) void desktop?.setBadge(count);
    },
  }
);

// The queue endpoint accepts up to 500 watched IDs. Later jobs are picked up as earlier sheets finish.
const MAX_WATCHED = 500;
let running = false;
let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let polledPrinter: string | null = null;

function startPolling(): () => void {
  running = true;
  const onTargetChange = () => {
    if (getWorkspace().queuePrinterName !== polledPrinter) pollNow();
  };
  const onVisibility = () => {
    if (!document.hidden) pollNow();
  };
  const unsubscribers = [settingsStore.subscribe(onTargetChange), printersStore.subscribe(onTargetChange)];
  document.addEventListener('visibilitychange', onVisibility);
  pollNow();
  return () => {
    running = false;
    generation++;
    clearTimeout(timer);
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/** Polls again right away (fast while something prints, slow otherwise). */
export function pollNow(): void {
  if (!running) return;
  clearTimeout(timer);
  void poll(++generation);
}

/** Whether two values serialize identically; used to keep unchanged state objects (no re-render). */
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function poll(gen: number): Promise<void> {
  const printer = getWorkspace().queuePrinterName;
  const activeRun = followedJobs();
  const followed = activeRun && { ...activeRun, ids: activeRun.ids.slice(0, MAX_WATCHED) };

  // One request per printer: the selected one, plus the one the current run prints on.
  const idsByPrinter = new Map<string, number[]>();
  if (printer) idsByPrinter.set(printer, []);
  if (followed) idsByPrinter.set(followed.printer, followed.ids);
  const results = new Map<string, PrintQueue>();
  const failures = new Map<string, unknown>();
  await Promise.all(
    [...idsByPrinter].map(async ([name, ids]) => {
      try {
        results.set(name, await fetchPrintQueue(name, ids));
      } catch (error) {
        failures.set(name, error);
      }
    })
  );
  if (gen !== generation) return;

  const primary = printer ? results.get(printer) : undefined;
  const previous = queueStore.get().printQueue;
  queueStore.set((prev) => {
    // Each branch keeps `prev` when nothing changed, so an idle or unreachable printer re-renders nothing.
    if (printer && failures.has(printer)) {
      const printQueue = polledPrinter === printer ? prev.printQueue : null;
      const error = errorMessage(failures.get(printer));
      return printQueue === prev.printQueue && error === prev.error ? prev : { ...prev, printQueue, error };
    }
    if (!primary)
      return prev.printQueue === null && prev.error === null ? prev : { ...prev, printQueue: null, error: null };
    const activeIds = new Set(primary.jobs.map((j) => j.id));
    const cancellingIds = [...prev.cancellingIds].some((id) => !activeIds.has(id))
      ? new Set([...prev.cancellingIds].filter((id) => activeIds.has(id)))
      : prev.cancellingIds;
    // An unchanged answer keeps the old object, so nothing re-renders.
    const printQueue = sameJson(prev.printQueue, primary) ? prev.printQueue : primary;
    if (printQueue === prev.printQueue && prev.error === null && cancellingIds === prev.cancellingIds) return prev;
    return { ...prev, printQueue, error: null, cancellingIds };
  });
  if (primary && polledPrinter === printer) alertOnNewReasons(previous?.status ?? null, primary.status);
  polledPrinter = printer;

  const runQueue = followed ? results.get(followed.printer) : undefined;
  const runFailure = followed ? failures.get(followed.printer) : undefined;
  const active = followed && followedJobs()?.runId === followed.runId ? followed : null;
  const runError =
    active && runFailure
      ? {
          runId: active.runId,
          message: errorMessage(runFailure),
          removed: runFailure instanceof PrintQueueError && runFailure.status === 404,
        }
      : null;
  const runStatus = active ? (runQueue?.status ?? null) : null;
  queueStore.set((prev) =>
    sameJson(prev.runStatus, runStatus) && sameJson(prev.runError, runError) ? prev : { ...prev, runStatus, runError }
  );
  if (active && runQueue) syncRun(runQueue, active);
  if (gen !== generation) return;

  const busy = (primary?.jobs.length ?? 0) > 0 || runActive();
  timer = setTimeout(() => void poll(gen), busy ? 1500 : document.hidden ? 30_000 : 8000);
}

export async function cancelJob(jobId: number): Promise<void> {
  const printer = getWorkspace().queuePrinterName;
  if (!printer) return;
  queueStore.set((prev) => ({ ...prev, cancellingIds: new Set(prev.cancellingIds).add(jobId) }));
  try {
    await withPrinterOperation(() => cancelPrintJob(printer, jobId));
    pollNow();
  } catch (err) {
    queueStore.set((prev) => {
      const cancellingIds = new Set(prev.cancellingIds);
      cancellingIds.delete(jobId);
      return { ...prev, cancellingIds };
    });
    toast.error('Could not cancel', { description: errorMessage(err) });
  }
}

const QUEUE_HINT_KEY = 'pokeprint.queueHint';

/** Opens the macOS queue window; the first time (or on request) Printers & Scanners instead. */
export async function openQueueWindow(auto: boolean, printer = getWorkspace().queuePrinterName): Promise<void> {
  if (!printer) return;
  const firstTime = readStorage(QUEUE_HINT_KEY) !== 'shown';
  try {
    const result = await openPrinterQueueWindow(printer, !auto || firstTime ? 'settings' : 'none');
    if (result === 'settings') {
      writeStorage(QUEUE_HINT_KEY, 'shown');
      toast('Printers & Scanners is open', {
        description:
          'Click your printer, then “Printer Queue…”. macOS creates the queue window once; after that PokéPrint opens it directly.',
        duration: 12_000,
      });
    } else if (result === 'none' && !auto) {
      toast('The macOS printer queue is not available here.');
    }
  } catch (err) {
    if (!auto) toast.error('Could not open the printer queue', { description: errorMessage(err) });
  }
}
