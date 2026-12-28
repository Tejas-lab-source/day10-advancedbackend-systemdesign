// The failure demo as one command. It uses the same HTTP API as the dashboard buttons.
import { setTimeout as sleep } from 'node:timers/promises';
import { config } from './config.ts';
import { shortId, type Job } from './job.ts';
import type { JobView, PrinterView } from './jobBoard.ts';
import { createLogger } from './logger.ts';

const log = createLogger('DEMO');
const api = process.env.API_URL ?? `http://localhost:${config.port}`;

async function call<T>(method: string, route: string, body?: unknown): Promise<T> {
  const response = await fetch(api + route, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${route} answered ${response.status}: ${await response.text()}`);
  return (await response.json()) as T;
}

/** Polls the job until it reaches a state, and fails after 60 seconds. */
async function waitForJob(id: string, isReached: (job: JobView) => boolean): Promise<JobView> {
  for (let i = 0; i < 300; i++) {
    const { jobs } = await call<{ jobs: JobView[] }>('GET', '/api/state');
    const job = jobs.find((item) => item.id === id);
    if (job && isReached(job)) return job;
    await sleep(200);
  }
  throw new Error('Waited 60 seconds. Are other jobs in front of this one?');
}

const { printers } = await call<{ printers: PrinterView[] }>('GET', '/api/state');
const alive = printers.filter((printer) => printer.type === 'colour' && printer.status !== 'dead');
for (let count = alive.length; count < 2; count++) await call('POST', '/api/printers', { type: 'colour' });

const job = await call<Job>('POST', '/api/jobs', { title: 'Final year project', type: 'colour', pages: 8 });
log(`1. Sent job ${shortId(job.id)} with ${job.pages} pages`);

const started = await waitForJob(job.id, (item) => item.status === 'printing');
log(`2. ${started.printer} is printing it`);
await sleep(3 * config.pageMs);

await call('DELETE', `/api/printers/${started.printer}`);
log(`3. Killed the process of ${started.printer} in the middle of the job`);

const again = await waitForJob(job.id, (item) => item.status === 'printing' && item.printer !== started.printer);
log(`4. RabbitMQ gave the job to ${again.printer}`);

const done = await waitForJob(job.id, (item) => item.status === 'completed');
log(`5. ${done.printer} finished it. The job was not lost`);
