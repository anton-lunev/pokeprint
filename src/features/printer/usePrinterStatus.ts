import { useStore } from '@/shared/store';
import { outputStore } from '@/features/printing/output.store';
import { useWorkspace } from '@/features/workspace/workspace';
import { printerPill, type PrinterPill } from './queue';
import { queueStore } from './printQueue.store';
import { runStore } from '@/features/printing/printRun.store';
import { runProgress } from '@/features/printing/printRun';

/** Live printer status shared by the header pill, the Queue tab, the mascot and the window title. */
export function usePrinterStatus() {
  const queuePrinterName = useWorkspace((w) => w.queuePrinterName);
  const { printQueue, error, runStatus, runError } = useStore(queueStore);
  const run = useStore(runStore, (s) => s.current);
  const sendingLabel = useStore(outputStore, (s) => s.sendingLabel);
  const progress = runProgress(run);
  let pill: PrinterPill | null = printerPill(
    progress && run ? run.printer : queuePrinterName,
    printQueue,
    error,
    sendingLabel,
    progress
  );
  if (run && progress) {
    if (runError?.runId === run.id) {
      pill = {
        tone: 'error',
        name: run.printerLabel,
        status: runError.removed ? 'Queue removed' : 'Queue unavailable',
      };
    } else if (runStatus?.state === 'stopped' || run.sheets.some((s) => s.state === 'stopped')) {
      pill = { tone: 'error', name: run.printerLabel, status: 'Stopped' };
    } else if (run.cancelRequested) {
      pill = { tone: 'warning', name: run.printerLabel, status: 'Awaiting cancellation' };
    }
  }
  return {
    pill,
    activeJobs: printQueue?.jobs.length ?? 0,
    queueError: progress && runError?.runId === run?.id ? (runError?.message ?? error) : error,
    sendingLabel,
  };
}
