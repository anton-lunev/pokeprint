import type { PrinterInfo, PrinterStatus, QueueJob } from '../src/shared/types';
import { parsePrinterOptions } from './printerOptions';

/**
 * A pretend printer for development and testing (`POKEPRINT_SIMULATE_PRINTER=1`). It accepts jobs,
 * "prints" each sheet in a few seconds, uses up ink and can be made to run out of paper, so the
 * live print view can be tried without wasting paper. Nothing here touches CUPS.
 */
export const SIM_PRINTER = 'PokePrint_Simulator';

export function simulatorEnabled(): boolean {
  return process.env.POKEPRINT_SIMULATE_PRINTER === '1';
}

const SECONDS_PER_SHEET = Math.max(1, Number(process.env.POKEPRINT_SIM_SECONDS) || 8);

/** The same choices and margins the Canon TS8100 reports, so the app behaves as it would there. */
const OPTIONS = parsePrinterOptions(
  [
    'ColorModel/Color Mode: Gray *RGB',
    'cupsPrintQuality/Quality: *Normal High',
    'Duplex/2-Sided Printing: None *DuplexNoTumble DuplexTumble',
    'PageSize/Media Size: 4x6 4x6.Fullbleed 5x7 5x7.Fullbleed A4 A4.Fullbleed *Letter Letter.Fullbleed',
    'MediaType/MediaType: stationery photographic envelope disc *any',
    'InputSlot/Media Source: auto main rear disc',
  ].join('\n')
);
const MARGINS = {
  '4x6': { top: 5, right: 3.4, bottom: 5, left: 3.4 },
  '5x7': { top: 5, right: 3.4, bottom: 5, left: 3.4 },
  A4: { top: 5, right: 3.4, bottom: 5, left: 3.4 },
  Letter: { top: 5, right: 6.4, bottom: 5, left: 6.4 },
};

interface SimJob {
  id: number;
  name: string;
  sheets: number;
  state: QueueJob['state'];
  remainingMs: number;
  createdAt: number;
  processingAt: number | null;
  completedAt: number | null;
}

const ink = [
  { name: 'Cyan', level: 60, color: '#00CFFF' },
  { name: 'Black(BK)', level: 80, color: '#000000' },
  { name: 'Photo Blue', level: 90, color: '#9678D3' },
  { name: 'Yellow', level: 24, color: '#FFDA00' },
  { name: 'Black(PGBK)', level: 30, color: '#000000' },
  { name: 'Magenta', level: 40, color: '#F200FF' },
];
/** Rough ink used per sheet, in percent of each tank. */
const INK_PER_SHEET = [0.8, 0.5, 0.3, 0.9, 0, 0.8];

let jobs: SimJob[] = [];
let nextId = 900;
const reasons = new Set<string>();
let lastTick = Date.now();

const now = () => Math.floor(Date.now() / 1000);
const blocked = () => [...reasons].some((r) => r.endsWith('-error'));

/** Moves the pretend printer on by the real time that passed since it was last asked. */
function tick(): void {
  const t = Date.now();
  let budget = blocked() ? 0 : t - lastTick;
  lastTick = t;
  for (const job of jobs) {
    if (job.state !== 'pending' && job.state !== 'processing') continue;
    if (job.state === 'pending') {
      if (blocked()) break;
      job.state = 'processing';
      job.processingAt = now();
    }
    const used = Math.min(budget, job.remainingMs);
    job.remainingMs -= used;
    budget -= used;
    if (job.remainingMs > 0) break;
    job.state = 'completed';
    job.completedAt = now();
    ink.forEach((tank, i) => (tank.level = Math.max(0, tank.level - INK_PER_SHEET[i] * job.sheets)));
  }
  // Keep finished jobs a while, like CUPS does.
  jobs = jobs.filter((j) => j.completedAt === null || now() - j.completedAt < 600);
}

function toJob(job: SimJob): QueueJob {
  const totalMs = job.sheets * SECONDS_PER_SHEET * 1000;
  return {
    id: job.id,
    name: job.name,
    state: job.state,
    reasons: job.state === 'processing' && blocked() ? ['job-printing'] : [],
    sheetsCompleted: Math.floor((totalMs - job.remainingMs) / (SECONDS_PER_SHEET * 1000)),
    createdAt: job.createdAt,
    processingAt: job.processingAt,
    completedAt: job.completedAt,
  };
}

export function simPrinterInfo(): PrinterInfo {
  return { name: SIM_PRINTER, isDefault: false, state: 'idle', options: OPTIONS, margins: MARGINS };
}

/** Counts the pages of a PDF closely enough for the simulator. */
function countPages(pdf: Buffer): number {
  const matches = pdf.toString('latin1').match(/\/Type\s*\/Page(?![a-z])/g);
  return Math.max(1, matches?.length ?? 1);
}

export function simSubmit(name: string, pdf: Buffer, held = false): string {
  tick();
  const sheets = countPages(pdf);
  const id = ++nextId;
  jobs.push({
    id,
    name,
    sheets,
    state: held ? 'pending-held' : 'pending',
    remainingMs: sheets * SECONDS_PER_SHEET * 1000,
    createdAt: now(),
    processingAt: null,
    completedAt: null,
  });
  return `${SIM_PRINTER}-${id}`;
}

export function simStatus(): PrinterStatus {
  tick();
  const busy = jobs.some((j) => j.state === 'processing');
  return {
    name: SIM_PRINTER,
    displayName: 'PokéPrint Simulator',
    state: busy ? 'processing' : 'idle',
    message: '',
    reasons: [...reasons],
    acceptingJobs: true,
    ink: ink.map((tank) => ({ name: tank.name, level: Math.round(tank.level), color: tank.color })),
  };
}

export function simActiveJobs(): QueueJob[] {
  tick();
  return jobs.filter((j) => j.completedAt === null && j.state !== 'canceled').map(toJob);
}

/** Finished jobs (completed or canceled) still remembered, like CUPS's job history. */
export function simCompletedJobs(): QueueJob[] {
  tick();
  return jobs.filter((j) => j.completedAt !== null).map(toJob);
}

export function simJob(id: number): QueueJob | null {
  tick();
  const job = jobs.find((j) => j.id === id);
  return job ? toJob(job) : null;
}

export function simCancel(id: number): void {
  tick();
  const job = jobs.find((j) => j.id === id);
  if (!job || job.completedAt !== null) return;
  job.state = 'canceled';
  job.completedAt = now();
}

export function simHold(id: number, hold: boolean): void {
  tick();
  const job = jobs.find((j) => j.id === id);
  if (!job) return;
  if (hold && job.state === 'pending') job.state = 'pending-held';
  if (!hold && job.state === 'pending-held') job.state = 'pending';
}

/** Turns a printer problem on or off, e.g. "media-empty-error" (dev only). */
export function simSetReason(reason: string, on: boolean): void {
  tick();
  if (on) reasons.add(reason);
  else reasons.delete(reason);
}
