import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  Notification,
  screen,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type Rectangle,
} from 'electron';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream';
import type { AddressInfo } from 'node:net';
import { backdropDir, handleCardsApi, isBackFilename, isCardImageFilename } from '../server/cardsPlugin';
import { isAllowedHost, isPlainFilename, resolveInside } from '../server/security';
import { handlePrintApi } from '../server/printPlugin';

/** The project's Cards folder, baked in at build time as the first-run default. */
declare const __DEFAULT_CARDS_DIR__: string;

interface Config {
  cardsDir?: string;
  /** Where the last PDF was exported, offered again next time. */
  exportDir?: string;
  bounds?: { x?: number; y?: number; width: number; height: number };
  /** The local port the page was served from last time. */
  port?: number;
}

// The bundle is named "PokePrint" because a non-ASCII bundle name crashes Electron at
// launch on macOS; the accented name is applied here for the menu bar and About panel.
app.setName('PokéPrint');

const RENDERER_DIR = path.join(__dirname, '..', 'dist');
const configPath = () => path.join(app.getPath('userData'), 'config.json');

function loadConfig(): Config {
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf8')) as Config;
  } catch {
    return {};
  }
}

/** Writes the settings via a temp file, so a crash or full disk never leaves a half-written config.json. */
function saveConfig(config: Config): void {
  const file = configPath();
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2));
    fs.renameSync(tmp, file);
  } catch {
    // Non-fatal: the setting just won't survive a restart.
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // Nothing left to clean up.
    }
  }
}

let config: Config = {};
let cardsDir = '';
let mainWindow: BrowserWindow | null = null;
let cardsWatcher: fs.FSWatcher | null = null;
let watchTimer: ReturnType<typeof setTimeout> | null = null;
/** Tries again to watch the folder after the watcher failed (e.g. the drive was unplugged and comes back). */
let watchRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
/** The origin the page is served from; IPC is only answered for it. */
let appOrigin = '';
let serverPort = 0;

function stopWatching(): void {
  cardsWatcher?.close();
  cardsWatcher = null;
  if (watchTimer) clearTimeout(watchTimer);
  watchTimer = null;
  if (watchRecoveryTimer) clearTimeout(watchRecoveryTimer);
  watchRecoveryTimer = null;
}

function scheduleWatchRecovery(): void {
  if (watchRecoveryTimer) return;
  watchRecoveryTimer = setTimeout(() => {
    watchRecoveryTimer = null;
    if (!cardsWatcher) watchCardsFolder();
  }, 10_000);
}

function watchCardsFolder(): void {
  stopWatching();
  if (!cardsDir) return;
  if (!fs.existsSync(cardsDir)) {
    scheduleWatchRecovery();
    return;
  }
  const watchedDir = cardsDir;
  try {
    cardsWatcher = fs.watch(watchedDir, (_event, filename) => {
      if (watchedDir !== cardsDir) return;
      if (filename && (filename.startsWith('.') || filename.endsWith('.tmp'))) return;
      if (watchTimer) clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        watchTimer = null;
        sendMenuAction('cards-folder-updated');
      }, 350);
    });
    cardsWatcher.on('error', () => {
      cardsWatcher?.close();
      cardsWatcher = null;
      scheduleWatchRecovery();
    });
  } catch {
    // Non-fatal: manual refresh still works, and the watcher is retried.
    cardsWatcher = null;
    scheduleWatchRecovery();
  }
}

function defaultCardsDir(): string {
  if (__DEFAULT_CARDS_DIR__ && fs.existsSync(__DEFAULT_CARDS_DIR__)) return __DEFAULT_CARDS_DIR__;
  return path.join(app.getPath('documents'), 'PokéPrint', 'Cards');
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' blob:",
  "object-src 'none'",
].join('; ');

/** Sends a file, closing it if the page cancels the request and never letting a read error escape. */
function sendFile(res: http.ServerResponse, file: string, range?: { start: number; end: number }): void {
  pipeline(fs.createReadStream(file, range), res, (err) => {
    if (err && !res.headersSent) {
      res.statusCode = 404;
      res.end();
    }
  });
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse): void {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    res.statusCode = 400;
    res.end();
    return;
  }
  const resolved = path.resolve(RENDERER_DIR, '.' + path.posix.normalize(pathname));
  const inside = resolved === RENDERER_DIR || resolved.startsWith(RENDERER_DIR + path.sep);
  const indexHtml = path.join(RENDERER_DIR, 'index.html');
  let file = inside ? resolved : indexHtml;
  try {
    if (!fs.statSync(file).isFile()) file = indexHtml;
  } catch {
    file = indexHtml;
  }
  const ext = path.extname(file);
  res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
  if (ext === '.html') res.setHeader('Content-Security-Policy', CSP);
  // Video is fetched in byte ranges (the animated Sky backdrop loops by seeking back to the start).
  let range: { start: number; end: number } | undefined;
  if (ext === '.mp4') {
    res.setHeader('Accept-Ranges', 'bytes');
    let size: number;
    try {
      size = fs.statSync(file).size;
    } catch {
      res.statusCode = 404;
      res.end();
      return;
    }
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (match && (match[1] || match[2])) {
      // "a-b", "a-" (from a to the end) or "-n" (the last n bytes).
      const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
      const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
      if (start > end) {
        res.statusCode = 416;
        res.setHeader('Content-Range', `bytes */${size}`);
        res.end();
        return;
      }
      range = { start, end };
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.setHeader('Content-Length', end - start + 1);
    }
  }
  sendFile(res, file, range);
}

/** The same local API the web version gets from Vite, plus the built page. */
function startServer(): Promise<number> {
  const server = http.createServer((req, res) => {
    // Only the page itself may talk to this server: any other Host (a DNS-rebinding site, another
    // name for this machine) is refused before anything is read or served.
    const address = server.address() as AddressInfo | null;
    if (!address || !isAllowedHost(req.headers.host, address.port)) {
      res.statusCode = 421;
      res.setHeader('Connection', 'close');
      res.end();
      return;
    }
    const url = req.url ?? '/';
    const route = async () => {
      if (url.startsWith('/api/cards') && (await handleCardsApi(req, res, cardsDir))) return;
      if (url.startsWith('/api/print/') && (await handlePrintApi(req, res))) return;
      if (url.startsWith('/api/')) {
        res.statusCode = 404;
        res.end();
        return;
      }
      serveStatic(req, res);
    };
    route().catch(() => {
      if (!res.headersSent) res.statusCode = 500;
      res.end();
    });
  });
  // The page's saved settings (theme, panel sizes, selection) are kept per origin, port included, so
  // the port from last time is used again when it is free; any free port otherwise.
  const saved = config.port;
  const preferred = typeof saved === 'number' && Number.isInteger(saved) && saved >= 1024 && saved <= 65535 ? saved : 0;
  return new Promise((resolve, reject) => {
    const listen = (port: number) => {
      const onError = (err: Error) => {
        server.off('listening', onListening);
        // The saved port is taken (or not allowed): any free port will do.
        if (port !== 0) listen(0);
        else reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        server.on('error', (err) => console.error('PokéPrint server error', err));
        resolve((server.address() as AddressInfo).port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    };
    listen(preferred);
  });
}

function sendMenuAction(action: string): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  mainWindow.webContents.send('pokeprint:menu', action);
}

/** The window to attach a dialog to, when there is a usable one. */
function liveWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

async function pickFolder(defaultPath: string): Promise<string | null> {
  const options: Electron.OpenDialogOptions = {
    title: 'Choose the folder with your card images',
    defaultPath,
    buttonLabel: 'Use This Folder',
    properties: ['openDirectory', 'createDirectory'],
  };
  const parent = liveWindow();
  const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
}

async function chooseCardsFolder(): Promise<string | null> {
  const chosen = await pickFolder(cardsDir);
  if (!chosen) return null;
  cardsDir = chosen;
  config.cardsDir = cardsDir;
  saveConfig(config);
  watchCardsFolder();
  sendMenuAction('cards-folder-changed');
  return cardsDir;
}

function buildMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        { label: 'Import Cards…', accelerator: 'CmdOrCtrl+O', click: () => sendMenuAction('import') },
        { type: 'separator' },
        {
          label: 'Export Fronts and Backs PDF…',
          accelerator: 'CmdOrCtrl+E',
          click: () => sendMenuAction('export-duplex'),
        },
        { label: 'Export Fronts PDF…', click: () => sendMenuAction('export-fronts') },
        { label: 'Export Backs PDF…', click: () => sendMenuAction('export-backs') },
        { type: 'separator' },
        { label: 'Choose Cards Folder…', click: () => void chooseCardsFolder() },
        { label: 'Show Cards Folder in Finder', click: () => void shell.openPath(cardsDir) },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Print',
      submenu: [
        { label: 'Print Fronts', accelerator: 'CmdOrCtrl+P', click: () => sendMenuAction('print-fronts') },
        { label: 'Print Backs', accelerator: 'Shift+CmdOrCtrl+P', click: () => sendMenuAction('print-backs') },
        { type: 'separator' },
        { label: 'Print Alignment Test Front', click: () => sendMenuAction('print-test-front') },
        { label: 'Print Alignment Test Back', click: () => sendMenuAction('print-test-back') },
        { type: 'separator' },
        { label: 'Open Printer Queue', accelerator: 'CmdOrCtrl+L', click: () => sendMenuAction('open-queue') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** True when `url` parses and has exactly this origin. */
function hasOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

/** True when an IPC call comes from the app's own page (not from a frame or page of another origin). */
function fromAppPage(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url;
  return !!url && !!appOrigin && hasOrigin(url, appOrigin);
}

/** ipcMain.handle, answering only the app's own page. */
function handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromAppPage(event)) throw new Error('Not allowed');
    return listener(event, ...args);
  });
}

/** One directory for PDFs opened in Preview, emptied at launch so they never pile up in the temp folder. */
const PDF_TMP_DIR = path.join(os.tmpdir(), 'pokeprint-pdf');
/** Opened PDFs are kept this long (Preview may still be reading one), then removed. */
const PDF_TMP_MAX_AGE_MS = 60 * 60 * 1000;

async function cleanPdfTempFiles(all: boolean): Promise<void> {
  // Older versions made one pokeprint-pdf-XXXXXX directory per PDF.
  const legacy = await fs.promises.readdir(os.tmpdir()).catch(() => [] as string[]);
  await Promise.all(
    legacy
      .filter((name) => name.startsWith('pokeprint-pdf-'))
      .map((name) => fs.promises.rm(path.join(os.tmpdir(), name), { recursive: true, force: true }).catch(() => {}))
  );
  const files = await fs.promises.readdir(PDF_TMP_DIR).catch(() => [] as string[]);
  const now = Date.now();
  await Promise.all(
    files.map(async (name) => {
      const file = path.join(PDF_TMP_DIR, name);
      const stat = await fs.promises.stat(file).catch(() => null);
      if (stat && (all || now - stat.mtimeMs > PDF_TMP_MAX_AGE_MS)) {
        await fs.promises.rm(file, { recursive: true, force: true }).catch(() => {});
      }
    })
  );
}

function registerIpc(): void {
  handle('pokeprint:choose-cards-folder', () => chooseCardsFolder());
  handle('pokeprint:reveal-cards-folder', () => shell.openPath(cardsDir));
  handle('pokeprint:reveal-card', (_e, filename: unknown) => {
    const name = typeof filename === 'string' ? filename : '';
    if (!isPlainFilename(name)) return;
    const target = resolveInside(cardsDir, name);
    if (target && fs.existsSync(target)) {
      shell.showItemInFolder(target);
    }
  });
  handle('pokeprint:trash-card', async (_e, filename: unknown) => {
    const name = typeof filename === 'string' ? filename : '';
    // Only card images: never the back, the print history or any other dotfile.
    if (!isCardImageFilename(name) || isBackFilename(name)) {
      throw new Error('Invalid card filename');
    }
    const target = resolveInside(cardsDir, name);
    if (!target) {
      throw new Error('Access denied');
    }
    if (!fs.existsSync(target)) return;
    await shell.trashItem(target);
  });
  handle('pokeprint:trash-backdrop', async (_e, mode: unknown, filename: unknown) => {
    const dir = backdropDir(cardsDir, typeof mode === 'string' ? mode : null);
    const name = typeof filename === 'string' ? filename : '';
    if (!dir || !isCardImageFilename(name)) throw new Error('Invalid backdrop');
    const target = resolveInside(dir, name);
    if (!target) throw new Error('Access denied');
    if (!fs.existsSync(target)) return;
    await shell.trashItem(target);
  });
  handle('pokeprint:set-badge', (_e, count: unknown) => {
    const n = Number(count);
    app.dock?.setBadge(Number.isFinite(n) && n > 0 ? String(n) : '');
  });
  handle('pokeprint:move-traffic-lights', (_e, dx: unknown, dy: unknown) => {
    // The Sky style has its own title bar geometry; the lights are nudged to sit level with its controls.
    const offset = (px: unknown) =>
      typeof px === 'number' && Number.isFinite(px) ? Math.min(32, Math.max(0, Math.round(px))) : 0;
    if (process.platform !== 'darwin') return;
    liveWindow()?.setWindowButtonPosition({ x: TRAFFIC_LIGHTS.x + offset(dx), y: TRAFFIC_LIGHTS.y + offset(dy) });
  });
  handle('pokeprint:notify', (_e, title: unknown, body: unknown) => {
    if (mainWindow?.isFocused() || !Notification.isSupported()) return;
    new Notification({ title: String(title).slice(0, 120), body: String(body ?? '').slice(0, 300) }).show();
  });
  // Files saved through the dialog below; only these may be revealed in Finder on the page's request.
  const savedFiles = new Set<string>();
  handle('pokeprint:save-pdf', async (_e, bytes: unknown, name: unknown) => {
    if (!(bytes instanceof Uint8Array)) throw new Error('Expected PDF bytes');
    const suggested = String(name ?? 'PokéPrint.pdf')
      .replace(/[/\\:\0]+/g, '-')
      .slice(0, 120);
    const options: Electron.SaveDialogOptions = {
      defaultPath: path.join(config.exportDir ?? app.getPath('documents'), suggested),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    };
    const parent = liveWindow();
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    await fs.promises.writeFile(result.filePath, bytes);
    savedFiles.add(result.filePath);
    config.exportDir = path.dirname(result.filePath);
    saveConfig(config);
    return result.filePath;
  });
  handle('pokeprint:reveal-saved-file', (_e, file: unknown) => {
    if (typeof file === 'string' && savedFiles.has(file) && fs.existsSync(file)) shell.showItemInFolder(file);
  });
  handle('pokeprint:open-pdf', async (_e, bytes: unknown, name: unknown) => {
    if (!(bytes instanceof Uint8Array)) throw new Error('Expected PDF bytes');
    const safe = String(name ?? 'pokeprint')
      .replace(/[^\w.-]+/g, '-')
      .slice(0, 80);
    await cleanPdfTempFiles(false);
    await fs.promises.mkdir(PDF_TMP_DIR, { recursive: true, mode: 0o700 });
    // A short unique prefix keeps two PDFs with the same name apart while showing the name in Preview.
    const stem = safe.replace(/\.pdf$/i, '') || 'pokeprint';
    const file = path.join(PDF_TMP_DIR, `${stem}-${Date.now().toString(36)}.pdf`);
    await fs.promises.writeFile(file, bytes, { mode: 0o600 });
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
  });
}

/** Where the traffic lights sit in the full-width title bar. */
const TRAFFIC_LIGHTS = { x: 18, y: 16 };

const DEFAULT_SIZE = { width: 1440, height: 900 };

/**
 * The saved window bounds, kept on a screen that is still connected: a window last seen on an
 * unplugged monitor comes back centred on the nearest display, and never larger than it.
 */
function visibleBounds(saved: Config['bounds']): Partial<Rectangle> & { width: number; height: number } {
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  if (!saved || !valid(saved.width) || !valid(saved.height)) return DEFAULT_SIZE;
  const hasPosition = valid(saved.x) && valid(saved.y);
  const display = hasPosition
    ? screen.getDisplayMatching({ x: saved.x!, y: saved.y!, width: saved.width, height: saved.height })
    : screen.getPrimaryDisplay();
  const area = display.workArea;
  const width = Math.max(400, Math.min(Math.round(saved.width), area.width));
  const height = Math.max(560, Math.min(Math.round(saved.height), area.height));
  if (!hasPosition) return { width, height };
  // Enough of the title bar must be on screen to grab the window.
  const x = Math.round(saved.x!);
  const y = Math.round(saved.y!);
  const overlapX = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
  const titleOnScreen = y >= area.y && y + 40 <= area.y + area.height;
  if (overlapX < 120 || !titleOnScreen) return { width, height };
  return { x, y, width, height };
}

async function createWindow(port: number): Promise<void> {
  const bounds = visibleBounds(config.bounds);
  const origin = `http://127.0.0.1:${port}`;
  appOrigin = origin;
  const sameOrigin = (url: string) => hasOrigin(url, origin);
  const win = new BrowserWindow({
    ...bounds,
    minWidth: 400,
    minHeight: 560,
    title: 'PokéPrint',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: TRAFFIC_LIGHTS,
    // Before the page paints: the middle of the Plain backdrop's gradient (--plain-* in sky.css).
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141418' : '#f0f0f2',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  mainWindow = win;

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
  });
  win.on('focus', () => {
    if (!cardsWatcher) watchCardsFolder();
  });
  win.on('close', () => {
    if (!win.isDestroyed()) config.bounds = win.getNormalBounds();
    saveConfig(config);
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  // Keep the window on the app; open real links in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !sameOrigin(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!sameOrigin(url)) event.preventDefault();
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (!sameOrigin(url)) event.preventDefault();
  });
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

  await win.loadURL(origin);
}

/**
 * The cards folder to start with. A saved folder that is missing (an unplugged drive, a renamed
 * folder) is not silently swapped for the default: the user picks what to do, so the saved choice
 * and the page's saved selection survive a drive that is just not plugged in yet.
 */
async function resolveStartupCardsDir(): Promise<string> {
  const saved = config.cardsDir;
  if (!saved) return defaultCardsDir();
  while (!fs.existsSync(saved)) {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      message: 'Your cards folder can’t be found',
      detail: `PokéPrint couldn’t find:\n${saved}\n\nIf it is on a drive that isn’t connected, connect it and choose Try Again.`,
      buttons: ['Try Again', 'Choose Another Folder…', 'Use Default Folder'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (response === 0) continue;
    if (response === 1) {
      const chosen = await pickFolder(path.dirname(saved));
      if (!chosen) continue;
      config.cardsDir = chosen;
      saveConfig(config);
      return chosen;
    }
    // The default for this session only; the saved folder is offered again next launch.
    return defaultCardsDir();
  }
  return saved;
}

async function startApp(): Promise<void> {
  config = loadConfig();
  cardsDir = await resolveStartupCardsDir();
  fs.mkdirSync(cardsDir, { recursive: true });
  watchCardsFolder();
  void cleanPdfTempFiles(true);

  registerIpc();
  buildMenu();
  const port = await startServer();
  serverPort = port;
  if (config.port !== port) {
    config.port = port;
    saveConfig(config);
  }
  await createWindow(port);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = liveWindow();
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });

  // Registered before startup finishes, so clicking the Dock icon early is not lost.
  app.on('activate', () => {
    if (serverPort && BrowserWindow.getAllWindows().length === 0) {
      void createWindow(serverPort).catch((err) => console.error('PokéPrint could not open its window', err));
    }
  });

  void app.whenReady().then(async () => {
    try {
      await startApp();
    } catch (err) {
      dialog.showErrorBox(
        'PokéPrint could not start',
        err instanceof Error ? err.message : String(err ?? 'Unknown error')
      );
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
