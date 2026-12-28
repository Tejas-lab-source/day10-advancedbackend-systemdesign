import { useEffect, useState } from 'react';

export type JobType = 'colour' | 'bw' | 'large';
export type Printer = {
  name: string;
  type: JobType;
  pid: number;
  status: 'starting' | 'idle' | 'printing' | 'offline' | 'dead';
  current?: { jobId: string; title: string; page: number; pages: number; attempt: number; redelivered: boolean };
  printed: number;
};
export type Snapshot = {
  brokerConnected: boolean;
  queues: Record<string, number>;
  printers: Printer[];
  deadJobs: { id: string; title: string; type: JobType; pages: number; attempts: number }[];
  completedCount: number;
  story: { id: number; at: string; tone: 'info' | 'good' | 'warn' | 'bad'; text: string }[];
  settings: { maxAttempts: number; retryDelayMs: number; maxQueueLength: number };
};

/** The server pushes a new snapshot twice per second. EventSource reconnects by itself. */
export function useSnapshot() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [apiOnline, setApiOnline] = useState(true);
  useEffect(() => {
    const source = new EventSource('/api/events');
    source.onmessage = (event) => {
      setSnapshot(JSON.parse(event.data));
      setApiOnline(true);
    };
    source.onerror = () => setApiOnline(false);
    return () => source.close();
  }, []);
  return { snapshot, apiOnline };
}

async function send(method: string, route: string, body?: unknown): Promise<void> {
  const response = await fetch(route, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!response.ok) {
    const answer = await response.json().catch(() => ({}));
    throw new Error(answer.error ?? `The API answered ${response.status}`);
  }
}

export type NewJob = { title: string; type: JobType; pages: number; jams?: number };
export const sendJob = (job: NewJob) => send('POST', '/api/jobs', job);
export const addPrinter = (type: JobType) => send('POST', '/api/printers', { type });
export const killPrinter = (name: string) => send('DELETE', `/api/printers/${name}`);
export const requeueDead = (id?: string) => send('POST', '/api/dead-jobs/requeue', { id });
