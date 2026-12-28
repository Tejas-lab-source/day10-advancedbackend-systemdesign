import type { ConfirmChannel, GetMessage } from 'amqplib';
import type { Job } from './job.ts';
import type { ConfirmedPublisher } from './publisher.ts';
import { ATTEMPT_HEADER, DEAD_QUEUE, EXCHANGES } from './topology.ts';

export type DeadJob = Pick<Job, 'id' | 'title' | 'type' | 'pages'> & { attempts: number };

// A queue is not a database: to see a message we must take it out and put it back.
// So we only look at the first messages.
const MAX_LOOK = 100;

/** Reads and requeues dead jobs. Calls must not overlap: PrintService takes care of that. */
export class DeadLetters {
  private readonly channel: ConfirmChannel;
  private readonly publisher: ConfirmedPublisher;

  constructor(channel: ConfirmChannel, publisher: ConfirmedPublisher) {
    this.channel = channel;
    this.publisher = publisher;
  }

  /** Looks at dead jobs without removing them. */
  async peek(): Promise<DeadJob[]> {
    const messages = await this.takeMessages();
    for (const message of messages) this.channel.nack(message, false, true);
    return messages.map((message) => {
      const job = parseJob(message);
      return {
        id: job?.id ?? 'unreadable',
        title: job?.title ?? 'Unreadable message',
        type: job?.type ?? 'bw',
        pages: job?.pages ?? 0,
        attempts: Number(message.properties.headers?.[ATTEMPT_HEADER] ?? 1),
      };
    });
  }

  /** Sends one dead job (or all of them) back to its print queue as a fresh job. */
  async requeue(jobId?: string): Promise<Job[]> {
    const requeued: Job[] = [];
    const messages = await this.takeMessages();
    for (const message of messages) {
      const job = parseJob(message);
      if (!job || (jobId && job.id !== jobId)) {
        this.channel.nack(message, false, true);
        continue;
      }
      // SIMULATED repair: someone fixed the paper jam before pressing the button.
      const repaired: Job = { ...job, jams: 0 };
      try {
        await this.publisher.publish({
          exchange: EXCHANGES.jobs,
          routingKey: job.type,
          body: Buffer.from(JSON.stringify(repaired)),
          messageId: job.id,
          headers: { [ATTEMPT_HEADER]: 1 },
        });
      } catch {
        this.channel.nack(message, false, true); // still dead, still safe
        continue;
      }
      this.channel.ack(message);
      requeued.push(repaired);
    }
    return requeued;
  }

  private async takeMessages(): Promise<GetMessage[]> {
    const messages: GetMessage[] = [];
    while (messages.length < MAX_LOOK) {
      const message = await this.channel.get(DEAD_QUEUE);
      if (!message) break;
      messages.push(message);
    }
    return messages;
  }
}

function parseJob(message: GetMessage): Job | undefined {
  try {
    return JSON.parse(message.content.toString()) as Job;
  } catch {
    return undefined;
  }
}
