import type { CardAsset, PrinterInfo, PrintSettings, QueueEntry, SheetGeometry, SheetPlan } from '@/shared/types';
import { pickPrinter, resolveDirectPrint, type DirectPrintTarget } from '@/features/printer/printer';
import { computeSheetGeometry, expandQueueToSheets } from '@/features/sheets/printLayout';
import { reuseList, useStore } from '@/shared/store';
import { libraryStore, type LibraryState } from '@/features/library/library.store';
import { printersStore } from '@/features/printer/printers.store';
import { sortCards, type SortMode } from '@/features/library/cardOrder';
import { cardOrderStore, folderOrder, sortStore } from '@/features/library/cardOrder.store';
import { countCards, selectionStore, settingsStore } from './workspace.store';

/** Everything the sheets, print buttons and print actions derive from settings, selection, cards and printers. */
export interface Workspace {
  settings: PrintSettings;
  cards: CardAsset[];
  /** The cards in grid order (the chosen sort, or the order they were dragged into). */
  sortedCards: CardAsset[];
  back: CardAsset | null;
  cardsDir: string | null;
  loading: boolean;
  uploading: boolean;
  cardsById: Record<string, CardAsset>;
  /** The selection without cards whose files are gone, in grid order (the order the sheets use). */
  liveQueue: QueueEntry[];
  /** Selected entries before missing files are filtered out for the preview. */
  selection: QueueEntry[];
  /** The selected cards themselves, in grid order. */
  selectedCards: CardAsset[];
  quantities: Record<string, number>;
  geometry: SheetGeometry;
  slotsPerSheet: number;
  sheets: SheetPlan[];
  cardCount: number;
  emptySlots: number;
  paperLabel: string;
  printers: PrinterInfo[] | null;
  directTarget: DirectPrintTarget | null;
  /** The printer jobs go to and whose queue is shown. */
  queuePrinter: PrinterInfo | null;
  queuePrinterName: string | null;
  /** Identifies what a printed fronts batch looked like, so backs can be checked against it. */
  batchKey: string;
}

/** Keeps the previous sheet objects whose cards did not change, so their previews need not re-render. */
function reuseSheets(prev: SheetPlan[] | undefined, next: SheetPlan[]): SheetPlan[] {
  return next.map((sheet, i) => {
    const old = prev?.[i];
    const same = old && old.sheetIndex === sheet.sheetIndex && reuseList(old.cardIds, sheet.cardIds) === old.cardIds;
    return same ? old : sheet;
  });
}

/** Identifies what a printed fronts batch looked like, so backs can be checked against it. */
function batchKeyOf(
  liveQueue: QueueEntry[],
  cardsDir: string | null,
  back: CardAsset | null,
  settings: PrintSettings
): string {
  return JSON.stringify({
    q: liveQueue,
    dir: cardsDir,
    b: back?.url ?? '',
    p: settings.paperPresetId,
    w: settings.cardWidthMm,
    h: settings.cardHeightMm,
    g: settings.gapMm,
    f: settings.flipEdge,
    s: settings.scalePercent,
    frontBleed: settings.frontBleedMm,
    backBleed: settings.backBleedMm,
    backX: settings.backOffsetXMm,
    backY: settings.backOffsetYMm,
    fillBacks: settings.fillAllBackSlots,
  });
}

function derive(
  settings: PrintSettings,
  selection: QueueEntry[],
  library: LibraryState,
  printers: PrinterInfo[] | null,
  sort: SortMode,
  orders: Record<string, string[]>,
  previous: Workspace | undefined
): Workspace {
  const { cards, back, loading } = library;
  // Rebuilt only when the cards change, so selection clicks keep it (and the sheet previews) stable.
  const cardsById =
    previous?.cards === cards ? previous.cardsById : Object.fromEntries<CardAsset>(cards.map((c) => [c.id, c]));
  const sortedCards = reuseList(previous?.sortedCards, sortCards(cards, sort, folderOrder(orders, library.cardsDir)));
  const rank = new Map(sortedCards.map((c, i) => [c.id, i]));
  const liveQueue = loading
    ? selection
    : reuseList(
        previous?.liveQueue,
        selection.filter((q) => cardsById[q.cardId]).sort((a, b) => rank.get(a.cardId)! - rank.get(b.cardId)!)
      );
  const geometry = computeSheetGeometry(settings);
  const slotsPerSheet = geometry.paperPreset.cols * geometry.paperPreset.rows;
  const sheets = reuseSheets(previous?.sheets, expandQueueToSheets(liveQueue, slotsPerSheet));
  const queuePrinter = printers ? pickPrinter(printers, settings.printerName) : null;
  const lastSheet = sheets.at(-1);
  return {
    settings,
    cards,
    sortedCards,
    back,
    cardsDir: library.cardsDir,
    loading,
    uploading: library.uploads > 0,
    cardsById,
    liveQueue,
    selection,
    selectedCards: reuseList(
      previous?.selectedCards,
      liveQueue.map((q) => cardsById[q.cardId]).filter((c): c is CardAsset => Boolean(c))
    ),
    quantities: Object.fromEntries(liveQueue.map((q) => [q.cardId, q.quantity])),
    geometry,
    slotsPerSheet,
    sheets,
    cardCount: countCards(liveQueue),
    emptySlots: lastSheet ? slotsPerSheet - lastSheet.cardIds.length : 0,
    paperLabel: geometry.paperPreset.shortLabel.split(' ·')[0],
    printers,
    directTarget: resolveDirectPrint(printers ?? [], settings, geometry.paperPreset),
    queuePrinter,
    queuePrinterName: queuePrinter?.name ?? null,
    batchKey: batchKeyOf(liveQueue, library.cardsDir, back, settings),
  };
}

const inputs = [settingsStore, selectionStore, libraryStore, printersStore, sortStore, cardOrderStore] as const;
let last: { key: unknown[]; value: Workspace } | null = null;

/** The current workspace, derived once per change of its inputs and shared by components and actions. */
export function getWorkspace(): Workspace {
  const key = inputs.map((store) => store.get());
  if (!last || key.some((value, i) => value !== last!.key[i])) {
    const [settings, selection, library, printers, sort, orders] = key as [
      PrintSettings,
      QueueEntry[],
      LibraryState,
      PrinterInfo[] | null,
      SortMode,
      Record<string, string[]>,
    ];
    last = { key, value: derive(settings, selection, library, printers, sort, orders, last?.value) };
  }
  return last.value;
}

function subscribe(listener: () => void): () => void {
  const unsubscribers = inputs.map((store) => store.subscribe(listener));
  return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
}

const workspaceSource = { get: getWorkspace, subscribe };
const whole = (workspace: Workspace) => workspace;

/** The workspace, or one stable slice of it (re-rendering only when that slice changes). */
export function useWorkspace(): Workspace;
export function useWorkspace<S>(select: (workspace: Workspace) => S): S;
export function useWorkspace<S>(select?: (workspace: Workspace) => S): Workspace | S {
  return useStore<Workspace, Workspace | S>(workspaceSource, select ?? whole);
}
