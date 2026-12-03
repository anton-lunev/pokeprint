import { createStore } from '@/shared/store';
import { runStore } from './printRun.store';

/**
 * Whether the print view fills the canvas. It opens by itself when a print starts (and on launch
 * while one is still printing); switching to Sheets or Deck closes it.
 */
export const printStageStore = createStore<boolean>(runStore.get().current?.finishedAt === null);

export function showPrintStage(open: boolean): void {
  printStageStore.set(open);
}
