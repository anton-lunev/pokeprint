import type { PrintHistory } from '@/shared/types';
import { jsonOrThrow } from '@/shared/api';
import { printHistorySchema } from '@/shared/schemas';
import { historyOpsResultSchema, type HistoryOp, type HistoryOpsResult } from './historyOps';

/** Headers naming the cards folder the page is showing; the server refuses (409) a request meant for another one. */
export function folderHeaders(folder: string | null | undefined): Record<string, string> {
  return folder ? { 'X-PokePrint-Folder': encodeURIComponent(folder) } : {};
}

/** Thrown when the server's cards folder is not the one the request was made for. */
export class FolderChangedError extends Error {}

export async function fetchPrintHistory(folder?: string | null): Promise<PrintHistory> {
  const res = await fetch('/api/cards/history', { headers: folderHeaders(folder) });
  if (res.status === 409) throw new FolderChangedError('The cards folder changed');
  return printHistorySchema.parse(await jsonOrThrow(res, 'Failed to load print history'));
}

/** Applies changes to the history file on the server; answers with the history as saved there. */
export async function sendHistoryOps(ops: readonly HistoryOp[], folder?: string | null): Promise<HistoryOpsResult> {
  const res = await fetch('/api/cards/history/ops', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-PokePrint': '1', ...folderHeaders(folder) },
    body: JSON.stringify({ ops }),
  });
  if (res.status === 409) throw new FolderChangedError('The cards folder changed');
  return historyOpsResultSchema.parse(await jsonOrThrow(res, 'Failed to save print history'));
}
