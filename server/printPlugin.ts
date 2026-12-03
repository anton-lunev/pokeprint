import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin, ViteDevServer } from 'vite';
import type { PrinterInfo, PrintQueue, QueueJob } from '../src/shared/types';
import { parseJson, printerOptionsSchema } from '../src/shared/schemas';
import { attachApi, sendJson } from './http';
import { isTrustedRequest } from './security';
import {
  cancelJob,
  getActiveJobs,
  getCompletedJobs,
  getJob,
  getPrinterStatus,
  holdJob,
  openPrinterQueue,
} from './printQueue';
import { parsePrinterOptions } from './printerOptions';
import { readPrinterMargins } from './printerMargins';
import {
  SIM_PRINTER,
  simActiveJobs,
  simCancel,
  simCompletedJobs,
  simHold,
  simJob,
  simPrinterInfo,
  simSetReason,
  simStatus,
  simSubmit,
  simulatorEnabled,
} from './printSimulator';

const run = promisify(execFile);
const MAX_PDF_BYTES = 400 * 1024 * 1024;

/** Printer options the app is allowed to set; values are checked against what the printer reports. */
const ALLOWED_OPTIONS = ['PageSize', 'MediaType', 'cupsPrintQuality', 'InputSlot', 'ColorModel', 'Duplex'];

/**
 * Always applied: exact size, one side per sheet because the backs are fed by hand, and one page per
 * sheet so a printer default like "2-up" can never shrink or move the cards.
 */
export const FIXED_OPTIONS = ['print-scaling=none', 'sides=one-sided', 'number-up=1'];

/** Most watched job ids one queue request looks up. */
const MAX_WATCHED = 500;

const C_LOCALE = { ...process.env, LANG: 'C', LC_ALL: 'C' };

/** What a failed command printed on stderr, if anything. */
const stderrOf = (err: unknown) => (err as { stderr?: string }).stderr?.trim();

async function lpstat(args: string[]): Promise<string> {
  try {
    const { stdout } = await run('lpstat', args, { env: C_LOCALE, timeout: 10_000 });
    return stdout;
  } catch (err) {
    // lpstat exits non-zero when there are no printers or no default.
    return (err as { stdout?: string }).stdout ?? '';
  }
}

async function listPrinters(): Promise<PrinterInfo[]> {
  // The simulator stands in for every real printer, so a test session can never print for real.
  if (simulatorEnabled()) return [{ ...simPrinterInfo(), isDefault: true }];
  const [printersOut, defaultOut] = await Promise.all([lpstat(['-p']), lpstat(['-d'])]);
  const defaultName = defaultOut.match(/system default destination:\s*(\S+)/)?.[1] ?? null;

  const printers: PrinterInfo[] = [];
  for (const line of printersOut.split('\n')) {
    const match = line.match(/^printer\s+(\S+)\s+(?:is\s+)?(\w+)/);
    if (!match) continue;
    const [, name, state] = match;
    let options: PrinterInfo['options'] = {};
    try {
      const { stdout } = await run('lpoptions', ['-p', name, '-l'], {
        env: C_LOCALE,
        timeout: 10_000,
      });
      options = parsePrinterOptions(stdout);
    } catch {
      // Printer without a readable option list: still usable with defaults.
    }
    printers.push({ name, isDefault: name === defaultName, state, options, margins: await readPrinterMargins(name) });
  }
  return printers;
}

function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PDF is too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

let printerCache: { at: number; printers: PrinterInfo[] } | null = null;
let printersInFlight: Promise<PrinterInfo[]> | null = null;

/** Reads the printer list once for everyone asking at the same time (lpstat and lpoptions are slow-ish). */
function loadPrinters(): Promise<PrinterInfo[]> {
  printersInFlight ??= listPrinters()
    .then((printers) => {
      printerCache = { at: Date.now(), printers };
      return printers;
    })
    .finally(() => {
      printersInFlight = null;
    });
  return printersInFlight;
}

/** Looks a printer up by name; the list is cached briefly. */
async function findPrinter(name: string | null): Promise<PrinterInfo | undefined> {
  const printers =
    printerCache && Date.now() - printerCache.at <= 30_000 ? printerCache.printers : await loadPrinters();
  return printers.find((p) => p.name === name);
}

export async function handlePrintApi(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const { pathname } = url;

  if (pathname === '/api/print/printers' && req.method === 'GET') await listPrintersRoute(res);
  else if (pathname === '/api/print/job' && req.method === 'POST') await submitPrintJob(req, res, url);
  else if (pathname === '/api/print/queue' && req.method === 'GET') await getQueue(res, url);
  else if (pathname === '/api/print/cancel' && req.method === 'POST') await cancelJobRoute(req, res, url);
  else if (pathname === '/api/print/hold' && req.method === 'POST') await holdJobRoute(req, res, url);
  else if (pathname === '/api/print/simulate' && req.method === 'POST' && simulatorEnabled())
    simulateRoute(req, res, url);
  else if (pathname === '/api/print/open-queue' && req.method === 'POST') await openQueue(req, res, url);
  else return false;
  return true;
}

async function listPrintersRoute(res: ServerResponse): Promise<void> {
  try {
    sendJson(res, 200, { printers: await loadPrinters() });
  } catch (err) {
    sendJson(res, 200, {
      printers: [],
      error: err instanceof Error ? err.message : 'Could not list printers',
    });
  }
}

async function submitPrintJob(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!isTrustedRequest(req)) {
    sendJson(res, 403, { error: 'Print requests must come from the PokéPrint page' });
    return;
  }

  const printerName = url.searchParams.get('printer') ?? '';
  const title = (url.searchParams.get('title') ?? 'PokéPrint').slice(0, 120);
  const dryRun = url.searchParams.get('dryRun') === '1';
  const requested = parseJson(url.searchParams.get('options') ?? '{}', printerOptionsSchema);
  if (!requested) {
    sendJson(res, 400, { error: 'Invalid printer options' });
    return;
  }

  const printer = await findPrinter(printerName);
  if (!printer) {
    sendJson(res, 404, { error: `Printer "${printerName}" is not available` });
    return;
  }

  const options: string[] = [...FIXED_OPTIONS];
  for (const [key, value] of Object.entries(requested)) {
    if (!ALLOWED_OPTIONS.includes(key)) continue;
    if (!printer.options[key]?.values.includes(value)) {
      sendJson(res, 400, { error: `${printer.name} does not support ${key}=${value}` });
      return;
    }
    options.push(`${key}=${value}`);
  }
  // A job can be submitted already held, e.g. so a batch is released only once every sheet is queued.
  const held = url.searchParams.get('hold') === '1' || requested['job-hold-until'] === 'indefinite';
  if (held) options.push('job-hold-until=indefinite');

  let tmpDir: string | null = null;
  try {
    const pdf = await readBody(req, MAX_PDF_BYTES);
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
      sendJson(res, 400, { error: 'Body is not a PDF' });
      return;
    }
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pokeprint-'));
    const file = path.join(tmpDir, 'job.pdf');
    await fs.promises.writeFile(file, pdf);

    const args = ['-d', printer.name, '-t', title, '-n', '1'];
    for (const option of options) args.push('-o', option);
    args.push(file);

    if (dryRun) {
      sendJson(res, 200, { dryRun: true, command: ['lp', ...args.slice(0, -1), '<pdf>'] });
      return;
    }
    if (printer.name === SIM_PRINTER) {
      sendJson(res, 200, { jobId: simSubmit(title, pdf, held), printer: printer.name, options });
      return;
    }

    const { stdout } = await run('lp', args, { env: C_LOCALE, timeout: 60_000 });
    const jobId = stdout.match(/request id is (\S+)/)?.[1] ?? null;
    sendJson(res, 200, { jobId, printer: printer.name, options });
  } catch (err) {
    sendJson(res, 500, {
      error: stderrOf(err) || (err instanceof Error ? err.message : 'Printing failed'),
    });
  } finally {
    if (tmpDir) await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
}

/** Where a printer's queue lives: CUPS, or the simulator. */
const queueOf = (printer: string) =>
  printer === SIM_PRINTER
    ? {
        status: async () => simStatus(),
        active: async () => simActiveJobs(),
        completed: async () => simCompletedJobs(),
        job: async (id: number) => simJob(id),
        cancel: async (id: number) => simCancel(id),
        hold: async (id: number, hold: boolean) => simHold(id, hold),
      }
    : {
        status: () => getPrinterStatus(printer),
        active: () => getActiveJobs(printer),
        completed: () => getCompletedJobs(printer),
        job: (id: number) => getJob(printer, id),
        cancel: (id: number) => cancelJob(id),
        hold: (id: number, hold: boolean) => holdJob(id, hold),
      };

/** Watched job ids from `?watch=1,2,3`: positive integers, each once. */
export function parseWatchIds(value: string | null): number[] {
  const ids = (value ?? '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  return [...new Set(ids)].slice(0, MAX_WATCHED);
}

interface QueueSource {
  active: () => Promise<QueueJob[]>;
  completed: () => Promise<QueueJob[]>;
  job: (id: number) => Promise<QueueJob | null>;
}

/**
 * Finds the watched jobs: first among the active ones, then in one request for finished jobs. Only
 * if that request fails is each remaining job looked up on its own (a few at a time). Jobs that
 * could not be looked up are reported in `errors`, so the page does not mistake a failed lookup
 * for a job that is gone.
 */
export async function findWatchedJobs(
  source: QueueSource,
  active: QueueJob[],
  watch: number[]
): Promise<{ watched: QueueJob[]; errors: number[] }> {
  const found = new Map<number, QueueJob>();
  for (const job of active) if (watch.includes(job.id)) found.set(job.id, job);
  const missing = watch.filter((id) => !found.has(id));
  let completed: QueueJob[] | undefined;
  if (missing.length > 0) {
    try {
      completed = await source.completed();
    } catch {
      // A failed history request can still be recovered with individual lookups.
    }
  }

  const errors: number[] = [];
  if (completed) {
    for (const job of completed) if (missing.includes(job.id) && !found.has(job.id)) found.set(job.id, job);
  } else {
    const batchSize = 8;
    for (let offset = 0; offset < missing.length; offset += batchSize) {
      await Promise.all(
        missing.slice(offset, offset + batchSize).map(async (id) => {
          try {
            const job = await source.job(id);
            if (job) found.set(id, job);
          } catch {
            errors.push(id);
          }
        })
      );
    }
  }
  return {
    watched: watch.flatMap((id) => found.get(id) ?? []),
    errors: errors.sort((a, b) => a - b),
  };
}

async function getQueue(res: ServerResponse, url: URL): Promise<void> {
  const printer = await findPrinter(url.searchParams.get('printer'));
  if (!printer) {
    sendJson(res, 404, { error: 'Unknown printer' });
    return;
  }
  const watch = parseWatchIds(url.searchParams.get('watch'));
  const queue = queueOf(printer.name);
  try {
    const [status, jobs] = await Promise.all([queue.status(), queue.active()]);
    const { watched, errors } = await findWatchedJobs(queue, jobs, watch);
    const body: PrintQueue = { status, jobs, watched };
    if (errors.length > 0) body.watchErrors = errors;
    sendJson(res, 200, body);
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'Could not read the queue' });
  }
}

/** Checks a job request and returns the printer and job, or answers with an error. */
async function jobTarget(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL
): Promise<{ printer: PrinterInfo; jobId: number } | null> {
  if (!isTrustedRequest(req)) {
    sendJson(res, 403, { error: 'Requests must come from the PokéPrint page' });
    return null;
  }
  const printer = await findPrinter(url.searchParams.get('printer'));
  const jobId = Number(url.searchParams.get('job'));
  if (!printer || !Number.isInteger(jobId)) {
    sendJson(res, 400, { error: 'Unknown printer or job' });
    return null;
  }
  return { printer, jobId };
}

async function cancelJobRoute(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const target = await jobTarget(req, res, url);
  if (!target) return;
  const queue = queueOf(target.printer.name);
  // Only cancel jobs that really are waiting on this printer.
  try {
    const active = await queue.active();
    if (!active.some((j) => j.id === target.jobId)) {
      sendJson(res, 200, { ok: true, alreadyGone: true });
      return;
    }
    if (url.searchParams.get('dryRun') !== '1') await queue.cancel(target.jobId);
    sendJson(res, 200, { ok: true });
  } catch (err) {
    sendJson(res, 500, { error: stderrOf(err) || 'Could not cancel the job' });
  }
}

/** Holds a waiting job (`action=hold`) or releases it (`action=resume`). */
async function holdJobRoute(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const target = await jobTarget(req, res, url);
  if (!target) return;
  const hold = url.searchParams.get('action') !== 'resume';
  const queue = queueOf(target.printer.name);
  try {
    const job = (await queue.active()).find((j) => j.id === target.jobId);
    // Only jobs that have not reached the printer can be held back.
    if (!job || (hold ? job.state !== 'pending' : job.state !== 'pending-held')) {
      sendJson(res, 200, { ok: true, skipped: true });
      return;
    }
    if (url.searchParams.get('dryRun') !== '1') await queue.hold(target.jobId, hold);
    sendJson(res, 200, { ok: true });
  } catch (err) {
    sendJson(res, 500, { error: stderrOf(err) || `Could not ${hold ? 'pause' : 'resume'} the job` });
  }
}

/** Simulator only: switches a printer problem such as "media-empty-error" on or off. */
function simulateRoute(req: IncomingMessage, res: ServerResponse, url: URL): void {
  const reason = url.searchParams.get('reason') ?? '';
  if (!isTrustedRequest(req) || !/^[a-z-]{1,60}$/.test(reason)) {
    sendJson(res, 400, { error: 'Bad request' });
    return;
  }
  simSetReason(reason, url.searchParams.get('on') !== '0');
  sendJson(res, 200, { ok: true });
}

async function openQueue(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!isTrustedRequest(req)) {
    sendJson(res, 403, { error: 'Requests must come from the PokéPrint page' });
    return;
  }
  const printer = await findPrinter(url.searchParams.get('printer'));
  if (!printer) {
    sendJson(res, 404, { error: 'Unknown printer' });
    return;
  }
  if (printer.name === SIM_PRINTER) {
    sendJson(res, 200, { opened: 'none', target: null });
    return;
  }
  try {
    const status = await getPrinterStatus(printer.name);
    const fallback = url.searchParams.get('fallback') === 'none' ? 'none' : 'settings';
    const dryRun = url.searchParams.get('dryRun') === '1';
    sendJson(res, 200, await openPrinterQueue(status.displayName, printer.name, fallback, dryRun));
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'Could not open the queue' });
  }
}

/** Lets the page print straight to a CUPS printer (macOS/Linux) without the browser dialog. */
export function printApiPlugin(): Plugin {
  const configurePrintApi = (server: Pick<ViteDevServer, 'middlewares'>) => {
    attachApi(server.middlewares, '/api/print/', handlePrintApi, 'Print API error');
  };
  return {
    name: 'pokeprint-print-api',
    configureServer: configurePrintApi,
    configurePreviewServer: configurePrintApi,
  };
}
