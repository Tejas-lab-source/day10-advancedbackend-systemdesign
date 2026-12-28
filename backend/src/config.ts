// All settings in one place. Every value can be changed with an environment variable.
function numberFrom(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
}

export const config = {
  amqpUrl: process.env.AMQP_URL ?? 'amqp://demo:demo@localhost:5672',
  port: numberFrom('PORT', 3000),
  dataDir: process.env.DATA_DIR ?? 'data',
  // How long the simulated printer needs for one page.
  pageMs: numberFrom('PAGE_MS', 1000),
  // First try + retries. After this many failed tries the job goes to the dead letter queue.
  maxAttempts: numberFrom('MAX_ATTEMPTS', 3),
  retryDelayMs: numberFrom('RETRY_DELAY_MS', 5000),
  // Backpressure: a print queue with this many waiting jobs refuses new ones.
  maxQueueLength: numberFrom('MAX_QUEUE_LENGTH', 1000),
  // Printers started at boot, for example "colour:2,bw:2,large:1".
  printers: process.env.PRINTERS ?? 'colour:2,bw:2,large:1',
};
