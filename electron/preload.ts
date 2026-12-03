import { contextBridge, ipcRenderer } from 'electron';

/** The small, fixed set of native features the page may use. */
const api = {
  chooseCardsFolder: (): Promise<string | null> => ipcRenderer.invoke('pokeprint:choose-cards-folder'),
  revealCardsFolder: (): Promise<string> => ipcRenderer.invoke('pokeprint:reveal-cards-folder'),
  revealCard: (filename: string): Promise<void> => ipcRenderer.invoke('pokeprint:reveal-card', filename),
  trashCard: (filename: string): Promise<void> => ipcRenderer.invoke('pokeprint:trash-card', filename),
  /** Moves a Sky backdrop the user added (Backdrops/Light or Backdrops/Dark) to the Trash. */
  trashBackdrop: (mode: 'light' | 'dark', filename: string): Promise<void> =>
    ipcRenderer.invoke('pokeprint:trash-backdrop', mode, filename),
  setBadge: (count: number): Promise<void> => ipcRenderer.invoke('pokeprint:set-badge', count),
  notify: (title: string, body?: string): Promise<void> => ipcRenderer.invoke('pokeprint:notify', title, body),
  openPdf: (bytes: Uint8Array, name: string): Promise<void> => ipcRenderer.invoke('pokeprint:open-pdf', bytes, name),
  /** Asks where to save a PDF; the saved path, or null when cancelled. */
  savePdf: (bytes: Uint8Array, name: string): Promise<string | null> =>
    ipcRenderer.invoke('pokeprint:save-pdf', bytes, name),
  revealSavedFile: (file: string): Promise<void> => ipcRenderer.invoke('pokeprint:reveal-saved-file', file),
  /** Moves the window's traffic lights by this many px from their usual place, to line up with the title bar. */
  moveTrafficLights: (dx: number, dy: number): Promise<void> =>
    ipcRenderer.invoke('pokeprint:move-traffic-lights', dx, dy),
  onMenu: (callback: (action: string) => void): (() => void) => {
    const listener = (_event: unknown, action: string) => callback(action);
    ipcRenderer.on('pokeprint:menu', listener);
    return () => ipcRenderer.removeListener('pokeprint:menu', listener);
  },
};

contextBridge.exposeInMainWorld('pokeprint', api);

export type DesktopApi = typeof api;
