import { toast } from 'sonner';
import { z } from 'zod';
import type { PrintSettings, QueueEntry, SheetPlan } from '@/shared/types';
import type { FrozenPrintTarget } from '@/features/printer/printer';
import { createStore } from '@/shared/store';
import { parseJson, queueEntrySchema } from '@/shared/schemas';
import { readStorage, writeStorage } from '@/shared/storage';
import { recordPrinted } from '@/features/history/history.store';
import { libraryStore } from '@/features/library/library.store';
import { settingsSchema } from '@/features/workspace/storedState';
import { logUsage } from '@/features/stats/usage.store';
import { countCards, renameEntries } from '@/features/workspace/workspace.store';

export type BatchStage = 'idle' | 'fronts-printing' | 'fronts-done' | 'backs-printing' | 'confirm' | 'complete';
export type PrintMode = 'fronts' | 'backs';
export type SubmitOutcome = 'tracking' | 'untracked' | 'dialog';
export type JobOutcome = 'completed' | 'canceled' | 'failed' | 'unknown';

export interface FrontPassPlan {
  settings: PrintSettings;
  sheets: SheetPlan[];
  target: FrozenPrintTarget | null;
  backUrl: string | null;
}

export interface BatchSnapshot {
  id: number;
  key: string;
  entries: QueueEntry[];
  hasBack: boolean;
  cardsDir: string | null;
  /** Present when the original fronts plan was recorded. */
  plan?: FrontPassPlan;
}

export interface BatchState {
  stage: BatchStage;
  /** The original front-pass snapshot, kept through back-pass retries. */
  batch: BatchSnapshot | null;
  pending: { mode: PrintMode; snapshot: BatchSnapshot } | null;
  printedCount: number;
  activeRunId?: number;
  completedBacks?: number[];
}

export type BatchEvent =
  | { type: 'submitted'; mode: PrintMode; outcome: SubmitOutcome; snapshot: BatchSnapshot }
  | {
      type: 'jobFinished';
      batchId: number;
      mode: PrintMode;
      outcome: JobOutcome;
      printedCount: number;
      completedSheetIndices?: number[];
    }
  | { type: 'confirmed'; printedCount: number }
  | { type: 'notPrinted' }
  | { type: 'reset' };

const IDLE: BatchState = { stage: 'idle', batch: null, pending: null, printedCount: 0 };

function partialBackPass(state: BatchState, completed: readonly number[]): BatchState {
  return {
    ...state,
    stage: 'fronts-done',
    pending: null,
    activeRunId: undefined,
    completedBacks: [...new Set([...(state.completedBacks ?? []), ...completed])],
  };
}

function completeBackPass(state: BatchState, completed: readonly number[], printedCount: number): BatchState {
  return {
    ...partialBackPass(state, completed),
    stage: 'complete',
    printedCount: state.batch ? countCards(state.batch.entries) : printedCount,
  };
}

export function batchReducer(state: BatchState, event: BatchEvent): BatchState {
  switch (event.type) {
    case 'submitted': {
      const { mode, outcome, snapshot } = event;
      const base = mode === 'fronts' || !state.batch ? { ...IDLE, batch: snapshot } : state;
      if (outcome === 'tracking') {
        return {
          ...base,
          stage: mode === 'fronts' ? 'fronts-printing' : 'backs-printing',
          activeRunId: snapshot.id,
          pending: null,
        };
      }
      return { ...base, stage: 'confirm', activeRunId: undefined, pending: { mode, snapshot } };
    }
    case 'jobFinished': {
      const printing = event.mode === 'fronts' ? 'fronts-printing' : 'backs-printing';
      if (state.stage !== printing || state.activeRunId !== event.batchId || !state.batch) return state;
      if (event.mode === 'backs') {
        const completed = event.completedSheetIndices ?? [];
        return event.outcome === 'completed'
          ? completeBackPass(state, completed, event.printedCount)
          : partialBackPass(state, completed);
      }
      if (event.outcome !== 'completed') return IDLE;
      return {
        ...state,
        stage: state.batch.hasBack ? 'fronts-done' : 'complete',
        activeRunId: undefined,
        printedCount: state.batch.hasBack ? 0 : event.printedCount,
      };
    }
    case 'confirmed':
      if (!state.pending) return state;
      if (state.pending.mode === 'fronts' && state.pending.snapshot.hasBack) {
        return { ...state, stage: 'fronts-done', pending: null };
      }
      if (state.pending.mode === 'backs') {
        return completeBackPass(
          state,
          remainingBackSheets(state).map((s) => s.sheetIndex),
          event.printedCount
        );
      }
      return { ...state, stage: 'complete', pending: null, printedCount: event.printedCount };
    case 'notPrinted':
      if (!state.pending) return state;
      return state.pending.mode === 'backs' ? { ...state, stage: 'fronts-done', pending: null } : IDLE;
    case 'reset':
      return IDLE;
  }
}

export const batchSnapshotSchema = z.object({
  id: z.number(),
  key: z.string(),
  entries: z.array(queueEntrySchema),
  hasBack: z.boolean(),
  cardsDir: z.string().nullable(),
  plan: z
    .object({
      settings: settingsSchema,
      sheets: z.array(z.object({ sheetIndex: z.number(), cardIds: z.array(z.string()) })),
      target: z.object({ printer: z.string(), options: z.record(z.string(), z.string()) }).nullable(),
      backUrl: z.string().nullable(),
    })
    .optional(),
}) satisfies z.ZodType<BatchSnapshot>;

const BATCH_KEY = 'pokeprint.printBatch';
const batchSchema = z.object({
  stage: z.enum(['idle', 'fronts-printing', 'fronts-done', 'backs-printing', 'confirm', 'complete']),
  batch: batchSnapshotSchema.nullable(),
  pending: z.object({ mode: z.enum(['fronts', 'backs']), snapshot: batchSnapshotSchema }).nullable(),
  printedCount: z.number(),
  activeRunId: z.number().optional(),
  completedBacks: z.array(z.number()).optional(),
}) satisfies z.ZodType<BatchState>;

export const batchStore = createStore<BatchState>(parseJson(readStorage(BATCH_KEY) ?? 'null', batchSchema) ?? IDLE, {
  onChange: (state) => writeStorage(BATCH_KEY, JSON.stringify(state)),
});

export function dispatchBatch(event: BatchEvent): void {
  batchStore.set((state) => batchReducer(state, event));
}

/** Unresolved originals in the same order the fronts plan used. */
export function remainingBackSheets(state: BatchState): SheetPlan[] {
  const done = new Set(state.completedBacks);
  return state.batch?.plan?.sheets.filter((sheet) => !done.has(sheet.sheetIndex)) ?? [];
}

export function renameInSnapshot(snapshot: BatchSnapshot, oldId: string, newId: string): BatchSnapshot {
  const plan = snapshot.plan && {
    ...snapshot.plan,
    sheets: snapshot.plan.sheets.map((sheet) => ({
      ...sheet,
      cardIds: sheet.cardIds.map((id) => (id === oldId ? newId : id)),
    })),
  };
  return { ...snapshot, plan, entries: renameEntries(snapshot.entries, oldId, newId) };
}

export function renameInBatch(oldId: string, newId: string): void {
  batchStore.set((state) => ({
    ...state,
    batch: state.batch && renameInSnapshot(state.batch, oldId, newId),
    pending: state.pending && { ...state.pending, snapshot: renameInSnapshot(state.pending.snapshot, oldId, newId) },
  }));
}

export function isPrinting(stage: BatchStage): boolean {
  return stage === 'fronts-printing' || stage === 'backs-printing';
}

/** The user confirmed that a dialog print came out. */
export function confirmPrinted(): void {
  const state = batchStore.get();
  const { pending } = state;
  if (!pending) return;
  const { snapshot, mode } = pending;
  const finishesCards = mode === 'backs' || !snapshot.hasBack;
  const printedCount = finishesCards ? countCards(snapshot.entries) : 0;
  const paired = mode === 'backs' && state.batch?.id !== snapshot.id;
  const plan = snapshot.plan;
  if (plan) {
    const sides = paired ? remainingBackSheets(state).length : plan.sheets.length;
    logUsage({
      at: Date.now(),
      printer: 'System print dialog',
      paperPresetId: plan.settings.paperPresetId,
      mode,
      sheets: sides,
      physicalSheets: paired ? 0 : sides,
      cards: printedCount,
      ms: 0,
      ink: {},
    });
  }
  if (finishesCards) {
    if (snapshot.cardsDir === libraryStore.get().cardsDir) recordPrinted(snapshot.entries);
    else
      toast('Printed cards from another folder', {
        description: 'Print history updates apply to the open cards folder.',
      });
  }
  dispatchBatch({ type: 'confirmed', printedCount });
}
