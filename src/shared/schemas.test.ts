import { describe, expect, it } from 'vitest';
import {
  parseJson,
  printerOptionsSchema,
  printHistorySchema,
  queueEntrySchema,
  renameRequestSchema,
  validItems,
} from './schemas';
import { parseStoredState } from '@/features/workspace/storedState';
import { DEFAULT_SETTINGS } from '@/features/sheets/presets';

describe('parseJson', () => {
  it('returns the parsed value when it matches', () => {
    expect(parseJson('{"a":"b"}', printerOptionsSchema)).toEqual({ a: 'b' });
  });

  it('returns null for invalid JSON or a mismatched shape', () => {
    expect(parseJson('{oops', printerOptionsSchema)).toBeNull();
    expect(parseJson('null', printerOptionsSchema)).toBeNull();
    expect(parseJson('{"a":5}', printerOptionsSchema)).toBeNull();
  });
});

describe('validItems', () => {
  const entries = validItems(queueEntrySchema);

  it('keeps valid items and drops the rest', () => {
    expect(
      entries.parse([
        { cardId: 'a.png', quantity: 2 },
        { cardId: '', quantity: 1 },
        { cardId: 'b.png', quantity: 0 },
        7,
      ])
    ).toEqual([{ cardId: 'a.png', quantity: 2 }]);
  });

  it('turns anything but an array into an empty list', () => {
    expect(entries.parse(undefined)).toEqual([]);
    expect(entries.parse({ cardId: 'a.png', quantity: 1 })).toEqual([]);
  });
});

describe('printHistorySchema', () => {
  it('accepts a record of print counts', () => {
    const history = { 'a.png': { count: 2, lastPrintedAt: '2026-11-28T10:00:00.000Z' } };
    expect(printHistorySchema.parse(history)).toEqual(history);
  });

  it('rejects arrays and malformed entries', () => {
    expect(printHistorySchema.safeParse([]).success).toBe(false);
    expect(printHistorySchema.safeParse({ 'a.png': { count: '2', lastPrintedAt: 'x' } }).success).toBe(false);
  });
});

describe('renameRequestSchema', () => {
  it('trims the new name and rejects missing fields', () => {
    expect(renameRequestSchema.parse({ id: 'a.png', newName: '  Pikachu ' })).toEqual({
      id: 'a.png',
      newName: 'Pikachu',
    });
    expect(renameRequestSchema.safeParse({ id: 'a.png' }).success).toBe(false);
  });
});

describe('parseStoredState', () => {
  it('falls back to defaults when nothing usable is saved', () => {
    const empty = { settings: DEFAULT_SETTINGS, queue: [] };
    expect(parseStoredState(null)).toEqual(empty);
    expect(parseStoredState('not json')).toEqual(empty);
    expect(parseStoredState('null')).toEqual(empty);
    expect(parseStoredState('{}')).toEqual(empty);
  });

  it('keeps valid settings and resets only the invalid ones', () => {
    const raw = JSON.stringify({
      settings: { gapMm: 3, flipEdge: 'diagonal', printerName: 'Canon', obsolete: true },
      queue: [{ cardId: 'a.png', quantity: 1 }, { cardId: 'b.png' }],
    });
    expect(parseStoredState(raw)).toEqual({
      settings: { ...DEFAULT_SETTINGS, gapMm: 3, printerName: 'Canon' },
      queue: [{ cardId: 'a.png', quantity: 1 }],
    });
  });

  it('round-trips the default settings unchanged', () => {
    const raw = JSON.stringify({ settings: DEFAULT_SETTINGS, queue: [] });
    expect(parseStoredState(raw).settings).toEqual(DEFAULT_SETTINGS);
  });
});
