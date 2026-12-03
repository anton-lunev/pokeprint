import { describe, expect, it } from 'vitest';
import { applyHistoryOps, historyOpsRequestSchema } from '../src/features/history/historyOps';

describe('applyHistoryOps', () => {
  const t1 = '2026-01-01T00:00:00.000Z';
  const t2 = '2026-02-02T00:00:00.000Z';

  it('adds, marks, sets and deletes without changing the input', () => {
    const start = { 'a.png': { count: 2, lastPrintedAt: t1 } };
    const { history, previous } = applyHistoryOps(start, [
      { op: 'add', id: 'a.png', quantity: 3, timestamp: t2 },
      { op: 'add', id: 'b.png', quantity: 1, timestamp: t2 },
      { op: 'mark', id: 'c.png', timestamp: t2 },
      { op: 'set', id: 'd.png', record: { count: 7, lastPrintedAt: t1 } },
      { op: 'delete', id: 'd.png' },
    ]);
    expect(history).toEqual({
      'a.png': { count: 5, lastPrintedAt: t2 },
      'b.png': { count: 1, lastPrintedAt: t2 },
      'c.png': { count: 1, lastPrintedAt: t2 },
    });
    expect(previous).toEqual({
      'a.png': { count: 2, lastPrintedAt: t1 },
      'b.png': null,
      'c.png': null,
      'd.png': null,
    });
    expect(start).toEqual({ 'a.png': { count: 2, lastPrintedAt: t1 } });
  });

  it('keeps an existing count when marking', () => {
    const { history } = applyHistoryOps({ 'a.png': { count: 4, lastPrintedAt: t1 } }, [
      { op: 'mark', id: 'a.png', timestamp: t2 },
    ]);
    expect(history['a.png']).toEqual({ count: 4, lastPrintedAt: t2 });
  });

  it('refuses ids that are not plain file names', () => {
    for (const id of ['__proto__', '../x.png', 'a/b.png', '']) {
      expect(historyOpsRequestSchema.safeParse({ ops: [{ op: 'delete', id }] }).success).toBe(false);
    }
    expect(historyOpsRequestSchema.safeParse({ ops: [] }).success).toBe(false);
  });
});
