import { describe, expect, it } from 'vitest';
import type { QueueJob } from '../src/shared/types';
import { assertAnswered } from './printQueue';
import { FIXED_OPTIONS, findWatchedJobs, parseWatchIds } from './printPlugin';

const job = (id: number, state: QueueJob['state'] = 'completed'): QueueJob => ({
  id,
  name: `job ${id}`,
  state,
  reasons: [],
  sheetsCompleted: null,
  createdAt: null,
  processingAt: null,
  completedAt: null,
});

describe('FIXED_OPTIONS', () => {
  it('always prints one page per sheet at exact size', () => {
    expect(FIXED_OPTIONS).toContain('number-up=1');
    expect(FIXED_OPTIONS).toContain('print-scaling=none');
  });
});

describe('parseWatchIds', () => {
  it('keeps every valid id once, with no 60-id cap', () => {
    const ids = Array.from({ length: 120 }, (_, i) => i + 1);
    expect(parseWatchIds(`${ids.join(',')},1,0,-3,x`)).toEqual(ids);
    expect(parseWatchIds(null)).toEqual([]);
  });
});

describe('findWatchedJobs', () => {
  it('finds finished jobs with one completed-jobs request', async () => {
    let completedCalls = 0;
    const source = {
      active: async () => [],
      completed: async () => {
        completedCalls += 1;
        return [job(2), job(3, 'canceled')];
      },
      job: async () => {
        throw new Error('should not be called');
      },
    };
    const result = await findWatchedJobs(source, [job(1, 'processing')], [1, 2, 3, 4]);
    expect(result.watched.map((j) => j.id)).toEqual([1, 2, 3]);
    expect(result.errors).toEqual([]);
    expect(completedCalls).toBe(1);
  });

  it('reports lookups that failed separately from jobs that are gone', async () => {
    const source = {
      active: async () => [],
      completed: async (): Promise<QueueJob[]> => {
        throw new Error('CUPS down');
      },
      job: async (id: number) => {
        if (id === 5) throw new Error('timeout');
        return id === 6 ? job(6) : null;
      },
    };
    const result = await findWatchedJobs(source, [], [5, 6, 7]);
    expect(result.watched.map((j) => j.id)).toEqual([6]);
    expect(result.errors).toEqual([5]);
  });
});

describe('assertAnswered', () => {
  const echo = ['"job.test":', '    Get-Job-Attributes:', '        job-id (integer) = 999999'];
  it('treats "no such job" as an answer', () => {
    const raw = [
      ...echo,
      '    job                                                                  [FAIL]',
      '        status-code = client-error-not-found (Job #999999 does not exist.)',
    ].join('\n');
    expect(() => assertAnswered(raw)).not.toThrow();
  });

  it('throws on a real failure even though the request echo names a job-id', () => {
    const raw = [
      ...echo,
      '    job                                                                  [FAIL]',
      '        status-code = server-error-internal-error (oops)',
    ].join('\n');
    expect(() => assertAnswered(raw)).toThrow(/server-error-internal-error/);
  });

  it('passes successful answers', () => {
    expect(() => assertAnswered([...echo, '    job   [PASS]'].join('\n'))).not.toThrow();
  });
});
