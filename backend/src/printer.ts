// One printer = one operating system process. Start by hand: node src/printer.ts colour-9 colour
import { setTimeout as sleep } from 'node:timers/promises';
import type { ChannelModel, ConfirmChannel, ConsumeMessage } from 'amqplib';
import { connectToBroker } from './broker.ts';
import { config } from './config.ts';
import { afterFailure, isJobType, shortId, type Job } from './job.ts';
import { createLogger } from './logger.ts';
import type { PrinterEvent } from './printerEvents.ts';
import { ConfirmedPublisher } from './publisher.ts';
import { ReceiptStore } from './receipts.ts';
import { ATTEMPT_HEADER, declareTopology, EXCHANGES, queueFor } from './topology.ts';

const [name, type] = process.argv.slice(2);
if (!name || !isJobType(type)) throw new Error('Usage: node src/printer.ts <name> <colour|bw|large>');

const log = createLogger(`PRINTER ${name}`);
const receipts = new ReceiptStore(config.dataDir);

// Tell the dashboard process what we do. This is only for display: RabbitMQ does not need it.
const report = (event: PrinterEvent) => {
  if (process.connected) process.send?.(event);
};
// If the parent process dies, stop too, so no hidden printers stay behind.
process.on('disconnect', () => process.exit(0));

class PaperJam extends Error {}

/** SIMULATED printing: wait for each page. `connectionLost` stops it early. */
async function print(job: Job, attempt: number, connectionLost: AbortSignal): Promise<void> {
  const jamAtPage = attempt <= job.jams ? Math.ceil(job.pages / 2) : undefined;
  for (let page = 1; page <= job.pages; page++) {
    await sleep(config.pageMs, undefined, { signal: connectionLost });
    if (page === jamAtPage) throw new PaperJam(`paper jam on page ${page}`);
    report({ kind: 'page', jobId: job.id, page });
  }
}

async function handle(
  message: ConsumeMessage,
  channel: ConfirmChannel,
  publisher: ConfirmedPublisher,
  connectionLost: AbortSignal,
): Promise<void> {
  const job = JSON.parse(message.content.toString()) as Job;
  const attempt = Number(message.properties.headers?.[ATTEMPT_HEADER] ?? 1);
  const label = `job ${shortId(job.id)} "${job.title}"`;

  if (await receipts.has(job.id)) {
    log(`Skipped ${label}: it was already printed (duplicate delivery)`);
    channel.ack(message);
    report({ kind: 'completed', job, duplicate: true });
    return;
  }

  const redelivered = message.fields.redelivered;
  log(`Printing ${label}, ${job.pages} pages, attempt ${attempt}${redelivered ? ' (REDELIVERED by RabbitMQ)' : ''}`);
  report({ kind: 'started', job, attempt, redelivered });

  try {
    await print(job, attempt, connectionLost);
  } catch (error) {
    if (!(error instanceof PaperJam)) throw error;
    if (afterFailure(attempt, config.maxAttempts) === 'retry') {
      // Order matters: first store the retry, then ack. A crash in between gives a duplicate,
      // and duplicates are safe. The other order could lose the job.
      await publisher.publish({
        exchange: EXCHANGES.retry,
        routingKey: message.fields.routingKey,
        body: message.content,
        messageId: job.id,
        headers: { [ATTEMPT_HEADER]: attempt + 1 },
        expiresInMs: config.retryDelayMs,
      });
      channel.ack(message);
      log(`FAILED ${label}: ${error.message}. Retry in ${config.retryDelayMs} ms`);
      report({ kind: 'retrying', job, attempt, reason: error.message });
    } else {
      // requeue=false: RabbitMQ moves the message to the dead letter exchange of this queue.
      channel.nack(message, false, false);
      log(`GAVE UP on ${label} after ${attempt} attempts. Sent to the dead letter queue`);
      report({ kind: 'dead', job, attempt, reason: error.message });
    }
    return;
  }

  await receipts.save({ job, printer: name, finishedAt: new Date().toISOString() });
  // Only now, with the work done and saved, do we tell RabbitMQ to delete the message.
  channel.ack(message);
  log(`Finished ${label} and sent the ack`);
  report({ kind: 'completed', job, duplicate: false });
}

/** Runs after every (re)connect. */
async function startConsuming(connection: ChannelModel): Promise<void> {
  const channel = await connection.createConfirmChannel();
  // A channel error means a bug or a changed queue. Crash loudly: unacked jobs go back to the queue.
  channel.on('error', (error) => {
    log(`Channel error: ${error.message}`);
    process.exit(1);
  });
  const lost = new AbortController();
  channel.on('close', () => lost.abort());

  await declareTopology(channel);
  const publisher = new ConfirmedPublisher(channel);

  // Give me one job at a time. The next job goes to a printer that is free.
  await channel.prefetch(1);
  await channel.consume(
    queueFor(type as Job['type']),
    (message) => {
      if (!message) process.exit(1); // RabbitMQ cancelled us, for example the queue was deleted
      handle(message, channel, publisher, lost.signal).catch((error) => {
        if (lost.signal.aborted) {
          // We can no longer ack, and RabbitMQ gives the job to someone else. So stop printing.
          log('Stopped printing: connection lost, the job goes back to the queue');
          report({ kind: 'released' });
        } else if (error instanceof SyntaxError) {
          log('Message is not valid JSON. Sent to the dead letter queue');
          channel.nack(message, false, false);
        } else {
          log(`Unexpected error: ${(error as Error).message}`);
          process.exit(1);
        }
      });
    },
    { noAck: false }, // manual acknowledgements
  );
  log(`Ready, waiting for jobs on queue ${queueFor(type as Job['type'])}`);
  report({ kind: 'ready' });
}

const connection = await connectToBroker(name, log, startConsuming);
connection.on('disconnect', () => report({ kind: 'offline' }));
