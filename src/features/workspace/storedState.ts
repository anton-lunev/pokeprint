import { z } from 'zod';
import type { PrintSettings, QueueEntry } from '@/shared/types';
import { clampGapMm } from '@/features/sheets/printLayout';
import { DEFAULT_SETTINGS as D } from '@/features/sheets/presets';
import { parseJson, queueEntrySchema, validItems } from '@/shared/schemas';

/**
 * Settings saved by this or an older version. A missing or invalid field falls back to its
 * default on its own, so one bad value doesn't reset the rest; unknown fields are dropped.
 */
export const settingsSchema = z.object({
  paperPresetId: z.string().catch(D.paperPresetId),
  cardSizePresetId: z.string().catch(D.cardSizePresetId),
  cardWidthMm: z.number().catch(D.cardWidthMm),
  cardHeightMm: z.number().catch(D.cardHeightMm),
  gapMm: z.number().catch(D.gapMm).transform(clampGapMm),
  scalePercent: z.number().catch(D.scalePercent),
  flipEdge: z.enum(['long', 'short']).catch(D.flipEdge),
  imageFitMode: z.enum(['stretch', 'contain-pad']).catch(D.imageFitMode),
  autoRotateLandscape: z.boolean().catch(D.autoRotateLandscape),
  backBleedMm: z.number().catch(D.backBleedMm),
  frontBleedMm: z.number().catch(D.frontBleedMm),
  backOffsetXMm: z.number().catch(D.backOffsetXMm),
  backOffsetYMm: z.number().catch(D.backOffsetYMm),
  cropMarks: z.enum(['corners', 'full', 'none']).catch(D.cropMarks),
  cropMarksOnBack: z.boolean().catch(D.cropMarksOnBack),
  fillAllBackSlots: z.boolean().catch(D.fillAllBackSlots),
  roundCornerGuides: z.boolean().catch(D.roundCornerGuides),
  showSheetFooter: z.boolean().catch(D.showSheetFooter),
  directPrint: z.boolean().catch(D.directPrint),
  printerName: z.string().catch(D.printerName),
  printerMediaType: z.string().catch(D.printerMediaType),
  printerQuality: z.string().catch(D.printerQuality),
  printerInputSlot: z.string().catch(D.printerInputSlot),
  openQueueOnPrint: z.boolean().catch(D.openQueueOnPrint),
}) satisfies z.ZodType<PrintSettings>;

const storedStateSchema = z.object({
  settings: settingsSchema.catch(D),
  queue: validItems(queueEntrySchema),
});

export interface StoredState {
  settings: PrintSettings;
  queue: QueueEntry[];
}

/** Reads the saved workspace, keeping whatever is still valid; defaults when nothing is. */
export function parseStoredState(raw: string | null): StoredState {
  return (raw && parseJson(raw, storedStateSchema)) || { settings: D, queue: [] };
}
