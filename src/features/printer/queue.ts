import type { PrinterStatus, PrintQueue } from '@/shared/types';
import { printerDisplayName } from './printer';

export type Tone = 'ready' | 'printing' | 'warning' | 'error' | 'unknown';

/** Status-dot colour for each printer tone. */
export const TONE_DOT: Record<Tone, string> = {
  ready: 'bg-emerald-500',
  printing: 'bg-sky-500 animate-pulse',
  warning: 'bg-amber-500',
  error: 'bg-red-500',
  unknown: 'bg-muted-foreground',
};

/** Ink at or below 10% is critical and at or below 20% is low; -1 means unknown. */
export function inkAlert(level: number): 'critical' | 'low' | null {
  if (level < 0) return null;
  if (level <= 10) return 'critical';
  if (level <= 20) return 'low';
  return null;
}

const JOB_NAMES: Record<string, string> = {
  'pokemon-cards-fronts': 'Fronts',
  'pokemon-cards-backs': 'Backs',
  'pokemon-cards-test-front': 'Test front',
  'pokemon-cards-test-back': 'Test back',
};

/** "Fronts", or "Fronts · sheet 2" for one sheet of a run. */
export function jobLabel(name: string, id: number): string {
  const match = name.match(/^(.*)-sheet-(\d+)$/);
  const base = match ? match[1] : name;
  const sheet = match?.[2];
  const label = JOB_NAMES[base] ?? (base || `Job ${id}`);
  return sheet ? `${label} · sheet ${sheet}` : label;
}

/** Compact tank label (e.g. "PGBK", "BK", "C", "M", "Y") shown beneath ink bars. */
export function inkShortLabel(name: string): string {
  const n = name.toLowerCase();
  if (n.includes('pgbk') || (n.includes('pigment') && n.includes('black'))) return 'PGBK';
  if (n.includes('photo') && n.includes('black')) return 'PBK';
  if (n.includes('photo') && n.includes('blue')) return 'PB';
  if (n.includes('light') && n.includes('cyan')) return 'LC';
  if (n.includes('light') && n.includes('magenta')) return 'LM';
  if (n.includes('black') || n === 'bk' || n === 'k') return 'BK';
  if (n.includes('cyan')) return 'C';
  if (n.includes('magenta')) return 'M';
  if (n.includes('yellow')) return 'Y';
  if (n.includes('gray') || n.includes('grey')) return 'GY';
  if (n.includes('red')) return 'R';
  if (n.includes('green')) return 'G';
  if (n.includes('blue')) return 'B';
  return name.slice(0, 3).toUpperCase();
}

/** Pulls the numeric id out of `lp`'s "Printer_Name-42". */
export function parseJobId(jobId: string | null): number | null {
  const n = Number(jobId?.match(/-(\d+)$/)?.[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const REASON_TEXT: Record<string, string> = {
  'media-empty': 'Out of paper. Load paper and press OK on the printer.',
  'media-needed': 'The printer needs paper loaded.',
  'media-jam': 'Paper jam. Clear it on the printer.',
  'marker-supply-low': 'Ink is running low.',
  'marker-supply-empty': 'An ink cartridge is empty.',
  'toner-low': 'Ink is running low.',
  'toner-empty': 'An ink cartridge is empty.',
  'door-open': 'A cover is open.',
  'cover-open': 'A cover is open.',
  'input-tray-missing': 'The paper tray is missing.',
  offline: 'The printer is offline. Check that it is on and connected.',
  'offline-report': 'The printer is asleep or offline. It wakes up when a job arrives.',
  paused: 'Printing is paused on this Mac.',
  'connecting-to-device': 'Connecting to the printer…',
  'cups-waiting-for-job-completed': 'Finishing the last job…',
};

function reasonTone(reason: string): ReasonNote['tone'] {
  if (reason.endsWith('-error') || reason === 'media-jam' || reason === 'paused' || reason === 'offline')
    return 'error';
  if (reason.endsWith('-warning')) return 'warning';
  return 'unknown';
}

export interface ReasonNote {
  text: string;
  tone: 'error' | 'warning' | 'unknown';
}

/** Turns IPP state reasons (e.g. "media-empty-error") into plain sentences. */
export function describeReasons(reasons: string[], message: string): ReasonNote[] {
  const notes: ReasonNote[] = [];
  const seen = new Set<string>();
  for (const reason of reasons) {
    const base = reason.replace(/-(error|warning|report)$/, '');
    const text =
      REASON_TEXT[reason] ?? REASON_TEXT[base] ?? `${base.charAt(0).toUpperCase()}${base.slice(1).replace(/-/g, ' ')}.`;
    if (seen.has(text)) continue;
    seen.add(text);
    notes.push({ text, tone: reasonTone(reason) });
  }
  if (message && !seen.has(message)) notes.push({ text: message, tone: 'unknown' });
  return notes;
}

export function statusSummary(status: PrinterStatus, jobCount: number): { text: string; tone: Tone } {
  if (status.state === 'stopped' || !status.acceptingJobs) return { text: 'Stopped', tone: 'error' };
  if (status.reasons.includes('offline') || status.reasons.includes('offline-error'))
    return { text: 'Offline', tone: 'error' };
  if (status.reasons.some((r) => reasonTone(r) === 'error')) return { text: 'Needs attention', tone: 'error' };
  if (status.state === 'processing' || jobCount > 0)
    return { text: jobCount > 1 ? `Printing · ${jobCount} jobs` : 'Printing', tone: 'printing' };
  if (status.reasons.includes('offline-report')) return { text: 'Ready · asleep', tone: 'ready' };
  if (status.state === 'idle') return { text: 'Ready', tone: 'ready' };
  return { text: 'Unknown', tone: 'unknown' };
}

export function queueSummary(queue: PrintQueue): { text: string; tone: Tone } {
  if (queue.jobs[0]?.state === 'processing-stopped') return { text: 'Job stopped', tone: 'error' };
  return statusSummary(queue.status, queue.jobs.length);
}

export interface PrinterPill {
  tone: Tone;
  /** Printer name, or null while something is being sent or printed. */
  name: string | null;
  status: string;
}

/** Progress of the print run being printed, for the header pill. */
interface RunProgress {
  label: string;
  done: number;
  total: number;
}

/** One-line printer status for the header: sending, printing with progress, low ink, or the queue state. */
export function printerPill(
  printerName: string | null,
  queue: PrintQueue | null,
  queueError: string | null,
  sendingLabel: string | null,
  run: RunProgress | null
): PrinterPill | null {
  if (!printerName) return null;
  if (run)
    return {
      tone: 'printing',
      name: null,
      status: `Printing ${run.label} ${Math.min(run.done + 1, run.total)}/${run.total}`,
    };
  if (sendingLabel) return { tone: 'printing', name: null, status: `Sending ${sendingLabel}` };
  if (queueError) return { tone: 'error', name: printerDisplayName(printerName), status: 'Unreachable' };
  if (!queue) return null;
  const active = queue.jobs[0];
  const summary = queueSummary(queue);
  if (active && summary.tone === 'printing') {
    const done = active.sheetsCompleted ?? 0;
    return {
      tone: 'printing',
      name: null,
      status: `Printing ${jobLabel(active.name, active.id)}${done > 0 ? ` · ${done} done` : ''}`,
    };
  }
  const lowInk = queue.status.ink.filter((i) => inkAlert(i.level) !== null);
  if (summary.tone === 'ready' && lowInk.length > 0) {
    return {
      tone: lowInk.some((i) => inkAlert(i.level) === 'critical') ? 'error' : 'warning',
      name: queue.status.displayName,
      status: 'Low ink',
    };
  }
  return { tone: summary.tone, name: queue.status.displayName, status: summary.text };
}
