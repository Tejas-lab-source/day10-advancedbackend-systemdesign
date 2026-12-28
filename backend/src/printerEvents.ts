import type { Job } from './job.ts';

/** What a printer process tells the dashboard. */
export type PrinterEvent =
  | { kind: 'ready' }
  | { kind: 'offline' }
  | { kind: 'released' }
  | { kind: 'started'; job: Job; attempt: number; redelivered: boolean }
  | { kind: 'page'; jobId: string; page: number }
  | { kind: 'completed'; job: Job; duplicate: boolean }
  | { kind: 'retrying'; job: Job; attempt: number; reason: string }
  | { kind: 'dead'; job: Job; attempt: number; reason: string };
