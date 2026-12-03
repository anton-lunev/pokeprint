import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleCardsApi, MAX_NAME_BYTES, MAX_UPLOAD_BYTES, nameKey, sanitizeUploadFilename } from './cardsPlugin';

let dir: string;
let server: http.Server;
let base: string;

beforeEach(async () => {
  dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pokeprint-test-'));
  server = http.createServer((req, res) => {
    void handleCardsApi(req, res, dir).then((handled) => {
      if (!handled) {
        res.statusCode = 404;
        res.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await fs.promises.rm(dir, { recursive: true, force: true });
});

const TRUSTED = { 'X-PokePrint': '1' };
const png = (fill: number, size = 64) => Buffer.alloc(size, fill);

function upload(name: string, body: Buffer, headers: Record<string, string> = {}) {
  return fetch(`${base}/api/cards/upload?${new URLSearchParams({ filename: name })}`, {
    method: 'POST',
    headers: { ...TRUSTED, 'Content-Type': 'image/png', ...headers },
    body: new Uint8Array(body),
  });
}

/** The JSON body of a response, loosely typed for assertions. */
// oxlint-disable-next-line typescript/no-explicit-any
const json = (res: Response): Promise<any> => res.json();

function rename(id: string, newName: string) {
  return fetch(`${base}/api/cards/rename`, {
    method: 'POST',
    headers: { ...TRUSTED, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, newName }),
  });
}

function historyOps(ops: unknown[], headers: Record<string, string> = {}) {
  return fetch(`${base}/api/cards/history/ops`, {
    method: 'POST',
    headers: { ...TRUSTED, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ ops }),
  });
}

const files = async () => (await fs.promises.readdir(dir)).filter((n) => !n.startsWith('.')).sort();

describe('uploads', () => {
  it('never overwrites: concurrent uploads of the same name get numbered names', async () => {
    const results = await Promise.all([1, 2, 3, 4].map((n) => upload('Pikachu.png', png(n))));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    const names = (await Promise.all(results.map(json))).map((c) => c.filename).sort();
    expect(names).toEqual(['Pikachu (2).png', 'Pikachu (3).png', 'Pikachu (4).png', 'Pikachu.png']);
    // Each file kept its own bytes.
    const contents = await Promise.all(names.map((n) => fs.promises.readFile(path.join(dir, n))));
    expect(new Set(contents.map((c) => c[0])).size).toBe(4);
  });

  it('treats NFC and NFD spellings (and case) as the same name', async () => {
    const nfd = 'Flabébé.png';
    expect(nameKey(nfd)).toBe(nameKey('FLABÉBÉ.png'));
    await fs.promises.writeFile(path.join(dir, nfd), png(9));
    const res = await upload('FLABÉBÉ.png', png(1));
    const card = await json(res);
    expect(card.filename).toBe('FLABÉBÉ (2).png');
    expect(await files()).toHaveLength(2);
  });

  it('caps very long names so a suffix still fits', async () => {
    const long = `${'é'.repeat(300)}.png`;
    const name = sanitizeUploadFilename(long)!;
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(MAX_NAME_BYTES);
    expect(name.endsWith('.png')).toBe(true);
    const first = await json(await upload(long, png(1)));
    const second = await json(await upload(long, png(2)));
    expect(second.filename).toBe(first.filename.replace(/\.png$/, ' (2).png'));
  });

  it('accepts names with ".." inside and serves them', async () => {
    const res = await upload('Mr..Mime.png', png(3));
    expect(res.status).toBe(201);
    const file = await fetch(`${base}/api/cards/file/${encodeURIComponent('Mr..Mime.png')}`);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(png(3));
  });

  it('reports an identical image as a duplicate instead of copying it', async () => {
    await upload('a.png', png(5));
    const res = await upload('b.png', png(5));
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ filename: 'a.png', duplicate: true });
    expect(await files()).toEqual(['a.png']);
  });

  it('refuses an oversized upload from its Content-Length without taking a name', async () => {
    const res = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        `${base}/api/cards/upload?filename=big.png`,
        {
          method: 'POST',
          headers: { ...TRUSTED, 'Content-Length': String(MAX_UPLOAD_BYTES + 1) },
        },
        (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        }
      );
      req.on('error', reject);
      req.write(png(1, 1024));
    });
    expect(res).toBe(413);
    expect(await fs.promises.readdir(dir)).toEqual([]);
  });

  it('refuses requests for another folder with 409', async () => {
    const res = await upload('a.png', png(1), { 'X-PokePrint-Folder': encodeURIComponent('/somewhere/else') });
    expect(res.status).toBe(409);
    const ok = await upload('a.png', png(1), { 'X-PokePrint-Folder': encodeURIComponent(dir) });
    expect(ok.status).toBe(201);
    const file = await fetch(`${base}/api/cards/file/a.png?${new URLSearchParams({ folder: '/elsewhere' })}`);
    expect(file.status).toBe(409);
  });
});

describe('rename', () => {
  it('never overwrites another card', async () => {
    await upload('a.png', png(1));
    await upload('b.png', png(2));
    const res = await rename('a.png', 'b');
    expect(res.status).toBe(200);
    expect((await json(res)).card.filename).toBe('b (2).png');
    expect(await files()).toEqual(['b (2).png', 'b.png']);
    expect((await fs.promises.readFile(path.join(dir, 'b.png')))[0]).toBe(2);
  });

  it('allows a case-only rename', async () => {
    await upload('pikachu.png', png(1));
    const res = await rename('pikachu.png', 'Pikachu');
    expect((await json(res)).card.filename).toBe('Pikachu.png');
    expect(await files()).toEqual(['Pikachu.png']);
  });

  it('moves the print history record along', async () => {
    await upload('a.png', png(1));
    await historyOps([{ op: 'add', id: 'a.png', quantity: 2, timestamp: 't' }]);
    await rename('a.png', 'z');
    const history = await json(await fetch(`${base}/api/cards/history`));
    expect(history).toEqual({ 'z.png': { count: 2, lastPrintedAt: 't' } });
  });
});

describe('listing', () => {
  it('skips a file that disappears while listing and hides dotfiles', async () => {
    await upload('a.png', png(1));
    await fs.promises.writeFile(path.join(dir, '.print-history.json'), '{}');
    // A dangling symlink looks like a card in readdir but cannot be stat'ed.
    await fs.promises.symlink(path.join(dir, 'missing.png'), path.join(dir, 'ghost.png'));
    const res = await fetch(`${base}/api/cards`);
    expect(res.status).toBe(200);
    expect((await json(res)).cards.map((c: { filename: string }) => c.filename)).toEqual(['a.png']);
  });
});

describe('history ops', () => {
  it('applies concurrent ops without losing any', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => historyOps([{ op: 'add', id: 'a.png', quantity: 1, timestamp: 't' }]))
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    const onDisk = JSON.parse(await fs.promises.readFile(path.join(dir, '.print-history.json'), 'utf8'));
    expect(onDisk['a.png'].count).toBe(10);
  });

  it('answers with the saved history and the previous records', async () => {
    await historyOps([{ op: 'set', id: 'a.png', record: { count: 3, lastPrintedAt: 'old' } }]);
    const body = await json(await historyOps([{ op: 'add', id: 'a.png', quantity: 1, timestamp: 'new' }]));
    expect(body.history).toEqual({ 'a.png': { count: 4, lastPrintedAt: 'new' } });
    expect(body.previous).toEqual({ 'a.png': { count: 3, lastPrintedAt: 'old' } });
  });

  it('moves a damaged history file aside instead of overwriting it', async () => {
    await fs.promises.writeFile(path.join(dir, '.print-history.json'), '{ not json');
    expect((await fetch(`${base}/api/cards/history`)).status).toBe(500);
    const res = await historyOps([{ op: 'mark', id: 'a.png', timestamp: 't' }]);
    expect(res.status).toBe(200);
    const names = await fs.promises.readdir(dir);
    const aside = names.find((n) => n.startsWith('.print-history.corrupt-'));
    expect(aside).toBeDefined();
    expect(await fs.promises.readFile(path.join(dir, aside!), 'utf8')).toBe('{ not json');
    expect(JSON.parse(await fs.promises.readFile(path.join(dir, '.print-history.json'), 'utf8'))).toEqual({
      'a.png': { count: 1, lastPrintedAt: 't' },
    });
  });

  it('requires the trusted header and refuses another folder', async () => {
    const untrusted = await fetch(`${base}/api/cards/history/ops`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ops: [{ op: 'delete', id: 'a.png' }] }),
    });
    expect(untrusted.status).toBe(403);
    const other = await historyOps([{ op: 'delete', id: 'a.png' }], {
      'X-PokePrint-Folder': encodeURIComponent(path.join(dir, 'other')),
    });
    expect(other.status).toBe(409);
  });
});

describe('backdrops', () => {
  const addBackdrop = (mode: string, name: string, body: Buffer, headers: Record<string, string> = TRUSTED) =>
    fetch(`${base}/api/cards/backdrops/upload?${new URLSearchParams({ mode, filename: name })}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'image/png' },
      body: new Uint8Array(body),
    });

  it('keeps each mode in its own folder, lists them, and serves the files', async () => {
    expect((await addBackdrop('light', 'Beach.png', png(1))).status).toBe(201);
    expect((await addBackdrop('dark', 'Beach.png', png(2))).status).toBe(201);
    expect(await fs.promises.readdir(path.join(dir, 'Backdrops', 'Light'))).toEqual(['Beach.png']);
    expect(await fs.promises.readdir(path.join(dir, 'Backdrops', 'Dark'))).toEqual(['Beach.png']);

    const list = await json(await fetch(`${base}/api/cards/backdrops`));
    expect(list.light.map((b: { filename: string }) => b.filename)).toEqual(['Beach.png']);
    const served = await fetch(`${base}${list.dark[0].url}`);
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await served.arrayBuffer())[0]).toBe(2);
    // Backdrops are not cards.
    expect((await json(await fetch(`${base}/api/cards`))).cards).toEqual([]);
  });

  it('keeps the same image once and never overwrites another', async () => {
    await addBackdrop('light', 'Sky.png', png(1));
    const again = await json(await addBackdrop('light', 'Other name.png', png(1)));
    expect(again.filename).toBe('Sky.png');
    const other = await json(await addBackdrop('light', 'Sky.png', png(3)));
    expect(other.filename).toBe('Sky (2).png');
  });

  it('refuses an unknown mode, an untrusted page, and paths outside the folder', async () => {
    expect((await addBackdrop('dusk', 'Sky.png', png(1))).status).toBe(400);
    expect((await addBackdrop('light', 'Sky.png', png(1), {})).status).toBe(403);
    await fs.promises.writeFile(path.join(dir, 'Secret.png'), png(5));
    for (const url of [
      '/api/cards/backdrops/file/light/..%2FSecret.png',
      '/api/cards/backdrops/file/light/../Secret.png',
    ]) {
      expect((await fetch(`${base}${url}`)).status).not.toBe(200);
    }
  });
});
