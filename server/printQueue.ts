import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { JobState, PrinterStatus, QueueJob } from '../src/shared/types';
import { applyReachability, isPrinterReachable } from './printerReachability';

const run = promisify(execFile);
const C_LOCALE = { ...process.env, LANG: 'C', LC_ALL: 'C' };
/** cupsd's local socket; TCP port 631 is only open on demand on macOS. */
const CUPS_SOCKET = encodeURIComponent(
  fs.existsSync('/private/var/run/cupsd') ? '/private/var/run/cupsd' : '/var/run/cups/cups.sock'
);

/** Both job requests must ask for the same fields, since `toJob` reads them. */
const JOB_ATTRIBUTES =
  'job-id,job-name,job-state,job-state-reasons,job-media-sheets-completed,time-at-creation,time-at-processing,time-at-completed';

/** One ipptool request file: the shared IPP header and status check around `attrs`. */
function ippTest(name: string, operation: string, attrs: string[]): string {
  return [
    '{',
    `  NAME "${name}"`,
    `  OPERATION ${operation}`,
    '  GROUP operation-attributes-tag',
    '  ATTR charset attributes-charset utf-8',
    '  ATTR language attributes-natural-language en',
    '  ATTR uri printer-uri $uri',
    ...attrs.map((attr) => `  ${attr}`),
    '  STATUS successful-ok',
    '}',
  ].join('\n');
}

/** IPP requests run through Apple's bundled `ipptool`; written once to a temp dir. */
const TESTS = {
  printer: ippTest('printer', 'Get-Printer-Attributes', [
    'ATTR keyword requested-attributes printer-state,printer-state-message,printer-state-reasons,printer-info,printer-is-accepting-jobs,marker-names,marker-levels,marker-colors',
  ]),
  jobs: ippTest('jobs', 'Get-Jobs', [
    'ATTR keyword which-jobs not-completed',
    `ATTR keyword requested-attributes ${JOB_ATTRIBUTES}`,
  ]),
  completed: ippTest('completed', 'Get-Jobs', [
    'ATTR keyword which-jobs completed',
    `ATTR keyword requested-attributes ${JOB_ATTRIBUTES}`,
  ]),
  job: ippTest('job', 'Get-Job-Attributes', [
    'ATTR integer job-id $job',
    `ATTR keyword requested-attributes ${JOB_ATTRIBUTES}`,
  ]),
};

let testDir: Promise<string> | null = null;

async function createTestDir(): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pokeprint-ipp-'));
  await Promise.all(
    Object.entries(TESTS).map(([name, body]) => fs.promises.writeFile(path.join(dir, `${name}.test`), body))
  );
  return dir;
}

/**
 * The temp dir holding the request files. macOS clears old temp files, so they are checked on every
 * use and written again when gone; a failed attempt is not cached.
 */
async function getTestDir(): Promise<string> {
  if (testDir) {
    try {
      const dir = await testDir;
      await Promise.all(Object.keys(TESTS).map((name) => fs.promises.access(path.join(dir, `${name}.test`))));
      return dir;
    } catch {
      testDir = null;
    }
  }
  const attempt = createTestDir();
  testDir = attempt;
  attempt.catch(() => {
    if (testDir === attempt) testDir = null;
  });
  return attempt;
}

type Attrs = Record<string, string>;

/** Parses `ipptool -tv` output into attribute groups (one per job, or one for a printer). */
function parseIppResponse(output: string, groupStart: string | null): Attrs[] {
  const lines = output.split('\n');
  const start = lines.findIndex((l) => /\[(PASS|FAIL)\]\s*$/.test(l));
  if (start < 0) return [];
  const groups: Attrs[] = [];
  let current: Attrs | null = null;
  for (const line of lines.slice(start + 1)) {
    const match = line.match(/^\s+([a-z][\w-]*) \(([^)]+)\) = ?(.*)$/);
    if (!match) continue;
    const [, name, , value] = match;
    if (name === 'status-code' || name.startsWith('attributes-')) continue;
    if (!current || (groupStart && name === groupStart && name in current)) {
      current = {};
      groups.push(current);
    }
    current[name] = value.trim();
  }
  return groups;
}

async function ipp(printer: string, test: keyof typeof TESTS, jobId?: number): Promise<string> {
  const dir = await getTestDir();
  const args = ['-tv', '-T', '8'];
  // The `job` test reads the job id from the $job variable.
  if (jobId !== undefined) args.push('-d', `job=${jobId}`);
  args.push(`ipp://${CUPS_SOCKET}/printers/${encodeURIComponent(printer)}`, path.join(dir, `${test}.test`));
  try {
    const { stdout } = await run('ipptool', args, { env: C_LOCALE, timeout: 15_000 });
    return stdout;
  } catch (err) {
    const stdout = (err as { stdout?: string }).stdout ?? '';
    if (/\[(PASS|FAIL)\]\s*$/m.test(stdout)) return stdout;
    const stderr = (err as { stderr?: string }).stderr?.trim();
    throw new Error(stderr || (err instanceof Error ? err.message : 'Could not query CUPS'));
  }
}

const list = (value: string | undefined) =>
  value
    ? value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
    : [];

/** IPP times are Unix seconds; unset ones read "no-value". */
function unixTime(value: string | undefined): number | null {
  const n = Number(value);
  return value && Number.isFinite(n) && n > 0 ? n : null;
}

function toJob(a: Attrs): QueueJob {
  return {
    id: Number(a['job-id']),
    name: a['job-name'] ?? '',
    state: (a['job-state'] ?? 'pending') as JobState,
    reasons: list(a['job-state-reasons']).filter((r) => r !== 'none'),
    sheetsCompleted: a['job-media-sheets-completed'] ? Number(a['job-media-sheets-completed']) : null,
    createdAt: unixTime(a['time-at-creation']),
    processingAt: unixTime(a['time-at-processing']),
    completedAt: unixTime(a['time-at-completed']),
  };
}

function parseIppJobs(output: string): QueueJob[] {
  return parseIppResponse(output, 'job-id')
    .filter((attributes) => attributes['job-id'])
    .map(toJob);
}

export async function getPrinterStatus(printer: string): Promise<PrinterStatus> {
  const [raw, reachable] = await Promise.all([ipp(printer, 'printer'), isPrinterReachable(printer)]);
  const [a = {}] = parseIppResponse(raw, null);
  if (!a['printer-state'] && /\[FAIL\]\s*$/m.test(raw)) {
    const code = raw.match(/status-code\s*=\s*([^\n(]+)/)?.[1]?.trim();
    throw new Error(code ? `Printer error: ${code}` : 'Printer did not respond');
  }
  const names = list(a['marker-names']);
  const levels = list(a['marker-levels']).map(Number);
  const colors = list(a['marker-colors']);
  const state = a['printer-state'];
  // CUPS can't tell asleep from switched off; a printer that doesn't answer at all is off.
  const reasons = applyReachability(
    list(a['printer-state-reasons']).filter((r) => r !== 'none'),
    reachable
  );
  return {
    name: printer,
    displayName: a['printer-info'] || printer.replace(/_/g, ' '),
    state: state === 'idle' || state === 'processing' || state === 'stopped' ? state : 'unknown',
    message: a['printer-state-message'] ?? '',
    reasons,
    acceptingJobs: a['printer-is-accepting-jobs'] !== 'false',
    ink: names.map((name, i) => ({
      name,
      // IPP uses negative values (-1, -2, -3) for unknown or non-empty supply levels.
      level: Number.isFinite(levels[i]) && levels[i] >= 0 ? Math.min(100, levels[i]) : -1,
      color: /^#[0-9a-f]{6}$/i.test(colors[i] ?? '') ? colors[i] : null,
    })),
  };
}

export async function getActiveJobs(printer: string): Promise<QueueJob[]> {
  return parseIppJobs(await ipp(printer, 'jobs'));
}

/**
 * Throws when an ipptool answer is a real failure. A [FAIL] that only means "no such job" or
 * "no jobs" (client-error-not-found) is an answer, not a failure.
 */
export function assertAnswered(raw: string): void {
  // ipptool echoes the request (which names a job-id) before the [PASS]/[FAIL] line; only the answer counts.
  const result = /\[(PASS|FAIL)\]\s*$/m.exec(raw);
  if (!result || result[1] === 'PASS') return;
  const answer = raw.slice(result.index);
  if (/^\s+job-id \(/m.test(answer)) return;
  const code = answer.match(/status-code\s*=\s*([^\n(]+)/)?.[1]?.trim();
  if (code && /^(successful-ok|client-error-not-found)$/.test(code)) return;
  throw new Error(code ? `Printer error: ${code}` : 'Printer did not respond');
}

/** Finished jobs (completed, canceled or aborted) CUPS still remembers for this printer, in one request. */
export async function getCompletedJobs(printer: string): Promise<QueueJob[]> {
  const raw = await ipp(printer, 'completed');
  assertAnswered(raw);
  return parseIppJobs(raw);
}

/** One job, or null when CUPS no longer knows it; throws when the lookup itself failed. */
export async function getJob(printer: string, jobId: number): Promise<QueueJob | null> {
  const raw = await ipp(printer, 'job', jobId);
  assertAnswered(raw);
  const [a] = parseIppResponse(raw, null);
  return a?.['job-id'] ? toJob(a) : null;
}

export async function cancelJob(jobId: number): Promise<void> {
  await run('cancel', [String(jobId)], { env: C_LOCALE, timeout: 10_000 });
}

/** Holds a waiting job back from the printer, or lets it go again. */
export async function holdJob(jobId: number, hold: boolean): Promise<void> {
  await run('lp', ['-i', String(jobId), '-H', hold ? 'hold' : 'resume'], { env: C_LOCALE, timeout: 10_000 });
}

/**
 * Opens the printer's macOS queue window. macOS only creates that window the first
 * time it is opened from System Settings, so fall back to Printers & Scanners.
 */
export async function openPrinterQueue(
  displayName: string,
  printer: string,
  fallback: 'settings' | 'none',
  dryRun = false
): Promise<{ opened: 'queue' | 'settings' | 'none'; target: string | null }> {
  if (process.platform !== 'darwin') return { opened: 'none', target: null };
  const dir = path.join(os.homedir(), 'Library', 'Printers');
  let apps: string[] = [];
  try {
    apps = (await fs.promises.readdir(dir)).filter((f) => f.endsWith('.app'));
  } catch {
    // No queue windows created yet.
  }
  const wanted = [displayName, printer.replace(/_/g, ' '), printer].map((n) => n.toLowerCase());
  const app = apps.find((f) => wanted.includes(f.slice(0, -4).toLowerCase()));
  if (!app && fallback !== 'settings') return { opened: 'none', target: null };

  const target = app ? path.join(dir, app) : 'x-apple.systempreferences:com.apple.Print-Scan-Settings.extension';
  if (!dryRun) await run('open', [target], { timeout: 10_000 });
  return { opened: app ? 'queue' : 'settings', target };
}
