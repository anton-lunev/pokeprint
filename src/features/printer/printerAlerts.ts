import { toast } from 'sonner';
import type { PrinterStatus } from '@/shared/types';
import { notify } from '@/features/printing/notify';
import { describeReasons } from './queue';

/** Printer problems worth interrupting for; others (e.g. "asleep") only show in the queue tab. */
const ALERT_REASONS = [
  'media-empty',
  'media-needed',
  'media-jam',
  'door-open',
  'cover-open',
  'input-tray-missing',
  'marker-supply-empty',
  'toner-empty',
  'marker-supply-low',
  'toner-low',
  'offline',
  'paused',
];

const base = (reason: string) => reason.replace(/-(error|warning|report)$/, '');

/** The alert-worthy reasons a status has, by their base name. */
function alertReasons(status: PrinterStatus): Map<string, string> {
  const found = new Map<string, string>();
  for (const reason of status.reasons) {
    const name = base(reason);
    // "-report" reasons are informational, e.g. the printer saying it is asleep.
    if (ALERT_REASONS.includes(name) && !reason.endsWith('-report')) found.set(name, reason);
  }
  return found;
}

/**
 * Tells the user when the printer runs into a new problem (out of paper, a jam, an empty tank, …):
 * a toast in the app, and a system notification when the app is in the background.
 */
export function alertOnNewReasons(previous: PrinterStatus | null, next: PrinterStatus): void {
  if (!previous || previous.name !== next.name) return;
  const before = alertReasons(previous);
  for (const [name, reason] of alertReasons(next)) {
    if (before.has(name)) continue;
    const [note] = describeReasons([reason], '');
    if (!note) continue;
    const isError = note.tone === 'error' || !name.endsWith('-low');
    if (isError) toast.error(next.displayName, { description: note.text, duration: 12_000 });
    else toast.warning(next.displayName, { description: note.text });
    notify(`${next.displayName}: ${isError ? 'needs attention' : 'heads up'}`, note.text);
  }
}
