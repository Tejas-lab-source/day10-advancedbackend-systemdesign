import { describe, expect, it } from 'vitest';
import { afterFailure, createJob } from '../../src/job.ts';

describe('createJob', () => {
  it('fills in the defaults', () => {
    expect(createJob({ type: 'bw' })).toMatchObject({ type: 'bw', pages: 5, jams: 0, title: 'Untitled' });
  });

  it('keeps an id sent by the caller, so a retry of the request is safe', () => {
    const id = '11111111-2222-4333-8444-555555555555';
    expect(createJob({ type: 'bw', id }).id).toBe(id);
  });

  it.each([
    [undefined],
    [{ type: 'pink' }],
    [{ type: 'bw', pages: 0 }],
    [{ type: 'bw', pages: 1.5 }],
    [{ type: 'bw', title: '' }],
    [{ type: 'bw', id: '../../etc/passwd' }], // the id becomes a file name
  ])('refuses bad input %j', (input) => {
    expect(() => createJob(input)).toThrow();
  });
});

describe('afterFailure', () => {
  it('retries until the attempts are used up', () => {
    expect([1, 2, 3].map((attempt) => afterFailure(attempt, 3))).toEqual(['retry', 'retry', 'dead-letter']);
  });
});
