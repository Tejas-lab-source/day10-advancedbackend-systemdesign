import type { Channel, ChannelModel } from 'amqplib';
import { connectToBroker } from './broker.ts';
import { DeadLetters, type DeadJob } from './deadLetters.ts';
import { JOB_TYPES, shortId, type Job } from './job.ts';
import type { JobBoard } from './jobBoard.ts';
import { createLogger } from './logger.ts';
import { ConfirmedPublisher } from './publisher.ts';
import { ATTEMPT_HEADER, DEAD_QUEUE, declareTopology, EXCHANGES, queueFor, RETRY_QUEUE } from './topology.ts';

const log = createLogger('RABBITMQ');

// These exist only while we are connected. After a reconnect we get new ones.
type Link = { publisher: ConfirmedPublisher; deadLetters: DeadLetters; counter: Channel };

export type QueueCounts = Record<string, number>;

/** The API's side of RabbitMQ: publish jobs, count waiting messages, handle dead letters. */
export class PrintService {
  queueCounts: QueueCounts = {};
  deadJobs: DeadJob[] = [];
  private link: Link | undefined;
  private lastDeadCount = 0;
  private deadLetterWork: Promise<unknown> = Promise.resolve();
  private readonly board: JobBoard;

  constructor(board: JobBoard) {
    this.board = board;
  }

  get connected(): boolean {
    return this.link !== undefined;
  }

  async connect(): Promise<void> {
    const connection = await connectToBroker('print-api', log, (model) => this.openChannels(model));
    connection.on('connect', () => this.board.tell('good', 'RabbitMQ is online'));
    connection.on('disconnect', () => {
      this.link = undefined;
      this.board.tell('bad', 'RabbitMQ is offline. Waiting jobs are safe on its disk');
    });
    await connection.waitForConnect();
  }

  private async openChannels(connection: ChannelModel): Promise<void> {
    const publishing = await connection.createConfirmChannel();
    const deadLetterChannel = await connection.createConfirmChannel();
    const counter = await connection.createChannel();
    for (const channel of [publishing, deadLetterChannel, counter]) {
      channel.on('error', (error) => {
        // Restarting is the simplest correct repair: all jobs are in RabbitMQ, not in this process.
        log(`Channel error, stopping the API: ${error.message}`);
        process.exit(1);
      });
    }
    await declareTopology(publishing);
    this.link = {
      publisher: new ConfirmedPublisher(publishing),
      deadLetters: new DeadLetters(deadLetterChannel, new ConfirmedPublisher(deadLetterChannel)),
      counter,
    };
    this.lastDeadCount = -1; // forces a fresh look at the dead letter queue
  }

  /** Resolves only after RabbitMQ confirmed the job, so "accepted" really means "stored". */
  async submit(job: Job): Promise<void> {
    if (!this.link) throw new Error('RabbitMQ is not connected');
    await this.link.publisher.publish({
      exchange: EXCHANGES.jobs,
      routingKey: job.type,
      body: Buffer.from(JSON.stringify(job)),
      messageId: job.id,
      headers: { [ATTEMPT_HEADER]: 1 },
    });
    this.board.jobQueued(job);
    log(`Confirmed job ${shortId(job.id)} "${job.title}" -> ${queueFor(job.type)}`);
  }

  async requeueDead(jobId?: string): Promise<number> {
    return this.oneAtATime(async () => {
      if (!this.link) throw new Error('RabbitMQ is not connected');
      const jobs = await this.link.deadLetters.requeue(jobId);
      for (const job of jobs) {
        this.board.jobRequeued(job);
        log(`Requeued dead job ${shortId(job.id)} -> ${queueFor(job.type)}`);
      }
      this.lastDeadCount = -1;
      return jobs.length;
    });
  }

  /** Asks RabbitMQ for the real queue lengths. Called on a timer. */
  async refresh(): Promise<void> {
    await this.oneAtATime(async () => {
      if (!this.link) return;
      const { counter, deadLetters } = this.link;
      const counts: QueueCounts = {};
      for (const queue of [...JOB_TYPES.map(queueFor), RETRY_QUEUE, DEAD_QUEUE]) {
        counts[queue] = (await counter.checkQueue(queue)).messageCount;
      }
      this.queueCounts = counts;
      // Looking at dead messages costs work, so do it only when their number changed.
      if (counts[DEAD_QUEUE] !== this.lastDeadCount) {
        this.deadJobs = await deadLetters.peek();
        this.lastDeadCount = counts[DEAD_QUEUE]!;
      }
    });
  }

  /** Two readers of the dead letter queue at once would hide messages from each other. */
  private oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    const result = this.deadLetterWork.then(work);
    this.deadLetterWork = result.catch(() => {});
    return result;
  }
}
