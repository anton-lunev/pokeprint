import type { PrinterInfo, PrintQueue } from '@/shared/types';
import { jsonOrThrow } from '@/shared/api';

// Serializes page submission and queue controls, including Cancel from the queue panel.
let printerOperations: Promise<unknown> = Promise.resolve();

export function withPrinterOperation<T>(operation: () => Promise<T>): Promise<T> {
  const result = printerOperations.then(operation);
  printerOperations = result.catch(() => {});
  return result;
}

export async function fetchPrinters(): Promise<PrinterInfo[]> {
  const res = await fetch('/api/print/printers');
  return (await jsonOrThrow(res, 'Failed to list printers')).printers as PrinterInfo[];
}

export interface PrintJobRequest {
  printer: string;
  title: string;
  options: Record<string, string>;
  hold?: boolean;
}

/** Sends a PDF straight to a printer through the local server; returns the job id. */
export async function sendPrintJob(pdf: Blob, job: PrintJobRequest): Promise<string | null> {
  const params = new URLSearchParams({
    printer: job.printer,
    title: job.title,
    options: JSON.stringify(job.options),
  });
  if (job.hold) params.set('hold', '1');
  const res = await fetch(`/api/print/job?${params}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/pdf', 'X-PokePrint': '1' },
    body: pdf,
  });
  const data = await jsonOrThrow(res, 'Printing failed');
  return data?.jobId ?? null;
}

export class PrintQueueError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export async function fetchPrintQueue(printer: string, watch: number[]): Promise<PrintQueue> {
  const params = new URLSearchParams({ printer, watch: watch.join(',') });
  const res = await fetch(`/api/print/queue?${params}`);
  try {
    return (await jsonOrThrow(res, 'Could not read the queue')) as PrintQueue;
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new PrintQueueError(error.message, res.status);
  }
}

export async function cancelPrintJob(printer: string, jobId: number): Promise<void> {
  const params = new URLSearchParams({ printer, job: String(jobId) });
  const res = await fetch(`/api/print/cancel?${params}`, {
    method: 'POST',
    headers: { 'X-PokePrint': '1' },
  });
  await jsonOrThrow(res, 'Could not cancel the job');
}

/** Holds a waiting job back from the printer, or lets it go again. */
export async function holdPrintJob(printer: string, jobId: number, hold: boolean): Promise<void> {
  const params = new URLSearchParams({ printer, job: String(jobId), action: hold ? 'hold' : 'resume' });
  const res = await fetch(`/api/print/hold?${params}`, {
    method: 'POST',
    headers: { 'X-PokePrint': '1' },
  });
  await jsonOrThrow(res, hold ? 'Could not pause' : 'Could not resume');
}

export type QueueWindowResult = 'queue' | 'settings' | 'none';

/** Opens the printer's macOS queue window (or Printers & Scanners the first time). */
export async function openPrinterQueueWindow(
  printer: string,
  fallback: 'settings' | 'none'
): Promise<QueueWindowResult> {
  const params = new URLSearchParams({ printer, fallback });
  const res = await fetch(`/api/print/open-queue?${params}`, {
    method: 'POST',
    headers: { 'X-PokePrint': '1' },
  });
  const data = await jsonOrThrow(res, 'Could not open the queue');
  return data.opened as QueueWindowResult;
}
