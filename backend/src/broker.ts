import { connect, type ChannelModel, type RecoveringChannelModel } from 'amqplib';
import { config } from './config.ts';

/**
 * Opens a connection that repairs itself. After a broker restart, amqplib connects again and
 * runs `setup` again. Channels and consumers die with the old connection, so `setup` must
 * create all of them.
 */
export async function connectToBroker(
  name: string,
  log: (message: string) => void,
  setup: (connection: ChannelModel) => Promise<void>,
): Promise<RecoveringChannelModel> {
  const url = new URL(config.amqpUrl);
  // Heartbeats find a dead peer even if its machine lost power and never closed the socket.
  url.searchParams.set('heartbeat', '10');

  const logThenSetup = async (model: ChannelModel) => {
    log('Connected to RabbitMQ');
    await setup(model);
  };
  const connection = await connect(url.toString(), {
    clientProperties: { connection_name: name },
    recovery: { initialDelay: 500, maxDelay: 3000, setup: logThenSetup, waitForConnect: false },
  });
  connection.on('disconnect', () => log('Lost the connection to RabbitMQ'));
  connection.on('reconnect-scheduled', ({ attempt, delay }) =>
    log(`RabbitMQ is not ready. Reconnect attempt ${attempt} in ${Math.round(delay)} ms`),
  );
  // Node.js stops the process if an "error" event has no listener. "disconnect" already logs it.
  connection.on('error', () => {});
  return connection;
}
