import { describe, expect, it } from 'vitest';
import type { PaperMargins, PrintSettings } from '@/shared/types';
import { DEFAULT_SETTINGS, PAPER_PRESETS } from './presets';
import {
  checkPrintableArea,
  describeMargins,
  describePrintableAreaFix,
  describePrintableAreaProblem,
  formatOverrunMm,
  outputTrimProblems,
  PAGE_MARGINS,
} from './printableArea';

// Canon TS8100 margins read from its PPD.
const PHOTO: PaperMargins = { top: 5, right: 3.4, bottom: 5, left: 3.4 };
const LETTER: PaperMargins = { top: 5, right: 6.4, bottom: 5, left: 6.4 };

function settingsFor(paperPresetId: string, patch: Partial<PrintSettings> = {}): PrintSettings {
  const preset = PAPER_PRESETS.find((p) => p.id === paperPresetId)!;
  return { ...DEFAULT_SETTINGS, paperPresetId, gapMm: preset.defaultGapMm, ...patch };
}

describe('checkPrintableArea', () => {
  it.each(PAPER_PRESETS.map((p) => p.id))('fits the Canon printable area with %s defaults', (id) => {
    const report = checkPrintableArea(settingsFor(id), id.startsWith('letter') ? LETTER : PHOTO);
    expect(report.problems).toEqual([]);
    expect(report.cutSlots).toEqual({ front: [], back: [] });
    expect(report.fix).toBeNull();
    expect(describePrintableAreaProblem(report)).toBeNull();
  });

  it('flags the top and bottom rows of a Letter sheet with a 3 mm gap', () => {
    // 3 × 88 + 2 × 3 = 270 mm on 279.4 mm paper leaves 4.7 mm, short of the 5 mm limit.
    const report = checkPrintableArea(settingsFor('letter-9up', { gapMm: 3 }), LETTER);
    expect(report.problems.map((p) => [p.side, p.edge])).toEqual([
      ['front', 'top'],
      ['front', 'bottom'],
      ['back', 'top'],
      ['back', 'bottom'],
    ]);
    for (const p of report.problems) expect(p.mm).toBeCloseTo(0.3);
    expect(report.cutSlots.front).toEqual([0, 1, 2, 6, 7, 8]);
    expect(report.cutSlots.back).toEqual([0, 1, 2, 6, 7, 8]);
    expect(report.causedByBackOffset).toBe(false);
    expect(report.fix).toEqual({ kind: 'gap', gapMm: 2.5 });
    expect(describePrintableAreaProblem(report)).toBe(
      "Cards at the top and bottom edges run 0.3 mm into the strip your printer can't print, so their edges would be cut."
    );
    expect(describePrintableAreaFix(report.fix!)).toBe('Use 2.5 mm gap');
  });

  it('accepts the suggested gap', () => {
    const report = checkPrintableArea(settingsFor('letter-9up', { gapMm: 2.5 }), LETTER);
    expect(report.problems).toEqual([]);
  });

  it('reports bleed in the strip as minor only', () => {
    // Letter at 2 mm: cards end 5.7 mm from the edge, but the 1 mm back bleed reaches 4.7 mm.
    const report = checkPrintableArea(settingsFor('letter-9up'), LETTER);
    expect(report.problems).toEqual([]);
    expect(report.minor.map((m) => [m.side, m.edge])).toEqual([
      ['back', 'top'],
      ['back', 'bottom'],
    ]);
    expect(report.minor[0].mm).toBeCloseTo(0.3);
  });

  it('blames the back shift when only the backs overrun', () => {
    // 4×6 cards sit 6.8 mm from the side; a 4 mm shift puts the backs at 2.8 mm.
    const report = checkPrintableArea(settingsFor('photo-4x6-2up', { backOffsetXMm: -4 }), PHOTO);
    expect(report.problems).toEqual([{ side: 'back', edge: 'left', mm: expect.closeTo(0.6), slotIndexes: [0, 1] }]);
    expect(report.cutSlots).toEqual({ front: [], back: [0, 1] });
    expect(report.causedByBackOffset).toBe(true);
    // One column, so the gap can't help; the cards must shrink a little.
    expect(report.fix).toEqual({ kind: 'scale', scalePercent: 98 });
    expect(describePrintableAreaProblem(report)).toBe(
      "On the back, cards at the left edge run 0.6 mm into the strip your printer can't print, so their edges would be cut. The back shift pushes them there."
    );
  });

  it('suggests a scale for a single card that is too wide', () => {
    const report = checkPrintableArea(
      settingsFor('photo-4x6-1up', { cardSizePresetId: 'custom', cardWidthMm: 96 }),
      PHOTO
    );
    expect(report.problems.map((p) => `${p.side} ${p.edge}`)).toEqual([
      'front right',
      'front left',
      'back right',
      'back left',
    ]);
    expect(report.fix).toEqual({ kind: 'scale', scalePercent: 98 });
    expect(describePrintableAreaFix(report.fix!)).toBe('Scale to 98%');
  });

  it('offers no fix when nothing reasonable fits', () => {
    const report = checkPrintableArea(
      settingsFor('photo-4x6-1up', { cardSizePresetId: 'custom', cardWidthMm: 120 }),
      PHOTO
    );
    expect(report.problems.length).toBeGreaterThan(0);
    expect(report.fix).toBeNull();
  });
});

describe('wording', () => {
  it('rounds overruns up so they never read as zero', () => {
    expect(formatOverrunMm(0.04)).toBe('0.1');
    expect(formatOverrunMm(0.3000001)).toBe('0.3');
  });

  it('summarises margins', () => {
    expect(describeMargins(PHOTO)).toBe('5 mm at the top and bottom, 3.4 mm at the sides');
    expect(describeMargins({ top: 3, right: 3, bottom: 3, left: 3 })).toBe('3 mm on every side');
    expect(describeMargins({ top: 3, right: 4, bottom: 12, left: 4 })).toBe(
      '3 mm top, 12 mm bottom, 4 mm left, 4 mm right'
    );
  });
});

it('ignores unoccupied bottom rows unless the shared back fills them', () => {
  const settings = settingsFor('letter-9up', { gapMm: 3, fillAllBackSlots: false });
  const margins = { top: 0, left: 0, right: 0, bottom: 10 };
  const sheets = [{ sheetIndex: 0, cardIds: ['card'] }];
  expect(checkPrintableArea(settings, margins, sheets).problems).toEqual([]);
  expect(checkPrintableArea({ ...settings, fillAllBackSlots: true }, margins, sheets).problems).toMatchObject([
    { side: 'back', edge: 'bottom' },
  ]);
});

it('rejects only the output side with trim outside the PDF page', () => {
  const settings = settingsFor('photo-4x6-2up', { backOffsetYMm: 20, fillAllBackSlots: false });
  const one = [{ sheetIndex: 0, cardIds: ['a'] }];
  const two = [{ sheetIndex: 0, cardIds: ['a', 'b'] }];
  expect(outputTrimProblems(settings, two, 'fronts', PAGE_MARGINS)).toEqual([]);
  expect(outputTrimProblems(settings, one, 'backs', PAGE_MARGINS)).toEqual([]);
  expect(outputTrimProblems(settings, two, 'backs', PAGE_MARGINS)).toMatchObject([{ side: 'back', edge: 'bottom' }]);
});

it('finds a bounded gap fix for enormous legacy gaps', async () => {
  const { settingsSchema } = await import('@/features/workspace/storedState');
  const settings = settingsFor('letter-9up', { gapMm: Number.MAX_VALUE });
  expect(settingsSchema.parse(settings).gapMm).toBe(50);
  expect(checkPrintableArea(settings, LETTER).fix).toEqual({ kind: 'gap', gapMm: 2.5 });
});
