import { z } from 'zod';
import { createStore } from '@/shared/store';
import { readStorage, writeStorage } from '@/shared/storage';
import { parseJson, validItems } from '@/shared/schemas';

/** One finished print run, kept for the usage numbers. */
export interface UsageEntry {
  /** When it finished (ms). */
  at: number;
  printer: string;
  paperPresetId: string;
  mode: 'fronts' | 'backs' | 'calibration';
  /** Printed sides. Older records used the sheets field for this count. */
  sheets: number;
  /** New stock used, excluding sheets re-fed for a second pass. */
  physicalSheets?: number;
  /** Printed sides with a usable timing. Missing in older records. */
  timedSides?: number;
  /** Cards finished by this run (counted on the side that completes them). */
  cards: number;
  /** Time spent printing (ms). */
  ms: number;
  /** Estimated percent of each tank used, by tank name. */
  ink: Record<string, number>;
}

const KEY = 'pokeprint.usage';
const MAX_ENTRIES = 2000;

const entrySchema = z.object({
  at: z.number(),
  printer: z.string(),
  paperPresetId: z.string(),
  mode: z.enum(['fronts', 'backs', 'calibration']),
  sheets: z.number(),
  physicalSheets: z.number().optional(),
  timedSides: z.number().optional(),
  cards: z.number(),
  ms: z.number(),
  ink: z.record(z.string(), z.number()),
}) satisfies z.ZodType<UsageEntry>;

/** Every finished print run on this computer, oldest first. */
export const usageStore = createStore<UsageEntry[]>(
  parseJson(readStorage(KEY) ?? '[]', validItems(entrySchema)) ?? [],
  {
    onChange: (entries) => writeStorage(KEY, JSON.stringify(entries)),
  }
);

export function logUsage(entry: UsageEntry): void {
  if (entry.sheets === 0) return;
  usageStore.set((prev) => [...prev, entry].slice(-MAX_ENTRIES));
}

export function clearUsage(): void {
  usageStore.set([]);
}
