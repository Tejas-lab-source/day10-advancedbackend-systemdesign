import { randomUUID } from 'node:crypto';

export const JOB_TYPES = ['colour', 'bw', 'large'] as const;
export type JobType = (typeof JOB_TYPES)[number];

export type Job = {
  id: string;
  title: string;
  type: JobType;
  pages: number;
  // SIMULATED fault: the paper jams on the first `jams` attempts.
  jams: number;
  createdAt: string;
};

export function isJobType(value: unknown): value is JobType {
  return JOB_TYPES.includes(value as JobType);
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function isWholeNumber(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}

/** Turns an HTTP body into a Job, or throws an Error with a message for the caller. */
export function createJob(body: unknown): Job {
  const input = (body ?? {}) as Record<string, unknown>;
  // The caller may send its own id. Sending the same id again is then safe: it prints once.
  // The id becomes a file name later, so only a real UUID is allowed.
  const id = input.id ?? randomUUID();
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error('id must be a lowercase UUID');
  if (!isJobType(input.type)) throw new Error(`type must be one of: ${JOB_TYPES.join(', ')}`);
  const pages = input.pages ?? 5;
  if (!isWholeNumber(pages, 1, 50)) throw new Error('pages must be a whole number from 1 to 50');
  const jams = input.jams ?? 0;
  if (!isWholeNumber(jams, 0, 99)) throw new Error('jams must be a whole number from 0 to 99');
  const title = input.title ?? 'Untitled';
  if (typeof title !== 'string' || title.length === 0 || title.length > 80) {
    throw new Error('title must be 1 to 80 characters');
  }
  return { id, title, type: input.type, pages, jams, createdAt: new Date().toISOString() };
}

/** The retry rule: try again until `maxAttempts` is used up, then give up. */
export function afterFailure(attempt: number, maxAttempts: number): 'retry' | 'dead-letter' {
  return attempt < maxAttempts ? 'retry' : 'dead-letter';
}

/** First 8 characters are enough to follow a job in the logs. */
export const shortId = (id: string) => id.slice(0, 8);
