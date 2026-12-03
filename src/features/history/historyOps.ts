import { z } from 'zod';
import type { PrintHistory, PrintRecord } from '../../shared/types';

/**
 * Small, self-describing changes to the print history. The server applies them to the file under a
 * lock, so two windows (or a print run and an Undo) never overwrite each other's records; the page
 * applies the same functions optimistically while the request is in flight.
 * (Relative imports only: the server bundles this file without the `@/` alias.)
 */

/** A card id is its plain file name; `__proto__` would not land as an own key, so it is refused. */
const cardIdSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((id) => id !== '__proto__' && id !== '.' && id !== '..' && !/[/\\\0]/.test(id), 'Invalid card id');

const timestampSchema = z.string().min(1).max(64);

const printRecordSchema = z.object({
  count: z.number().min(0).max(1_000_000_000),
  lastPrintedAt: z.string().max(64),
}) satisfies z.ZodType<PrintRecord>;

const historyOpSchema = z.discriminatedUnion('op', [
  /** Adds printed copies and stamps the time. */
  z.object({
    op: z.literal('add'),
    id: cardIdSchema,
    quantity: z.int().positive().max(100_000),
    timestamp: timestampSchema,
  }),
  /** Marks a card as printed, keeping its count (at least 1). */
  z.object({ op: z.literal('mark'), id: cardIdSchema, timestamp: timestampSchema }),
  /** Puts a record back exactly (Undo). */
  z.object({ op: z.literal('set'), id: cardIdSchema, record: printRecordSchema }),
  /** Forgets a card's record. */
  z.object({ op: z.literal('delete'), id: cardIdSchema }),
]);

export type HistoryOp = z.infer<typeof historyOpSchema>;

export const historyOpsRequestSchema = z.object({ ops: z.array(historyOpSchema).min(1).max(5000) });

/** Each touched card's record before the first op on it (null: it had none). */
export type HistoryPrevious = Record<string, PrintRecord | null>;

export interface HistoryOpsResult {
  history: PrintHistory;
  previous: HistoryPrevious;
}

export const historyOpsResultSchema = z.object({
  history: z.record(z.string(), printRecordSchema),
  previous: z.record(z.string(), printRecordSchema.nullable()),
});

/** A card's record, or undefined when it has none (inherited keys such as `constructor` do not count). */
export const recordOf = (history: PrintHistory, id: string): PrintRecord | undefined =>
  Object.hasOwn(history, id) ? history[id] : undefined;

/** Applies ops in order to a copy of `history`; the input is never changed. */
export function applyHistoryOps(history: PrintHistory, ops: readonly HistoryOp[]): HistoryOpsResult {
  const next: PrintHistory = { ...history };
  const previous: HistoryPrevious = {};
  for (const op of ops) {
    if (op.id === '__proto__') continue;
    const current = recordOf(next, op.id);
    if (!Object.hasOwn(previous, op.id)) previous[op.id] = current ?? null;
    switch (op.op) {
      case 'add':
        next[op.id] = { count: (current?.count ?? 0) + op.quantity, lastPrintedAt: op.timestamp };
        break;
      case 'mark':
        next[op.id] = { count: Math.max(1, current?.count ?? 0), lastPrintedAt: op.timestamp };
        break;
      case 'set':
        next[op.id] = { count: op.record.count, lastPrintedAt: op.record.lastPrintedAt };
        break;
      case 'delete':
        delete next[op.id];
        break;
    }
  }
  return { history: next, previous };
}
