import path from 'node:path';
import type { IncomingMessage } from 'node:http';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * True for requests made by the PokéPrint page itself. The custom header forces a
 * CORS preflight that other websites cannot pass, and the Host check blocks DNS
 * rebinding. Required on every request that changes something.
 */
export function isTrustedRequest(req: IncomingMessage): boolean {
  if (req.headers['x-pokeprint'] !== '1') return false;
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  if (!LOCAL_HOSTS.has(host)) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/**
 * True when the Host header names this local server exactly (`127.0.0.1:<port>` or `localhost:<port>`).
 * Anything else is a DNS-rebinding page or a stray client and gets no answer at all.
 */
export function isAllowedHost(host: string | undefined, port: number): boolean {
  if (!host) return false;
  const value = host.toLowerCase();
  return value === `127.0.0.1:${port}` || value === `localhost:${port}`;
}

/**
 * A bare file name: no directory parts, no NUL, and not "." or "..". Dots inside a name
 * ("Wow...png", "Mr..Mime.png") are fine; `resolveInside` still checks containment.
 */
export function isPlainFilename(name: string): boolean {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name !== '.' &&
    name !== '..' &&
    !/[/\\\0]/.test(name) &&
    path.basename(name) === name
  );
}

/** Resolves `name` inside `dir`, or null when it would land outside it. */
export function resolveInside(dir: string, name: string): string | null {
  const root = path.resolve(dir);
  const target = path.resolve(root, name);
  return target.startsWith(root + path.sep) ? target : null;
}
