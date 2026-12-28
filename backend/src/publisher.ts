import type { ConfirmChannel } from 'amqplib';

const CONFIRM_TIMEOUT_MS = 5000;

export type OutgoingMessage = {
  exchange: string;
  routingKey: string;
  body: Buffer;
  messageId: string;
  headers?: Record<string, unknown>;
  expiresInMs?: number;
};

/** Publishes a message and waits until RabbitMQ says "I have it safely". */
export class ConfirmedPublisher {
  private readonly channel: ConfirmChannel;
  private readonly unroutable = new Set<string>();

  constructor(channel: ConfirmChannel) {
    this.channel = channel;
    // RabbitMQ also confirms a message that matched no queue. Because we publish with
    // `mandatory`, it first sends the message back to us, and we can treat that as an error.
    channel.on('return', (message) => this.unroutable.add(message.properties.messageId));
  }

  publish(message: OutgoingMessage): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('RabbitMQ did not confirm in time')), CONFIRM_TIMEOUT_MS);

      const onConfirm = (error: unknown) => {
        clearTimeout(timer);
        if (error) reject(new Error('RabbitMQ refused the message (queue full or connection lost)'));
        else if (this.unroutable.delete(message.messageId)) reject(new Error('No queue matches this routing key'));
        else resolve();
      };

      try {
        this.channel.publish(
          message.exchange,
          message.routingKey,
          message.body,
          {
            persistent: true, // store on disk, not only in memory
            mandatory: true,
            contentType: 'application/json',
            messageId: message.messageId,
            headers: message.headers,
            expiration: message.expiresInMs,
          },
          onConfirm,
        );
      } catch {
        clearTimeout(timer);
        reject(new Error('RabbitMQ is not connected'));
      }
    });
  }
}
