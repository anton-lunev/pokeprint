import type { PrinterInfo } from '@/shared/types';
import { fetchPrinters } from '@/features/printer/api';
import { createStore } from '@/shared/store';

/** Printers set up on this computer; null until the first scan finishes. */
export const printersStore = createStore<PrinterInfo[] | null>(null, { init: () => refreshPrinters() });

export function refreshPrinters(): void {
  fetchPrinters()
    .then((printers) => printersStore.set(printers))
    .catch(() => printersStore.set([]));
}
