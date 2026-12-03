import { toast } from 'sonner';
import type { PrintHistory, QueueEntry } from '@/shared/types';
import { fetchPrintHistory, FolderChangedError, sendHistoryOps } from '@/features/history/api';
import { applyHistoryOps, recordOf, type HistoryOp, type HistoryOpsResult } from '@/features/history/historyOps';
import { errorMessage, plural } from '@/shared/format';
import { createStore } from '@/shared/store';
import { countCards } from '@/features/workspace/workspace.store';
import { libraryStore } from '@/features/library/library.store';

/**
 * Which cards have been printed, keyed by card id. This module is its only writer.
 *
 * Changes are sent to the server as small ops (add, mark, set, delete) that it applies to the file
 * under a lock, so nothing here ever writes the whole history back: a failed or unfinished load can
 * never wipe what is on disk, and two windows cannot overwrite each other's records.
 */
export const historyStore = createStore<PrintHistory>({}, { init: () => void reloadHistory() });

/** The history as the server last reported it (the store adds the changes still on their way). */
let confirmed: PrintHistory = {};

interface PendingChange {
  /** Builds the ops; called again right before sending, so an Undo uses the latest known records. */
  build: () => HistoryOp[];
  /** What is shown meanwhile. */
  ops: HistoryOp[];
  /** The cards folder the change was made in; the server refuses it if that is no longer current. */
  folder: string | null;
  onSaved?: (result: HistoryOpsResult) => void;
}

const pending: PendingChange[] = [];
/** Loads and changes run one at a time, in order, so a slow answer never replaces a newer one. */
let chain: Promise<void> = Promise.resolve();

function enqueue(task: () => Promise<void>): Promise<void> {
  const run = chain.then(task, task);
  chain = run.catch(() => undefined);
  return run;
}

/** Shows the server's history with the not-yet-confirmed changes applied on top. */
function show(): void {
  let view = confirmed;
  for (const change of pending) view = applyHistoryOps(view, change.ops).history;
  historyStore.set(view);
}

const currentFolder = () => libraryStore.get().cardsDir;

async function load(): Promise<void> {
  try {
    confirmed = await fetchPrintHistory();
  } catch (err) {
    confirmed = {};
    toast.error('Could not load print history', { description: errorMessage(err) });
  }
  show();
}

/** Loads the history from disk, after any change still being saved. */
export function reloadHistory(): Promise<void> {
  return enqueue(load);
}

/** Records a change: shown at once, then saved by the server, which answers with the history as saved. */
function change(build: () => HistoryOp[], onSaved?: (result: HistoryOpsResult) => void): void {
  const ops = build();
  if (ops.length === 0) return;
  const entry: PendingChange = { build, ops, folder: currentFolder(), onSaved };
  pending.push(entry);
  show();
  void enqueue(async () => {
    try {
      const latest = entry.build();
      if (latest.length > 0) {
        const result = await sendHistoryOps(latest, entry.folder);
        confirmed = result.history;
        entry.onSaved?.(result);
      }
      pending.splice(pending.indexOf(entry), 1);
      show();
    } catch (err) {
      pending.splice(pending.indexOf(entry), 1);
      toast.error('Could not save print history', {
        description:
          err instanceof FolderChangedError ? 'The cards folder changed before it was saved.' : errorMessage(err),
      });
      // Show what is really on disk rather than a change that was not saved.
      await load();
    }
  });
}

/** The records some cards had before a change, so it can be undone. */
export type HistoryUndo = Record<string, PrintHistory[string] | undefined>;

/** Fills an undo record with what the server really had, in case the page had not loaded it yet. */
function fillFromServer(before: HistoryUndo, result: HistoryOpsResult): void {
  for (const id of Object.keys(before)) {
    if (Object.hasOwn(result.previous, id)) before[id] = result.previous[id] ?? undefined;
  }
}

/** Puts back the records captured before one or more print-history changes. */
export function undoPrinted(before: HistoryUndo): void {
  change(() =>
    Object.entries(before).map(([id, record]): HistoryOp =>
      record
        ? { op: 'set', id, record: { count: record.count, lastPrintedAt: record.lastPrintedAt } }
        : { op: 'delete', id }
    )
  );
}

/** Adds printed cards to the history without a message; returns what to restore to undo it. */
export function addPrinted(entries: readonly QueueEntry[]): HistoryUndo {
  const before: HistoryUndo = {};
  if (entries.length === 0) return before;
  const now = new Date().toISOString();
  const current = historyStore.get();
  for (const q of entries) {
    if (!(q.cardId in before)) before[q.cardId] = recordOf(current, q.cardId);
  }
  const ops = entries.map((q): HistoryOp => ({ op: 'add', id: q.cardId, quantity: q.quantity, timestamp: now }));
  change(
    () => ops,
    (result) => fillFromServer(before, result)
  );
  return before;
}

/** Adds a finished batch to the history, with an Undo that reverts only these cards. */
export function recordPrinted(entries: QueueEntry[]): void {
  if (entries.length === 0) return;
  const before = addPrinted(entries);
  toast.success(`Marked ${plural(countCards(entries), 'card')} as printed`, {
    action: { label: 'Undo', onClick: () => undoPrinted(before) },
  });
}

/** Marks cards as printed (keeping their counts) or not printed; returns an Undo that puts their records back. */
export function setPrinted(ids: readonly string[], printed: boolean): () => void {
  const before: HistoryUndo = {};
  const current = historyStore.get();
  for (const id of ids) before[id] = recordOf(current, id);
  const now = new Date().toISOString();
  const ops = ids.map((id): HistoryOp => (printed ? { op: 'mark', id, timestamp: now } : { op: 'delete', id }));
  change(
    () => ops,
    (result) => fillFromServer(before, result)
  );
  return () => undoPrinted(before);
}

/** Mirrors a rename the server already applied to the history file. */
export function renameInHistory(oldId: string, newId: string): void {
  if (oldId !== newId && Object.hasOwn(confirmed, oldId)) {
    const next = { ...confirmed, [newId]: confirmed[oldId] };
    delete next[oldId];
    confirmed = next;
  }
  show();
}
