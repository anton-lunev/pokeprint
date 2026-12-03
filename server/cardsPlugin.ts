import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import type { CardAsset, PrintHistory } from '../src/shared/types';
import { parseJson, printHistorySchema, renameRequestSchema } from '../src/shared/schemas';
import { applyHistoryOps, historyOpsRequestSchema } from '../src/features/history/historyOps';
import { attachApi, sendJson } from './http';
import { isPlainFilename, isTrustedRequest, resolveInside } from './security';

/** Card image types the API accepts, with the Content-Type each is served as. */
const IMAGE_MIME_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
]);
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_HISTORY_BYTES = 2 * 1024 * 1024;
/**
 * Longest file name (UTF-8 bytes, extension included) taken from an upload or rename. File systems
 * allow 255; the rest is room for a " (123)" suffix, so a long name never fails with ENAMETOOLONG.
 */
export const MAX_NAME_BYTES = 200;
/** Which cards have been printed, kept next to the images so it travels with them. */
const HISTORY_FILENAME = '.print-history.json';
/**
 * Sky backdrops the user added, one folder per mode inside the cards folder: Backdrops/Light and
 * Backdrops/Dark. Images dropped there by hand show up too.
 */
const BACKDROPS_DIRNAME = 'Backdrops';
export const BACKDROP_MODE_DIRS = { light: 'Light', dark: 'Dark' } as const;
export type BackdropMode = keyof typeof BACKDROP_MODE_DIRS;
/** Sent by the page with the folder it believes it is looking at; a mismatch is refused (409). */
const FOLDER_HEADER = 'x-pokeprint-folder';

function formatCardDisplayName(filename: string): string {
  const stem = filename.replace(/\.[^.]+$/, '');
  return stem.replace(/_\s+/g, ': ').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

export function isBackFilename(filename: string): boolean {
  return /^back\.(png|jpe?g|webp)$/i.test(filename);
}

/** True for a visible card image file name (what the folder listing shows and the app may trash). */
export function isCardImageFilename(filename: string): boolean {
  return (
    isPlainFilename(filename) && !filename.startsWith('.') && IMAGE_MIME_TYPES.has(path.extname(filename).toLowerCase())
  );
}

/** How two names compare on disk: macOS folds case and treats NFC/NFD spellings (é vs e + ◌́) alike. */
export const nameKey = (name: string) => name.normalize('NFC').toLowerCase();

function toMeta(filename: string, stat: fs.Stats): CardAsset {
  return {
    id: filename,
    filename,
    displayName: formatCardDisplayName(filename),
    url: `/api/cards/file/${encodeURIComponent(filename)}`,
    sizeBytes: stat.size,
    mtimeMs: stat.mtimeMs,
    source: 'disk',
  };
}

/** Cuts `text` to at most `maxBytes` of UTF-8 without splitting a character. */
function truncateUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text) <= maxBytes) return text;
  let out = '';
  let bytes = 0;
  for (const ch of text) {
    const size = Buffer.byteLength(ch);
    if (bytes + size > maxBytes) break;
    out += ch;
    bytes += size;
  }
  return out;
}

export function sanitizeUploadFilename(rawName: string): string | null {
  const trimmed = rawName.trim();
  if (!trimmed) return null;

  // Keep Unicode characters like ’; drop any directory part and replace path-reserved characters and NUL.
  const base = trimmed.replace(/^.*[/\\]/, '');
  const cleaned = base
    .normalize('NFC')
    .replace(/[/\\:\0<>|"?*]/g, '-')
    .replace(/^\.+/, '')
    .trim();

  if (!cleaned) return null;
  const ext = path.extname(cleaned);
  if (!IMAGE_MIME_TYPES.has(ext.toLowerCase())) return null;
  const stem = truncateUtf8(cleaned.slice(0, -ext.length), MAX_NAME_BYTES - Buffer.byteLength(ext)).trim();
  return stem ? `${stem}${ext}` : null;
}

/** `desired`, then "name (2).ext", "name (3).ext", … */
function* nameVariants(desired: string): Generator<string> {
  const ext = path.extname(desired);
  const stem = desired.slice(0, desired.length - ext.length);
  yield desired;
  for (let n = 2; n < 10_000; n += 1) yield `${stem} (${n})${ext}`;
}

async function takenNames(dir: string): Promise<Set<string>> {
  try {
    return new Set((await fs.promises.readdir(dir)).map(nameKey));
  } catch {
    return new Set();
  }
}

const errCode = (err: unknown) => (err as NodeJS.ErrnoException | null)?.code;

/** Creates `target` as a second name for `source`, failing with EEXIST rather than replacing anything. */
async function linkExclusive(source: string, target: string): Promise<void> {
  try {
    await fs.promises.link(source, target);
  } catch (err) {
    const code = errCode(err);
    if (code === 'EEXIST') throw err;
    // Some volumes (exFAT, SMB shares) have no hard links: copy, still refusing to overwrite.
    if (['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EMLINK'].includes(code ?? '')) {
      await fs.promises.copyFile(source, target, fs.constants.COPYFILE_EXCL);
      return;
    }
    throw err;
  }
}

/**
 * Gives `source` the first free variant of `desired` in `dir` without ever overwriting a file, even
 * one created a moment ago by another process; returns the name used. The caller removes `source`.
 * Callers hold the folder lock.
 */
async function linkUnderFreeName(source: string, dir: string, desired: string): Promise<string> {
  const taken = await takenNames(dir);
  for (const name of nameVariants(desired)) {
    if (taken.has(nameKey(name))) continue;
    const target = resolveInside(dir, name);
    if (!target) throw new Error('Invalid destination');
    try {
      await linkExclusive(source, target);
      return name;
    } catch (err) {
      if (errCode(err) !== 'EEXIST') throw err;
      taken.add(nameKey(name));
    }
  }
  throw new Error('Could not find a free file name');
}

const sha256 = (data: Buffer) => crypto.createHash('sha256').update(data).digest('hex');

/**
 * An image already in `dir` with exactly these bytes, whatever its name (the card back never
 * counts). Only files of the same size are read and hashed, so this stays cheap for a big folder.
 */
async function findDuplicateImage(dir: string, buffer: Buffer): Promise<string | null> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  let hash: string | null = null;
  for (const entry of entries) {
    const name = entry.name;
    if (!entry.isFile() || !isCardImageFilename(name) || isBackFilename(name)) continue;
    const fullPath = path.join(dir, name);
    const stat = await fs.promises.stat(fullPath).catch(() => null);
    if (stat?.size !== buffer.length) continue;
    hash ??= sha256(buffer);
    const existing = await fs.promises.readFile(fullPath).catch(() => null);
    if (existing && sha256(existing) === hash) return name;
  }
  return null;
}

class PayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`File exceeds maximum allowed upload size (${Math.round(maxBytes / 1024 / 1024)} MB)`);
  }
}

/** Reads a request body, giving up (and stopping the transfer) as soon as it passes `maxBytes`. */
function readRequestBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.pause();
      reject(new PayloadTooLargeError(maxBytes));
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      reject(err);
    };
    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        req.pause();
        fail(new PayloadTooLargeError(maxBytes));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', fail);
    req.on('close', () => fail(new Error('Request aborted')));
  });
}

/** Answers 413 and then drops the connection, so the rest of an oversized upload is never read. */
function sendTooLarge(req: IncomingMessage, res: ServerResponse, err: Error): void {
  res.setHeader('Connection', 'close');
  res.once('finish', () => req.destroy());
  sendJson(res, 413, { error: err.message });
}

/** Answers an error from a body-reading route: 413 for an oversized body, 500 otherwise. */
function sendFailure(req: IncomingMessage, res: ServerResponse, err: unknown, fallback: string): void {
  if (err instanceof PayloadTooLargeError) sendTooLarge(req, res, err);
  else sendJson(res, 500, { error: err instanceof Error ? err.message : fallback });
}

/** Answers 403 (and returns true) unless the request comes from the PokéPrint page. */
function refuseUntrusted(req: IncomingMessage, res: ServerResponse): boolean {
  if (isTrustedRequest(req)) return false;
  sendJson(res, 403, { error: 'Requests must come from the PokéPrint page' });
  return true;
}

const lockQueues = new Map<string, Promise<unknown>>();

/** Runs tasks with the same key one at a time, in order; a failed task does not block the next. */
function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (lockQueues.get(key) ?? Promise.resolve()).then(task, task);
  const tail = run.then(
    () => undefined,
    () => undefined
  );
  lockQueues.set(key, tail);
  void tail.then(() => {
    if (lockQueues.get(key) === tail) lockQueues.delete(key);
  });
  return run;
}

/** Runs reads-then-writes of one history file one at a time, so overlapping requests cannot drop updates. */
const withHistoryLock = <T>(historyPath: string, task: () => Promise<T>) => withLock(`history:${historyPath}`, task);

/** Serializes choosing a file name and putting the file there, so two uploads never pick the same name. */
const withFolderLock = <T>(dir: string, task: () => Promise<T>) =>
  withLock(`folder:${nameKey(path.resolve(dir))}`, task);

/** Writes the print history via a temp file, so a crash never leaves it half-written. Callers hold withHistoryLock. */
async function writeHistory(historyPath: string, history: PrintHistory): Promise<void> {
  const tmpPath = `${historyPath}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fs.promises.writeFile(tmpPath, JSON.stringify(history, null, 2));
    await fs.promises.rename(tmpPath, historyPath);
  } catch (err) {
    await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

/** The history on disk: `{}` when there is none yet, 'corrupt' when the file cannot be read as history. */
async function readHistoryFile(historyPath: string): Promise<PrintHistory | 'corrupt'> {
  let text: string;
  try {
    text = await fs.promises.readFile(historyPath, 'utf8');
  } catch (err) {
    if (errCode(err) === 'ENOENT') return {};
    throw err;
  }
  return parseJson(text, printHistorySchema) ?? 'corrupt';
}

/**
 * The history to build a change on. A damaged file is never overwritten: it is moved aside as
 * `.print-history.corrupt-<time>.json` (so it can be recovered by hand) and the history starts empty.
 * Callers hold withHistoryLock.
 */
async function readHistoryForUpdate(cardsDir: string, historyPath: string): Promise<PrintHistory> {
  const history = await readHistoryFile(historyPath);
  if (history !== 'corrupt') return history;
  const aside = path.join(cardsDir, `.print-history.corrupt-${Date.now()}.json`);
  await fs.promises.rename(historyPath, aside);
  console.warn(`PokéPrint: moved a damaged print history aside to ${aside}`);
  return {};
}

/** The folder the page says it is working in: null when it did not say, undefined when unreadable. */
function requestedFolder(req: IncomingMessage, url: URL): string | null | undefined {
  const header = req.headers[FOLDER_HEADER];
  if (typeof header === 'string' && header) {
    try {
      return decodeURIComponent(header);
    } catch {
      return undefined;
    }
  }
  return url.searchParams.get('folder') || null;
}

function sameFolder(a: string, b: string): boolean {
  return path.resolve(a).normalize('NFC') === path.resolve(b).normalize('NFC');
}

type Route = () => Promise<void>;

function pickRoute(req: IncomingMessage, res: ServerResponse, cardsDir: string, url: URL): Route | null {
  const { pathname } = url;
  const method = req.method;
  if (pathname === '/api/cards' && method === 'GET') return () => listCards(res, cardsDir);
  if (pathname.startsWith('/api/cards/file/') && method === 'GET') return () => serveCardFile(res, cardsDir, pathname);
  if (pathname === '/api/cards/history' && method === 'GET') return () => readHistory(res, cardsDir);
  if (pathname === '/api/cards/history' && method === 'PUT') return () => saveHistory(req, res, cardsDir);
  if (pathname === '/api/cards/history/ops' && method === 'POST') return () => applyHistoryOpsRoute(req, res, cardsDir);
  if (pathname === '/api/cards/upload' && method === 'POST')
    return () => uploadCard(req, res, cardsDir, url.searchParams);
  if (pathname === '/api/cards/rename' && method === 'POST') return () => renameCard(req, res, cardsDir);
  if (pathname === '/api/cards/backdrops' && method === 'GET') return () => listBackdrops(res, cardsDir);
  if (pathname.startsWith(BACKDROP_FILE_PREFIX) && method === 'GET')
    return () => serveBackdrop(res, cardsDir, pathname);
  if (pathname === '/api/cards/backdrops/upload' && method === 'POST')
    return () => uploadBackdrop(req, res, cardsDir, url.searchParams);
  return null;
}

export async function handleCardsApi(req: IncomingMessage, res: ServerResponse, cardsDir: string): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const route = pickRoute(req, res, cardsDir, url);
  if (!route) return false;

  // Card ids are file names, so a request meant for another folder (the app switched folders while
  // it was in flight) must not read or change a same-named file here.
  const folder = requestedFolder(req, url);
  if (folder === undefined || (folder !== null && !sameFolder(folder, cardsDir))) {
    // The body (maybe a whole upload) is not read; closing makes sure it is not left on the connection.
    if (req.method !== 'GET') res.setHeader('Connection', 'close');
    sendJson(res, 409, { error: 'The cards folder changed. Please try again.', cardsDir });
    return true;
  }
  await route();
  return true;
}

async function listCards(res: ServerResponse, cardsDir: string): Promise<void> {
  try {
    await fs.promises.mkdir(cardsDir, { recursive: true });
    const entries = await fs.promises.readdir(cardsDir, { withFileTypes: true });

    let back: CardAsset | null = null;
    const cards: CardAsset[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || !isCardImageFilename(entry.name)) continue;
      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(path.join(cardsDir, entry.name));
      } catch {
        // Trashed or renamed while the folder was being read: just leave it out.
        continue;
      }
      const meta = toMeta(entry.name, stat);
      if (isBackFilename(entry.name) && !back) back = meta;
      else cards.push(meta);
    }

    cards.sort((a, b) => a.displayName.localeCompare(b.displayName));
    sendJson(res, 200, { cardsDir, back, cards });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Failed to list Cards directory',
    });
  }
}

function serveCardFile(res: ServerResponse, cardsDir: string, pathname: string): Promise<void> {
  return serveImageFile(res, cardsDir, pathname.slice('/api/cards/file/'.length));
}

/** Streams the image `encodedName` (URL-encoded, a plain file name) from `dir`. */
async function serveImageFile(res: ServerResponse, dir: string, encodedName: string): Promise<void> {
  let decodedName: string;
  try {
    decodedName = decodeURIComponent(encodedName);
  } catch {
    sendJson(res, 400, { error: 'Invalid filename encoding' });
    return;
  }

  if (!isPlainFilename(decodedName)) {
    sendJson(res, 400, { error: 'Invalid filename' });
    return;
  }

  const mimeType = IMAGE_MIME_TYPES.get(path.extname(decodedName).toLowerCase());
  if (!mimeType) {
    sendJson(res, 400, { error: 'Unsupported file type' });
    return;
  }

  const resolvedFile = resolveInside(dir, decodedName);
  if (!resolvedFile) {
    sendJson(res, 403, { error: 'Access denied' });
    return;
  }

  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(resolvedFile);
  } catch {
    sendJson(res, 404, { error: 'File not found' });
    return;
  }
  if (!stat.isFile()) {
    sendJson(res, 404, { error: 'File not found' });
    return;
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', mimeType);
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Cache-Control', 'no-cache');
  // pipeline closes the file when the page cancels the request and never lets a read error escape.
  pipeline(fs.createReadStream(resolvedFile), res, () => {});
}

async function readHistory(res: ServerResponse, cardsDir: string): Promise<void> {
  const historyPath = path.join(cardsDir, HISTORY_FILENAME);
  try {
    const history = await readHistoryFile(historyPath);
    if (history === 'corrupt') sendJson(res, 500, { error: 'The print history file is damaged' });
    else sendJson(res, 200, history);
  } catch {
    sendJson(res, 500, { error: 'Could not read print history' });
  }
}

/** Replaces the whole history (kept for older pages); a damaged file is moved aside first. */
async function saveHistory(req: IncomingMessage, res: ServerResponse, cardsDir: string): Promise<void> {
  if (refuseUntrusted(req, res)) return;
  const historyPath = path.join(cardsDir, HISTORY_FILENAME);
  try {
    const body = await readRequestBody(req, MAX_HISTORY_BYTES);
    const parsed = parseJson(body.toString('utf8'), printHistorySchema);
    if (!parsed) {
      sendJson(res, 400, { error: 'Invalid print history' });
      return;
    }
    await fs.promises.mkdir(cardsDir, { recursive: true });
    await withHistoryLock(historyPath, async () => {
      await readHistoryForUpdate(cardsDir, historyPath);
      await writeHistory(historyPath, parsed);
    });
    sendJson(res, 200, { ok: true });
  } catch (err) {
    sendFailure(req, res, err, 'Could not save print history');
  }
}

/** Applies small changes (`{ ops: [...] }`) to the history file and answers with the history as saved. */
async function applyHistoryOpsRoute(req: IncomingMessage, res: ServerResponse, cardsDir: string): Promise<void> {
  if (refuseUntrusted(req, res)) return;
  const historyPath = path.join(cardsDir, HISTORY_FILENAME);
  try {
    const body = await readRequestBody(req, MAX_HISTORY_BYTES);
    const request = parseJson(body.toString('utf8'), historyOpsRequestSchema);
    if (!request) {
      sendJson(res, 400, { error: 'Invalid print history change' });
      return;
    }
    await fs.promises.mkdir(cardsDir, { recursive: true });
    const result = await withHistoryLock(historyPath, async () => {
      const current = await readHistoryForUpdate(cardsDir, historyPath);
      const applied = applyHistoryOps(current, request.ops);
      await writeHistory(historyPath, applied.history);
      return applied;
    });
    sendJson(res, 200, result);
  } catch (err) {
    sendFailure(req, res, err, 'Could not save print history');
  }
}

async function uploadCard(
  req: IncomingMessage,
  res: ServerResponse,
  cardsDir: string,
  params: URLSearchParams
): Promise<void> {
  if (refuseUntrusted(req, res)) return;
  const role = params.get('role');
  const sanitized = sanitizeUploadFilename(params.get('filename') ?? '');
  if (!sanitized) {
    sendJson(res, 400, {
      error: 'Provide a valid image filename (.png, .jpg, .jpeg, .webp) in ?filename=',
    });
    return;
  }

  let tmpPath: string | null = null;
  try {
    // The whole body first: no name is taken for an upload that is cut off or too big.
    const buffer = await readRequestBody(req, MAX_UPLOAD_BYTES);
    if (buffer.length === 0) {
      sendJson(res, 400, { error: 'Empty upload body' });
      return;
    }

    const resolvedDir = path.resolve(cardsDir);
    await fs.promises.mkdir(resolvedDir, { recursive: true });
    // Written to a dotfile first, so fs.watch and the folder listing never see a partial upload.
    tmpPath = path.join(resolvedDir, `.upload-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.tmp`);
    await fs.promises.writeFile(tmpPath, buffer);
    const tmp = tmpPath;
    const ext = path.extname(sanitized).toLowerCase();

    const result = await withFolderLock(resolvedDir, async () => {
      if (role === 'back') {
        const finalName = `Back${ext}`;
        const targetPath = resolveInside(resolvedDir, finalName);
        if (!targetPath) throw new Error('Invalid upload destination');
        // The back slot is meant to be replaced; older Back.* files go only once the new one is in place.
        await fs.promises.rename(tmp, targetPath);
        for (const existing of await fs.promises.readdir(resolvedDir).catch(() => [])) {
          if (isBackFilename(existing) && existing !== finalName) {
            await fs.promises.rm(path.join(resolvedDir, existing), { force: true });
          }
        }
        return { name: finalName, duplicate: false };
      }

      // The same image under another name is not imported twice; the client is told which card it already is.
      const duplicate = await findDuplicateImage(resolvedDir, buffer);
      if (duplicate) return { name: duplicate, duplicate: true };

      // Never let a regular front upload accidentally hijack the card back slot.
      const frontBase = isBackFilename(sanitized) ? `Card-${sanitized}` : sanitized;
      return { name: await linkUnderFreeName(tmp, resolvedDir, frontBase), duplicate: false };
    });

    const stat = await fs.promises.stat(path.join(resolvedDir, result.name));
    if (result.duplicate) sendJson(res, 200, { ...toMeta(result.name, stat), duplicate: true });
    else sendJson(res, 201, toMeta(result.name, stat));
  } catch (err) {
    sendFailure(req, res, err, 'Failed to save uploaded card');
  } finally {
    if (tmpPath) await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
  }
}

/** True when `other` exists and is not the same file as `file` (e.g. "a.png" vs "A.png" on a case-sensitive disk). */
async function isDifferentFile(file: string, other: string): Promise<boolean> {
  try {
    const [a, b] = await Promise.all([fs.promises.stat(file), fs.promises.stat(other)]);
    return a.ino !== b.ino || a.dev !== b.dev;
  } catch {
    return false;
  }
}

async function renameCard(req: IncomingMessage, res: ServerResponse, cardsDir: string): Promise<void> {
  if (refuseUntrusted(req, res)) return;
  try {
    const body = await readRequestBody(req, 64 * 1024);
    const request = parseJson(body.toString('utf8'), renameRequestSchema);
    if (!request) {
      sendJson(res, 400, { error: 'Invalid rename request' });
      return;
    }
    const { id: oldName, newName: rawNew } = request;

    if (!isCardImageFilename(oldName) || isBackFilename(oldName)) {
      sendJson(res, 400, { error: 'Invalid card filename' });
      return;
    }

    const ext = path.extname(oldName);
    // Only strip a trailing image extension so names like "Mr. Mime" or "Pikachu 1.5" stay intact.
    // Map ": " back to "_ " so display names round-trip cleanly without turning ":" into "-".
    const desiredStem = rawNew
      .replace(/\.(png|jpe?g|webp)$/i, '')
      .replace(/:\s+/g, '_ ')
      .trim();
    const sanitized = sanitizeUploadFilename(`${desiredStem}${ext}`);
    if (!sanitized || isBackFilename(sanitized)) {
      sendJson(res, 400, { error: 'Please enter a valid card name' });
      return;
    }

    const resolvedDir = path.resolve(cardsDir);
    const oldPath = resolveInside(resolvedDir, oldName);
    if (!oldPath) {
      sendJson(res, 403, { error: 'Access denied' });
      return;
    }

    const finalName = await withFolderLock(resolvedDir, async () => {
      if (oldName === sanitized) return oldName;
      await fs.promises.access(oldPath);
      // A case- or spelling-only rename (é vs e + ◌́) keeps the name, unless (on a case-sensitive
      // disk) another file already has it.
      const sameKey = nameKey(oldName) === nameKey(sanitized);
      const samePath = resolveInside(resolvedDir, sanitized);
      if (sameKey && samePath && !(await isDifferentFile(oldPath, samePath))) {
        await fs.promises.rename(oldPath, samePath);
        return sanitized;
      }
      // Otherwise the file gets a second name that is guaranteed free, then loses the old one,
      // so an existing card is never overwritten.
      const name = await linkUnderFreeName(oldPath, resolvedDir, sanitized);
      try {
        await fs.promises.unlink(oldPath);
      } catch (err) {
        await fs.promises.unlink(path.join(resolvedDir, name)).catch(() => {});
        throw err;
      }
      return name;
    });

    if (oldName !== finalName) {
      // Migrate print history record if present; a damaged history file is left alone.
      const historyPath = path.join(resolvedDir, HISTORY_FILENAME);
      await withHistoryLock(historyPath, async () => {
        try {
          const hist = await readHistoryFile(historyPath);
          if (hist !== 'corrupt' && Object.hasOwn(hist, oldName)) {
            hist[finalName] = hist[oldName];
            delete hist[oldName];
            await writeHistory(historyPath, hist);
          }
        } catch {
          // Unreadable history; the rename still succeeded.
        }
      });
    }

    const stat = await fs.promises.stat(path.join(resolvedDir, finalName));
    sendJson(res, 200, { oldId: oldName, card: toMeta(finalName, stat) });
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return sendTooLarge(req, res, err);
    if (errCode(err) === 'ENOENT') {
      sendJson(res, 404, { error: 'That card is no longer in the folder' });
      return;
    }
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'Failed to rename card' });
  }
}

/** Where the backdrops for `mode` are kept; null for anything that is not a mode. */
export function backdropDir(cardsDir: string, mode: string | null): string | null {
  if (mode !== 'light' && mode !== 'dark') return null;
  return path.join(path.resolve(cardsDir), BACKDROPS_DIRNAME, BACKDROP_MODE_DIRS[mode]);
}

const BACKDROP_FILE_PREFIX = '/api/cards/backdrops/file/';

export interface BackdropFile {
  filename: string;
  url: string;
  mtimeMs: number;
}

async function readBackdrops(dir: string, mode: BackdropMode): Promise<BackdropFile[]> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  const found: BackdropFile[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isCardImageFilename(entry.name)) continue;
    const stat = await fs.promises.stat(path.join(dir, entry.name)).catch(() => null);
    if (!stat) continue;
    const url = `${BACKDROP_FILE_PREFIX}${mode}/${encodeURIComponent(entry.name)}`;
    found.push({ filename: entry.name, url, mtimeMs: stat.mtimeMs });
  }
  // In the order they were added.
  return found.sort((a, b) => a.mtimeMs - b.mtimeMs || a.filename.localeCompare(b.filename));
}

async function listBackdrops(res: ServerResponse, cardsDir: string): Promise<void> {
  try {
    const [light, dark] = await Promise.all(
      (['light', 'dark'] as const).map((mode) => readBackdrops(backdropDir(cardsDir, mode)!, mode))
    );
    sendJson(res, 200, { light, dark });
  } catch (err) {
    sendJson(res, 500, { error: err instanceof Error ? err.message : 'Failed to list backdrops' });
  }
}

/** `/api/cards/backdrops/file/<mode>/<name>`. */
function serveBackdrop(res: ServerResponse, cardsDir: string, pathname: string): Promise<void> {
  const [mode, encodedName = '', ...rest] = pathname.slice(BACKDROP_FILE_PREFIX.length).split('/');
  const dir = backdropDir(cardsDir, mode);
  if (!dir || rest.length > 0) {
    sendJson(res, 404, { error: 'File not found' });
    return Promise.resolve();
  }
  return serveImageFile(res, dir, encodedName);
}

/** Copies an image into Backdrops/Light or Backdrops/Dark; the same image twice is kept once. */
async function uploadBackdrop(
  req: IncomingMessage,
  res: ServerResponse,
  cardsDir: string,
  params: URLSearchParams
): Promise<void> {
  if (refuseUntrusted(req, res)) return;
  const mode = params.get('mode');
  const dir = backdropDir(cardsDir, mode);
  const sanitized = sanitizeUploadFilename(params.get('filename') ?? '');
  if (!dir || !sanitized) {
    sendJson(res, 400, { error: 'Provide ?mode=light|dark and an image filename (.png, .jpg, .jpeg, .webp)' });
    return;
  }

  let tmpPath: string | null = null;
  try {
    const buffer = await readRequestBody(req, MAX_UPLOAD_BYTES);
    if (buffer.length === 0) {
      sendJson(res, 400, { error: 'Empty upload body' });
      return;
    }
    await fs.promises.mkdir(dir, { recursive: true });
    tmpPath = path.join(dir, `.upload-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.tmp`);
    await fs.promises.writeFile(tmpPath, buffer);
    const tmp = tmpPath;
    const name = await withFolderLock(
      dir,
      async () => (await findDuplicateImage(dir, buffer)) ?? linkUnderFreeName(tmp, dir, sanitized)
    );
    // Gone before the answer, so the folder holds only the image once the page hears back.
    await fs.promises.rm(tmp, { force: true });
    tmpPath = null;
    const stat = await fs.promises.stat(path.join(dir, name));
    const url = `${BACKDROP_FILE_PREFIX}${mode}/${encodeURIComponent(name)}`;
    sendJson(res, 201, { filename: name, url, mtimeMs: stat.mtimeMs } satisfies BackdropFile);
  } catch (err) {
    sendFailure(req, res, err, 'Failed to save the backdrop');
  } finally {
    if (tmpPath) await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
  }
}

export function cardsApiPlugin(): Plugin {
  let cardsDir = path.resolve(process.cwd(), 'Cards');
  // Read cardsDir at call time: configResolved may change it after the plugin is created.
  const handle = (req: IncomingMessage, res: ServerResponse) => handleCardsApi(req, res, cardsDir);

  return {
    name: 'pokemon-cards-api',
    configResolved(config) {
      cardsDir = path.resolve(config.root, 'Cards');
    },
    configureServer(server) {
      attachApi(server.middlewares, '/api/cards', handle, 'Cards API error');
    },
    configurePreviewServer(server) {
      attachApi(server.middlewares, '/api/cards', handle, 'Cards API error');
    },
  };
}
