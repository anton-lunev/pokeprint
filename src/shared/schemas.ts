import { z } from 'zod';
import type { PrintHistory, QueueEntry } from './types';

/**
 * Schemas for data that crosses a trust boundary: request bodies, files on disk and saved
 * browser state. Shared by the local server and the page, so both check the same shape.
 * (Relative imports only: the server bundles this file without the `@/` alias.)
 */

/** Parses JSON text and checks it against a schema; null when either step fails. */
export function parseJson<T>(text: string, schema: z.ZodType<T>): T | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const result = schema.safeParse(value);
  return result.success ? result.data : null;
}

/** An array that keeps its valid items and drops the rest; anything but an array becomes empty. */
export function validItems<T>(item: z.ZodType<T>) {
  return z
    .array(z.unknown())
    .catch([])
    .transform((items) =>
      items.flatMap((value) => {
        const result = item.safeParse(value);
        return result.success ? [result.data] : [];
      })
    );
}

export const queueEntrySchema = z.object({
  cardId: z.string().min(1),
  quantity: z.int().positive(),
}) satisfies z.ZodType<QueueEntry>;

/** The print history file in the Cards folder, keyed by card id. */
export const printHistorySchema = z.record(
  z.string(),
  z.object({ count: z.number(), lastPrintedAt: z.string() })
) satisfies z.ZodType<PrintHistory>;

/** Printer options for a print job (option name → value); the server still checks each against the printer. */
export const printerOptionsSchema = z.record(z.string(), z.string());

export const renameRequestSchema = z.object({ id: z.string(), newName: z.string().trim() });
