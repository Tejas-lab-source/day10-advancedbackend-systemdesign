import { afterAll, beforeAll, expect, it } from 'vitest';
import { eventually, Stack } from './stack.ts';

const stack = new Stack();
beforeAll(() => stack.start({ PRINTERS: 'large:1', MAX_QUEUE_LENGTH: '3' }));
afterAll(() => stack.stop());

it('refuses new jobs when the queue is full, and loses none of the accepted ones', async () => {
  const statuses: number[] = [];
  for (let i = 0; i < 10; i++) {
    statuses.push((await stack.request('POST', '/api/jobs', { type: 'bw', pages: 1 })).status);
  }
  const accepted = statuses.filter((status) => status === 202).length;
  // Quorum queues apply the limit with a small delay, so a few extra jobs can get in.
  expect(accepted).toBeGreaterThanOrEqual(3);
  expect(statuses.at(-1)).toBe(503);

  await stack.request('POST', '/api/printers', { type: 'bw' });
  await eventually(async () => (await stack.state()).completedCount === accepted, 'all accepted jobs');
});

it('keeps finished and dead jobs visible after the API restarts', async () => {
  const dead = await stack.submit({ type: 'large', pages: 1, jams: 99 });
  await eventually(async () => (await stack.state()).deadJobs.some((job) => job.id === dead.id), 'the dead job');
  const before = (await stack.state()).completedCount;

  await stack.stopServer();
  await stack.startServer();

  await eventually(async () => (await stack.state()).deadJobs.some((job) => job.id === dead.id), 'the dead job again');
  expect((await stack.state()).completedCount).toBe(before);
});
