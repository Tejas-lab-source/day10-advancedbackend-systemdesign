import { beforeEach, expect, it } from 'vitest';
import { createJob, type Job } from '../../src/job.ts';
import { JobBoard } from '../../src/jobBoard.ts';

let board: JobBoard;
let job: Job;

beforeEach(() => {
  board = new JobBoard();
  job = createJob({ type: 'colour', pages: 4 });
  board.printerAdded('colour-1', 'colour', 101);
  board.printerAdded('colour-2', 'colour', 102);
  board.jobQueued(job);
});

const start = (printer: string) =>
  board.apply(printer, { kind: 'started', job, attempt: 1, redelivered: false });

it('shows the job as queued again when its printer dies', () => {
  start('colour-1');
  board.printerStopped('colour-1', 'killed with SIGKILL');
  expect(board.jobs.get(job.id)).toMatchObject({ status: 'queued', printer: undefined });
  expect(board.printers.get('colour-1')).toMatchObject({ status: 'dead', current: undefined });
});

it('does not take the job from the new printer if the exit event arrives late', () => {
  start('colour-1');
  start('colour-2');
  board.printerStopped('colour-1', 'killed with SIGKILL');
  expect(board.jobs.get(job.id)).toMatchObject({ status: 'printing', printer: 'colour-2' });
});

it('counts a job once, even if it is delivered twice', () => {
  board.apply('colour-1', { kind: 'completed', job, duplicate: false });
  board.apply('colour-2', { kind: 'completed', job, duplicate: true });
  expect(board.completedCount).toBe(1);
  expect(board.printers.get('colour-2')?.printed).toBe(0);
});

it('does not move a job back to queued if the printer was faster than the confirm', () => {
  start('colour-1');
  board.jobQueued(job);
  expect(board.jobs.get(job.id)?.status).toBe('printing');
});
