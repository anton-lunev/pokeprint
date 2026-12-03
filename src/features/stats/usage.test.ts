import { describe, expect, it } from 'vitest';
import { PAPER_PRESETS } from '@/features/sheets/presets';
import type { UsageEntry } from './usage.store';
import { byPaper, formatDuration, sheetsPerWeek, summarizeUsage, totals, weekStart } from './usage';

const PAPER_A = PAPER_PRESETS[0];
const PAPER_B = PAPER_PRESETS[1];

function entry(at: Date, over: Partial<UsageEntry> = {}): UsageEntry {
  return {
    at: at.getTime(),
    printer: 'Canon_TS8100',
    paperPresetId: PAPER_A.id,
    mode: 'fronts',
    sheets: 1,
    cards: 2,
    ms: 60_000,
    ink: {},
    ...over,
  };
}

// Saturday 29 Nov 2026, 15:00 local time.
const NOW = new Date(2026, 10, 29, 15).getTime();

describe('weekStart', () => {
  it('goes back to Monday midnight', () => {
    expect(new Date(weekStart(NOW))).toEqual(new Date(2026, 10, 23));
  });

  it('keeps a Monday in its own week and puts Sunday in the week before', () => {
    expect(new Date(weekStart(new Date(2026, 10, 23, 0, 0, 1).getTime()))).toEqual(new Date(2026, 10, 23));
    expect(new Date(weekStart(new Date(2026, 10, 22, 23, 59).getTime()))).toEqual(new Date(2026, 10, 16));
  });

  it('starts weeks at midnight across a daylight-saving change', () => {
    const start = new Date(weekStart(new Date(2026, 2, 31, 12).getTime()));
    expect([start.getHours(), start.getMinutes(), start.getDay()]).toEqual([0, 0, 1]);
  });
});

describe('totals', () => {
  it('adds sheets, cards, time and ink per tank', () => {
    const t = totals([
      entry(new Date(NOW), { sheets: 2, cards: 4, ms: 1000, ink: { Cyan: 1.5, Yellow: 2 } }),
      entry(new Date(NOW), { sheets: 1, cards: 0, ms: 500, ink: { Cyan: 0.5, Magenta: 1 } }),
    ]);
    expect(t).toEqual({ runs: 2, sheets: 3, sides: 3, cards: 4, ms: 1500, ink: { Cyan: 2, Yellow: 2, Magenta: 1 } });
    expect(Object.keys(t.ink)).toEqual(['Cyan', 'Yellow', 'Magenta']);
  });

  it('is all zeros for nothing', () => {
    expect(totals([])).toEqual({ runs: 0, sheets: 0, sides: 0, cards: 0, ms: 0, ink: {} });
  });
});

describe('byPaper', () => {
  it('groups by paper with its short label, most used first', () => {
    const rows = byPaper([
      entry(new Date(NOW), { paperPresetId: PAPER_A.id, sheets: 1, cards: 2 }),
      entry(new Date(NOW), { paperPresetId: PAPER_B.id, sheets: 3, cards: 3 }),
      entry(new Date(NOW), { paperPresetId: PAPER_A.id, sheets: 1, cards: 2 }),
    ]);
    expect(rows).toEqual([
      { paperPresetId: PAPER_B.id, label: PAPER_B.shortLabel, sheets: 3, cards: 3 },
      { paperPresetId: PAPER_A.id, label: PAPER_A.shortLabel, sheets: 2, cards: 4 },
    ]);
  });

  it('labels a paper that no longer exists by its id', () => {
    expect(byPaper([entry(new Date(NOW), { paperPresetId: 'gone' })])[0].label).toBe('gone');
  });
});

describe('sheetsPerWeek', () => {
  it('returns 8 Monday-based weeks, oldest first, ending with this week', () => {
    const weeks = sheetsPerWeek([], NOW);
    expect(weeks).toHaveLength(8);
    expect(new Date(weeks.at(-1)!.start)).toEqual(new Date(2026, 10, 23));
    expect(new Date(weeks[0].start)).toEqual(new Date(2026, 9, 5));
    expect(weeks.every((w) => w.sheets === 0)).toBe(true);
  });

  it('puts each run in its week and drops older ones', () => {
    const weeks = sheetsPerWeek(
      [
        entry(new Date(2026, 10, 28), { sheets: 2 }),
        entry(new Date(2026, 10, 23, 8), { sheets: 1 }),
        entry(new Date(2026, 10, 22, 22), { sheets: 4 }),
        entry(new Date(2026, 8, 1), { sheets: 9 }),
      ],
      NOW
    );
    expect(weeks.map((w) => w.sheets)).toEqual([0, 0, 0, 0, 0, 0, 4, 3]);
  });
});

describe('summarizeUsage', () => {
  it('splits out the last 30 days', () => {
    const s = summarizeUsage(
      [entry(new Date(2026, 8, 1), { sheets: 5, cards: 10 }), entry(new Date(2026, 10, 20), { sheets: 2, cards: 3 })],
      NOW
    );
    expect(s.total.sheets).toBe(7);
    expect(s.last30Days.sheets).toBe(2);
    expect(s.last30Days.cards).toBe(3);
  });

  it('averages time per timed sheet', () => {
    const s = summarizeUsage(
      [
        entry(new Date(NOW), { sheets: 2, ms: 120_000 }),
        entry(new Date(NOW), { sheets: 1, ms: 30_000 }),
        entry(new Date(NOW), { sheets: 4, ms: 0 }),
      ],
      NOW
    );
    expect(s.msPerSide).toBe(50_000);
  });

  it('has no average before anything was timed', () => {
    expect(summarizeUsage([], NOW).msPerSide).toBeNull();
    expect(summarizeUsage([entry(new Date(NOW), { ms: 0 })], NOW).msPerSide).toBeNull();
  });
});

describe('formatDuration', () => {
  it('picks a readable unit', () => {
    expect(formatDuration(45_000)).toBe('45 s');
    expect(formatDuration(80_000)).toBe('1 min 20 s');
    expect(formatDuration(120_000)).toBe('2 min');
    expect(formatDuration(12 * 60_000)).toBe('12 min');
    expect(formatDuration(60 * 60_000)).toBe('1 h');
    expect(formatDuration(185 * 60_000)).toBe('3 h 5 min');
  });
});

it('counts a re-fed back as a printed side without consuming another sheet', () => {
  const summary = summarizeUsage(
    [
      entry(new Date(NOW), { sheets: 2, cards: 0, ms: 40_000 }),
      entry(new Date(NOW), { mode: 'backs', sheets: 2, cards: 4, ms: 20_000 }),
    ],
    NOW
  );
  expect(summary.total).toMatchObject({ sheets: 2, sides: 4, cards: 4, ms: 60_000 });
  expect(summary.msPerSide).toBe(15_000);
  expect(summary.weeks.at(-1)?.sheets).toBe(2);
});
