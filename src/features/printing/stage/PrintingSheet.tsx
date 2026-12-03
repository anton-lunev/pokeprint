import { useState, type CSSProperties } from 'react';
import { AlertTriangleIcon, CheckIcon, Loader2Icon, PauseIcon } from 'lucide-react';
import type { CardAsset, PrintSettings } from '@/shared/types';
import { SheetPreview } from '@/features/sheets/SheetPreview';
import { getPaperPreset } from '@/features/sheets/presets';
import { cn } from '@/shared/utils';
import type { RunMode, RunSheet } from '../printRun';

export type MachineState = 'printing' | 'waiting' | 'done' | 'idle';

/** Why the sheet isn't moving right now, said on the sheet itself. */
export interface SheetNote {
  tone: 'busy' | 'paused' | 'blocked';
  text: string;
}

interface SheetFaceProps {
  mode: RunMode;
  sheet: RunSheet;
  totalSheets: number;
  settings: PrintSettings;
  cardsById: Record<string, CardAsset>;
  back: CardAsset | null;
}

/** One sheet drawn as it prints: its front or back, or a stand-in for the alignment test page. */
export function SheetFace({ mode, sheet, totalSheets, settings, cardsById, back }: SheetFaceProps) {
  if (mode === 'calibration') {
    return (
      <div className="grid size-full place-items-center rounded-[6px] bg-white text-[11px] font-medium tracking-wide text-zinc-400 ring-1 ring-black/8">
        <svg viewBox="0 0 40 40" className="size-1/3 text-zinc-300" aria-hidden="true">
          <circle cx="20" cy="20" r="12" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M20 2v36M2 20h36" stroke="currentColor" strokeWidth="1.2" />
        </svg>
        <span className="sr-only">Alignment test page</span>
      </div>
    );
  }
  return (
    <SheetPreview
      side={mode === 'backs' ? 'back' : 'front'}
      sheetIndex={sheet.sheetIndex}
      totalSheets={totalSheets}
      cardIds={sheet.cardIds}
      settings={settings}
      cardsById={cardsById}
      backAsset={back}
      interactive={false}
    />
  );
}

/** Animation timing for a sheet printing now: expected time, and how far into it the sheet already is. */
export function sheetTiming(sheet: RunSheet, sheetMs: number, now: number): CSSProperties {
  const elapsed = sheet.startedAt === null ? 0 : Math.max(0, now - sheet.startedAt);
  return {
    '--sheet-ms': `${Math.round(sheetMs)}ms`,
    '--sheet-delay': `${-Math.round(elapsed)}ms`,
  } as CSSProperties;
}

const NOTE_ICON = { busy: Loader2Icon, paused: PauseIcon, blocked: AlertTriangleIcon };

interface PrintingSheetProps extends SheetFaceProps {
  state: MachineState;
  sheetMs: number;
  /** The printer reports a problem (no paper, jam…): the print head stops where it is. */
  blocked: boolean;
  /** Shown on the sheet while it is not printing. */
  note: SheetNote | null;
  /** The sheet that just came out, fading away as this one starts. */
  outgoing: RunSheet | null;
}

/**
 * The sheet on the print bed, whole and upright. The print head travels down it: the ink shows
 * above the head, and below it the paper is still blank. Keyed by sheet, so each new
 * sheet starts from the top; the timing is read once, when the sheet appears.
 */
export function PrintingSheet({ state, sheetMs, blocked, note, outgoing, ...face }: PrintingSheetProps) {
  const [mountedAt] = useState(() => Date.now());
  const paper = getPaperPreset(face.settings.paperPresetId);
  const style = {
    '--paper-ar': `${paper.widthMm / paper.heightMm}`,
    ...sheetTiming(face.sheet, sheetMs, mountedAt),
  } as CSSProperties;
  const NoteIcon = note ? NOTE_ICON[note.tone] : null;

  return (
    <div className="print-machine" style={style}>
      <div
        className="print-bed relative rounded-2xl bg-zinc-200/55 shadow-[0_24px_60px_-30px_rgb(0_0_0/0.35)] ring-1 ring-foreground/8 dark:bg-white/[0.04] dark:shadow-[0_30px_70px_-30px_rgb(0_0_0/0.9)] dark:ring-white/8"
        data-state={state === 'idle' ? 'waiting' : state}
        data-blocked={blocked || undefined}
      >
        <div className="print-rail print-rail-left" aria-hidden="true" />
        <div className="print-rail print-rail-right" aria-hidden="true" />

        <div className="print-paper relative">
          <div className="print-page absolute inset-0 overflow-hidden rounded-[6px]">
            <SheetFace {...face} />
            {/* Blank paper over the part not printed yet; the ink shows only where the head has been. */}
            <div className="print-veil absolute inset-0 bg-white" aria-hidden="true" />
          </div>

          {outgoing && (
            <div className="print-sheet-out absolute inset-0 overflow-hidden rounded-[6px]" aria-hidden="true">
              <SheetFace {...face} sheet={outgoing} />
            </div>
          )}

          <div className="print-head pointer-events-none absolute inset-0" aria-hidden="true">
            <div className="print-bar absolute top-0" />
            <div className="print-inkline absolute inset-x-0 top-0" />
            <div className="print-shuttle absolute inset-x-0 top-0">
              <div className="print-carriage absolute top-0 left-0" />
            </div>
          </div>

          {state === 'done' && (
            <span className="print-done absolute -top-2.5 -right-2.5 grid size-7 place-items-center rounded-full bg-emerald-500 text-white shadow-md ring-2 ring-background">
              <CheckIcon className="size-4" strokeWidth={3} />
            </span>
          )}

          {note && NoteIcon && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center p-3">
              <p
                className={cn(
                  'print-note flex max-w-full items-center gap-2 rounded-full py-1.5 pr-3.5 pl-3 text-[12.5px] leading-tight font-medium shadow-lg ring-1',
                  note.tone === 'blocked'
                    ? 'bg-red-600 text-white ring-red-700/40'
                    : 'bg-zinc-900/90 text-zinc-50 ring-white/10'
                )}
              >
                <NoteIcon className={cn('size-3.5 shrink-0', note.tone === 'busy' && 'animate-spin')} />
                {note.text}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
