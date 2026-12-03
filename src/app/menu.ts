import type { PdfExportMode } from '@/shared/types';
import { desktop } from '@/shared/desktop';
import { switchedCardsFolder } from '@/features/library/cardActions';
import { refreshLibrary, requestImport } from '@/features/library/library.store';
import { output, printTestSide } from '@/features/printing/output.store';
import { openQueueWindow } from '@/features/printer/printQueue.store';

function handleMenuAction(action: string): void {
  switch (action) {
    case 'import':
      requestImport();
      break;
    // Output actions share the print-run guard and layout preflight with the on-screen buttons.
    case 'print-fronts':
      void output('fronts', 'print');
      break;
    case 'print-backs':
      void output('backs', 'print');
      break;
    case 'export-duplex':
    case 'export-fronts':
    case 'export-backs':
      void output(action.slice('export-'.length) as PdfExportMode, 'export');
      break;
    case 'print-test-front':
      printTestSide('front');
      break;
    case 'print-test-back':
      printTestSide('back');
      break;
    case 'open-queue':
      void openQueueWindow(false);
      break;
    case 'cards-folder-changed':
      void switchedCardsFolder();
      break;
    case 'cards-folder-updated':
      void refreshLibrary();
      break;
  }
}

/** Listens to the desktop app's menu for the lifetime of the page (no-op in a browser). */
export function listenToDesktopMenu(): void {
  desktop?.onMenu(handleMenuAction);
}
