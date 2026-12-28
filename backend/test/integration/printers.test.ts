import { randomUUID } from 'node:crypto';
import { connect } from 'amqplib';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { eventually, Stack } from './stack.ts';

const stack = new Stack();
beforeAll(() => stack.start({ PRINTERS: 'colour:2,bw:1,large:1' }));
afterAll(() => stack.stop());

it('routes each job type to a printer of that type', async () => {
  for (const type of ['colour', 'bw', 'large'] as const) {
    const job = await stack.submit({ type, pages: 1 });
    await stack.waitForStatus(job.id, 'completed');
    expect((await stack.job(job.id))?.printer).toMatch(new RegExp(`^${type}-`));
  }
});

it('FAILURE DEMO: a killed printer loses its process, not its job', async () => {
  const job = await stack.submit({ type: 'colour', pages: 15 });
  await stack.waitForStatus(job.id, 'printing');
  const first = (await stack.job(job.id))!.printer!;
  const { pid } = (await stack.state()).printers.find((printer) => printer.name === first)!;

  expect((await stack.request('DELETE', `/api/printers/${first}`)).status).toBe(202);
  // Signal 0 only checks that a process exists. It throws when the process is really gone.
  await eventually(async () => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  }, 'the printer process to disappear');

  await stack.waitForStatus(job.id, 'completed');
  const finished = (await stack.job(job.id))!;
  expect(finished.printer).toMatch(/^colour-/);
  expect(finished.printer).not.toBe(first);
  expect((await stack.state()).story.some((line) => line.text.includes('(redelivered)'))).toBe(true);
});

it('retries a job after a delay and then prints it', async () => {
  const job = await stack.submit({ type: 'bw', pages: 2, jams: 1 });
  await stack.waitForStatus(job.id, 'retry-wait');
  await stack.waitForStatus(job.id, 'completed');
  expect((await stack.job(job.id))?.attempt).toBe(2);
});

it('moves a job to the dead letter queue after 3 attempts, and requeue prints it', async () => {
  const job = await stack.submit({ type: 'bw', pages: 2, jams: 99 });
  await eventually(async () => {
    const { deadJobs, queues } = await stack.state();
    return queues['print.dead-letters'] === 1 && deadJobs[0]?.id === job.id && deadJobs[0].attempts === 3;
  }, 'the job in the dead letter queue');

  const response = await stack.request('POST', '/api/dead-jobs/requeue', { id: job.id });
  expect(await response.json()).toEqual({ requeued: 1 });
  await stack.waitForStatus(job.id, 'completed');
  await eventually(async () => (await stack.state()).deadJobs.length === 0, 'an empty dead letter queue');
});

it('prints a job once even if the same message arrives twice', async () => {
  const before = (await stack.state()).completedCount;
  const id = randomUUID();
  await stack.submit({ id, type: 'large', pages: 1 });
  await stack.submit({ id, type: 'large', pages: 1 });
  await eventually(
    async () => (await stack.state()).story.some((line) => line.text.includes(`skipped job ${id.slice(0, 8)}`)),
    'the duplicate to be skipped',
  );
  expect((await stack.state()).completedCount).toBe(before + 1);
});

it('sends an unreadable message to the dead letter queue instead of crashing', async () => {
  const connection = await connect(stack.amqpUrl);
  const channel = await connection.createConfirmChannel();
  channel.publish('print.jobs', 'large', Buffer.from('not json'), { persistent: true });
  await channel.waitForConfirms();
  await connection.close();
  await eventually(async () => (await stack.state()).deadJobs[0]?.id === 'unreadable', 'the bad message');
  expect((await stack.state()).printers.every((printer) => printer.name !== 'large-1' || printer.status !== 'dead')).toBe(true);
});

it('lets RabbitMQ give up on a job that kills every printer (poison message)', async () => {
  const job = await stack.submit({ type: 'large', pages: 50 });
  // The delivery limit in topology.ts is 10, so failed delivery number 11 is one too many.
  for (let crash = 1; crash <= 11; crash++) {
    await stack.waitForStatus(job.id, 'printing');
    const { printer } = (await stack.job(job.id))!;
    await stack.request('DELETE', `/api/printers/${printer}`);
    await eventually(async () => (await stack.job(job.id))?.status !== 'printing', 'the printer to die');
    if (crash < 11) await stack.request('POST', '/api/printers', { type: 'large' });
  }
  await eventually(async () => (await stack.state()).deadJobs.some((dead) => dead.id === job.id), 'the poison job');
});
