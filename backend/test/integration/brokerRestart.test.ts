import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { docker, eventually, Stack } from './stack.ts';

const stack = new Stack();
// Only large-format has a printer. The bw jobs must wait, so we can watch them survive.
beforeAll(() => stack.start({ PRINTERS: 'large:1' }));
afterAll(() => stack.stop());

const waitingBw = async () => (await stack.state()).queues['print.bw'];
const isOnline = async () => (await stack.state()).brokerConnected;

it('keeps waiting jobs when the broker restarts, and everyone reconnects', async () => {
  // On a single node, a queue that was created less than about 2 seconds before a hard kill can
  // disappear (seen with RabbitMQ 4.4.2). Real queues are old, so let these settle first.
  await sleep(5000);

  const jobs = await Promise.all([1, 2, 3, 4].map((pages) => stack.submit({ type: 'bw', pages })));
  // This one is in the middle of printing when the broker goes away.
  const inProgress = await stack.submit({ type: 'large', pages: 50 });
  await stack.waitForStatus(inProgress.id, 'printing');
  await eventually(async () => (await waitingBw()) === 4, '4 waiting jobs');

  // Kill, not stop: RabbitMQ gets no time to save anything. Confirmed jobs must be on disk already.
  await docker('kill', '--signal', 'KILL', stack.container);
  await eventually(async () => !(await isOnline()), 'the API to notice');
  expect((await stack.request('GET', '/health')).status).toBe(503);
  expect((await stack.request('POST', '/api/jobs', { type: 'bw' })).status).toBe(503);

  await docker('start', stack.container);
  await eventually(isOnline, 'the API to reconnect');
  await eventually(async () => (await waitingBw()) === 4, 'the same 4 waiting jobs');

  await stack.waitForStatus(inProgress.id, 'completed'); // the old printer reconnected too
  await stack.request('POST', '/api/printers', { type: 'bw' });
  for (const job of jobs) await stack.waitForStatus(job.id, 'completed');
  expect((await stack.state()).completedCount).toBe(5);
});
