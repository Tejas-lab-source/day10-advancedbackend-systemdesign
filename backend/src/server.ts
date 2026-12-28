import path from 'node:path';
import express, { type Response } from 'express';
import { config } from './config.ts';
import { createJob, isJobType } from './job.ts';
import { JobBoard } from './jobBoard.ts';
import { createLogger } from './logger.ts';
import { PrinterFleet } from './printerFleet.ts';
import { PrintService } from './printService.ts';
import { ReceiptStore } from './receipts.ts';

const REFRESH_MS = 500;
const log = createLogger('API');
const board = new JobBoard();
const fleet = new PrinterFleet(board);
const service = new PrintService(board);

function snapshot() {
  return {
    brokerConnected: service.connected,
    queues: service.queueCounts,
    printers: [...board.printers.values()],
    jobs: [...board.jobs.values()],
    deadJobs: service.deadJobs,
    completedCount: board.completedCount,
    story: board.story,
    settings: {
      maxAttempts: config.maxAttempts,
      retryDelayMs: config.retryDelayMs,
      maxQueueLength: config.maxQueueLength,
    },
  };
}

const app = express();
app.use(express.json());

app.get('/health', (_request, response) => {
  response.status(service.connected ? 200 : 503).json({ rabbitmq: service.connected ? 'up' : 'down' });
});

app.get('/api/state', (_request, response) => {
  response.json(snapshot());
});

app.post('/api/jobs', async (request, response) => {
  let job;
  try {
    job = createJob(request.body);
  } catch (error) {
    response.status(400).json({ error: (error as Error).message });
    return;
  }
  try {
    await service.submit(job);
    response.status(202).json(job);
  } catch (error) {
    // Be honest: we do not say "accepted" without a confirm. The caller can retry with the same id.
    log(`Job refused: ${(error as Error).message}`);
    response.status(503).json({ error: (error as Error).message, id: job.id });
  }
});

app.post('/api/printers', (request, response) => {
  const type = request.body?.type;
  if (!isJobType(type)) {
    response.status(400).json({ error: 'type must be colour, bw or large' });
    return;
  }
  const name = fleet.add(type);
  if (name) response.status(201).json({ name });
  else response.status(409).json({ error: 'Too many printers for one laptop. Kill one first' });
});

app.delete('/api/printers/:name', (request, response) => {
  const killed = fleet.kill(request.params.name);
  response.status(killed ? 202 : 404).json({ killed });
});

// Body { "id": "..." } requeues one dead job. An empty body requeues all of them.
app.post('/api/dead-jobs/requeue', async (request, response) => {
  try {
    response.json({ requeued: await service.requeueDead(request.body?.id) });
  } catch (error) {
    response.status(503).json({ error: (error as Error).message });
  }
});

// Server-Sent Events: one long HTTP response that pushes the newest snapshot to the browser.
const viewers = new Set<Response>();
app.get('/api/events', (request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  viewers.add(response);
  request.on('close', () => viewers.delete(response));
});

// The built dashboard. In development, Vite serves it instead.
app.use(express.static(path.join(import.meta.dirname, '../../frontend/dist')));

async function refreshForever(): Promise<void> {
  // An error here means the connection just broke. The next round will work after the reconnect.
  await service.refresh().catch(() => {});
  const data = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const viewer of viewers) viewer.write(data);
  setTimeout(refreshForever, REFRESH_MS);
}

function startPrinters(): void {
  for (const entry of config.printers.split(',').filter(Boolean)) {
    const [type, count] = entry.split(':');
    if (!isJobType(type)) throw new Error(`PRINTERS has an unknown type: ${type}`);
    for (let i = 0; i < Number(count); i++) fleet.add(type);
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    log('Shutting down');
    fleet.stopAll();
    process.exit(0);
  });
}

app.listen(config.port, () => log(`Dashboard on http://localhost:${config.port}`));
board.loadReceipts(await new ReceiptStore(config.dataDir).list());
void refreshForever();
await service.connect();
startPrinters();
