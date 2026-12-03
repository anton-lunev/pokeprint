import { execFile } from 'node:child_process';
import net from 'node:net';
import { promisify } from 'node:util';

/**
 * CUPS only refreshes a printer's status while printing, and it reports `offline-report`
 * both for a printer that is asleep (it wakes when a job arrives) and one that is switched
 * off. A sleeping printer still answers on the network, so a quick connection attempt
 * tells the two apart.
 */

const run = promisify(execFile);

export type ProbeTarget = { kind: 'bonjour'; name: string; type: string } | { kind: 'tcp'; host: string; port: number };

const DEFAULT_PORTS: Record<string, number> = {
  ipp: 631,
  ipps: 631,
  http: 80,
  https: 443,
  socket: 9100,
  lpd: 515,
};

/** Where to look for the printer behind a CUPS device URI, or null when it can't be probed (USB, etc.). */
export function probeTarget(deviceUri: string): ProbeTarget | null {
  const bonjour = deviceUri.match(/^(?:dnssd|mdns):\/\/([^/?]+)/);
  if (bonjour) {
    let service: string;
    try {
      service = decodeURIComponent(bonjour[1]);
    } catch {
      return null;
    }
    const parts = service.match(/^(.+)\.(_[\w-]+\._tcp)\.local\.?$/);
    // DNS-SD escapes literal dots and backslashes in instance names (`\.`, `\\`).
    return parts ? { kind: 'bonjour', name: parts[1].replace(/\\(.)/g, '$1'), type: parts[2] } : null;
  }
  const network = deviceUri.match(/^([a-z]+):\/\/(?:[^@/]*@)?(\[[^\]]+\]|[^:/?]+)(?::(\d+))?/i);
  const scheme = network?.[1].toLowerCase();
  if (!network || !scheme || !(scheme in DEFAULT_PORTS)) return null;
  const host = network[2].replace(/^\[|\]$/g, '');
  // Link-local IPv6 needs an interface we can't reliably recover (CUPS writes `[v1.fe80::1+en0]`).
  if (/^(v1\.|fe80:)/i.test(host)) return null;
  return { kind: 'tcp', host, port: network[3] ? Number(network[3]) : DEFAULT_PORTS[scheme] };
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Resolves a Bonjour printer to its host and port, or null when it isn't advertised.
 * Throws when the lookup itself fails (ippfind missing, timed out, mDNS error), so that
 * counts as "unknown" rather than "switched off".
 */
async function resolveBonjour(name: string, type: string): Promise<{ host: string; port: number } | null> {
  try {
    const { stdout } = await run(
      'ippfind',
      [
        type,
        '--name',
        `^${escapeRegex(name)}$`,
        '-T',
        '2',
        '--exec',
        'echo',
        '{service_hostname}',
        '{service_port}',
        ';',
      ],
      { timeout: 6_000 }
    );
    const [host, port] = stdout.trim().split('\n')[0]?.split(' ') ?? [];
    return host && Number(port) > 0 ? { host, port: Number(port) } : null;
  } catch (err) {
    // ippfind exits with 1 when nothing matches; any other failure means we couldn't look.
    if ((err as { code?: unknown }).code === 1) return null;
    throw err;
  }
}

/** Whether anything answers at host:port. Exported for tests. */
export function canConnect(host: string, port: number, timeoutMs = 3_000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    // A refusal still means the device answered (port closed or busy), so it's switched on.
    socket.once('error', (err: NodeJS.ErrnoException) => done(err.code === 'ECONNREFUSED'));
  });
}

async function probe(target: ProbeTarget): Promise<boolean> {
  const address = target.kind === 'bonjour' ? await resolveBonjour(target.name, target.type) : target;
  return address !== null && (await canConnect(address.host, address.port));
}

async function deviceUri(printer: string): Promise<string | null> {
  try {
    const { stdout } = await run('lpstat', ['-v', printer], {
      env: { ...process.env, LANG: 'C', LC_ALL: 'C' },
      timeout: 5_000,
    });
    return stdout.match(/^device for [^:]+:\s*(\S+)/m)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Checks a reachable printer every 30 s, and one that seems off every 5 s so switching it on shows quickly. */
const RECHECK_MS = 30_000;
const RECHECK_OFFLINE_MS = 5_000;
/** Consecutive failed probes before the printer counts as off, so one dropped lookup doesn't flash "Offline". */
const MISSES_FOR_OFFLINE = 2;

interface Check {
  at: number;
  misses: number;
  reachable: boolean | null;
  pending: Promise<void> | null;
}

const checks = new Map<string, Check>();

/** One probe: true, false, or null when the printer can't be checked (USB, unknown URI, lookup error). */
async function check(printer: string): Promise<boolean | null> {
  const uri = await deviceUri(printer);
  const target = uri ? probeTarget(uri) : null;
  return target ? probe(target) : null;
}

/** Folds one probe result into the running state. Exported for tests. */
export function nextCheck(prev: Pick<Check, 'misses' | 'reachable'>, result: boolean | null) {
  if (result !== false) return { misses: 0, reachable: result };
  const misses = prev.misses + 1;
  return { misses, reachable: misses >= MISSES_FOR_OFFLINE ? false : prev.reachable };
}

async function refreshCheck(printer: string, entry: Check): Promise<void> {
  const probeOnce = () => check(printer).catch(() => null);
  let state = nextCheck(entry, await probeOnce());
  // On the first check, confirm a miss straight away instead of showing CUPS's stale status for a cycle.
  if (entry.at === 0 && state.misses === 1) state = nextCheck(state, await probeOnce());
  Object.assign(entry, state, { at: Date.now(), pending: null });
}

/**
 * Whether the printer answers on the network: true, false, or null when it can't be
 * checked. Answers from a cache refreshed in the background, so status polls stay fast;
 * only the very first check waits for the probe.
 */
export async function isPrinterReachable(printer: string): Promise<boolean | null> {
  let entry = checks.get(printer);
  if (!entry) {
    entry = { at: 0, misses: 0, reachable: null, pending: null };
    checks.set(printer, entry);
  }
  const interval = entry.misses > 0 ? RECHECK_OFFLINE_MS : RECHECK_MS;
  if (!entry.pending && Date.now() - entry.at > interval) {
    entry.pending = refreshCheck(printer, entry);
  }
  if (entry.at === 0 && entry.pending) await entry.pending;
  return entry.reachable;
}

/** Marks a printer that doesn't answer as offline, replacing CUPS's ambiguous "asleep or off" reason. */
export function applyReachability(reasons: string[], reachable: boolean | null): string[] {
  return reachable === false ? ['offline', ...reasons.filter((r) => !r.startsWith('offline'))] : reasons;
}
