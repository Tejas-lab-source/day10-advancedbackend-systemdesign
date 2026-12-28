import type { Channel } from 'amqplib';
import { config } from './config.ts';
import { JOB_TYPES, type JobType } from './job.ts';

export const EXCHANGES = {
  jobs: 'print.jobs', // new work, routed by job type
  retry: 'print.retry', // failed work that must wait a little
  dead: 'print.dead', // work we gave up on
};

export const queueFor = (type: JobType) => `print.${type}`;
export const RETRY_QUEUE = 'print.retry-wait';
export const DEAD_QUEUE = 'print.dead-letters';

// Header that carries the try number (1, 2, 3...).
export const ATTEMPT_HEADER = 'x-attempt';

/**
 * Creates the exchanges, queues and bindings. Declaring something that already exists with
 * the same settings does nothing, so every process can safely run this at start-up.
 */
export async function declareTopology(channel: Channel): Promise<void> {
  await channel.assertExchange(EXCHANGES.jobs, 'direct', { durable: true });
  await channel.assertExchange(EXCHANGES.retry, 'fanout', { durable: true });
  await channel.assertExchange(EXCHANGES.dead, 'fanout', { durable: true });

  // The dead letter queue. No delivery limit: looking at a dead job must never delete it.
  await channel.assertQueue(DEAD_QUEUE, {
    durable: true,
    arguments: { 'x-queue-type': 'quorum', 'x-delivery-limit': -1 },
  });
  await channel.bindQueue(DEAD_QUEUE, EXCHANGES.dead, '');

  // Nobody consumes this queue. Each message has a time to live (TTL). When it expires,
  // RabbitMQ "dead letters" it back to the jobs exchange with its original routing key.
  await channel.assertQueue(RETRY_QUEUE, {
    durable: true,
    arguments: { 'x-queue-type': 'quorum', ...safeDeadLettering(EXCHANGES.jobs) },
  });
  await channel.bindQueue(RETRY_QUEUE, EXCHANGES.retry, '');

  for (const type of JOB_TYPES) {
    await channel.assertQueue(queueFor(type), {
      durable: true,
      arguments: {
        'x-queue-type': 'quorum',
        'x-max-length': config.maxQueueLength,
        // A job that crashes its printer this often is poison: RabbitMQ dead letters it for us.
        'x-delivery-limit': 10,
        ...safeDeadLettering(EXCHANGES.dead),
      },
    });
    await channel.bindQueue(queueFor(type), EXCHANGES.jobs, type);
  }
}

/**
 * By default RabbitMQ moves dead letters "at most once", so a crash during the move can lose one.
 * "at-least-once" keeps the message until the target queue has it. It requires reject-publish,
 * which is also our backpressure: a full queue refuses new jobs instead of dropping old ones.
 */
function safeDeadLettering(exchange: string) {
  return {
    'x-dead-letter-exchange': exchange,
    'x-dead-letter-strategy': 'at-least-once',
    'x-overflow': 'reject-publish',
  };
}
