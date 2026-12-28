// Starts a real RabbitMQ container and our real server (which starts real printer processes).
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Job } from '../../src/job.ts';
import type { JobView, PrinterView, StoryLine } from '../../src/jobBoard.ts';

const IMAGE = 'rabbitmq:4.4.2-management-alpine';
const run = promisify(execFile);
export const docker = (...args: string[]) => run('docker', args);

export type State = {
  brokerConnected: boolean;
  queues: Record<string, number>;
  printers: PrinterView[];
  jobs: JobView[];
  deadJobs: { id: string; attempts: number }[];
  completedCount: number;
  story: StoryLine[];
};

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export async function eventually(check: () => Promise<boolean>, what: string, timeoutMs = 40_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for: ${what}`);
}

export class Stack {
  readonly container = `print-test-${randomUUID().slice(0, 8)}`;
  amqpUrl = '';
  private api = '';
  private dataDir = '';
  private environment: NodeJS.ProcessEnv = {};
  private server: ChildProcess | undefined;

  async start(settings: Record<string, string>): Promise<void> {
    const [amqpPort, httpPort] = [await freePort(), await freePort()];
    this.amqpUrl = `amqp://test:test@127.0.0.1:${amqpPort}`;
    this.api = `http://127.0.0.1:${httpPort}`;
    this.dataDir = await mkdtemp(path.join(tmpdir(), 'print-test-'));
    // The hostname is fixed because RabbitMQ stores its data under the node name.
    await docker(
      'run', '-d', '--name', this.container, '--hostname', 'rabbit', '-p', `127.0.0.1:${amqpPort}:5672`,
      '-e', 'RABBITMQ_DEFAULT_USER=test', '-e', 'RABBITMQ_DEFAULT_PASS=test', IMAGE,
    );
    this.environment = {
      ...process.env,
      AMQP_URL: this.amqpUrl, PORT: String(httpPort), DATA_DIR: this.dataDir,
      PAGE_MS: '100', RETRY_DELAY_MS: '1000', ...settings,
    };
    await this.startServer();
  }

  async startServer(): Promise<void> {
    this.server = spawn(process.execPath, ['src/server.ts'], { env: this.environment, stdio: 'inherit' });
    await eventually(async () => {
      const { brokerConnected, printers } = await this.state();
      return brokerConnected && printers.every((printer) => printer.status === 'idle');
    }, 'the server and its printers', 90_000);
  }

  async stopServer(): Promise<void> {
    if (!this.server || this.server.exitCode !== null) return;
    const gone = new Promise((resolve) => this.server!.once('exit', resolve));
    this.server.kill('SIGTERM');
    await gone;
  }

  async stop(): Promise<void> {
    await this.stopServer();
    await docker('rm', '-f', '-v', this.container);
    await rm(this.dataDir, { recursive: true, force: true });
  }

  request(method: string, route: string, body?: unknown): Promise<Response> {
    return fetch(this.api + route, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async state(): Promise<State> {
    return (await this.request('GET', '/api/state')).json() as Promise<State>;
  }

  async submit(job: Partial<Job>): Promise<Job> {
    const response = await this.request('POST', '/api/jobs', job);
    if (response.status !== 202) throw new Error(`Job refused with ${response.status}`);
    return response.json() as Promise<Job>;
  }

  async job(id: string): Promise<JobView | undefined> {
    return (await this.state()).jobs.find((job) => job.id === id);
  }

  waitForStatus(id: string, status: JobView['status']): Promise<void> {
    return eventually(async () => (await this.job(id))?.status === status, `job ${id} to be ${status}`);
  }
}
