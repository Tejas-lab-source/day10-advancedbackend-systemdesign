import { shortId, type Job, type JobType } from './job.ts';
import type { PrinterEvent } from './printerEvents.ts';
import type { Receipt } from './receipts.ts';

export type JobStatus = 'queued' | 'printing' | 'retry-wait' | 'dead' | 'completed';
export type JobView = Job & { status: JobStatus; attempt: number; printer?: string; finishedAt?: string };
export type PrinterView = {
  name: string;
  type: JobType;
  pid: number;
  status: 'starting' | 'idle' | 'printing' | 'offline' | 'dead';
  current?: { jobId: string; title: string; page: number; pages: number; attempt: number; redelivered: boolean };
  printed: number;
};
export type StoryTone = 'info' | 'good' | 'warn' | 'bad';
export type StoryLine = { id: number; at: string; tone: StoryTone; text: string };

const MAX_FINISHED_IN_MEMORY = 200;
const MAX_STORY_LINES = 60;

/**
 * What the dashboard shows. This is only a picture built from events, kept in memory.
 * The real jobs live in RabbitMQ, so losing this picture never loses a job.
 */
export class JobBoard {
  readonly jobs = new Map<string, JobView>();
  readonly printers = new Map<string, PrinterView>();
  readonly story: StoryLine[] = [];
  private readonly completedIds = new Set<string>();
  private nextStoryId = 1;

  get completedCount(): number {
    return this.completedIds.size;
  }

  loadReceipts(receipts: Receipt[]): void {
    for (const { job, printer, finishedAt } of receipts) this.markCompleted(job, printer, finishedAt);
  }

  tell(tone: StoryTone, text: string): void {
    this.story.unshift({ id: this.nextStoryId++, at: new Date().toISOString(), tone, text });
    this.story.length = Math.min(this.story.length, MAX_STORY_LINES);
  }

  jobQueued(job: Job): void {
    // A printer can be faster than our publisher confirm, so never overwrite a newer status.
    if (!this.jobs.has(job.id)) this.jobs.set(job.id, { ...job, status: 'queued', attempt: 1 });
  }

  /** An operator requeued this dead job, so it starts from the beginning. */
  jobRequeued(job: Job): void {
    this.jobs.set(job.id, { ...job, status: 'queued', attempt: 1 });
    this.tell('info', `Job ${shortId(job.id)} was requeued from the dead letter queue`);
  }

  printerAdded(name: string, type: JobType, pid: number): void {
    this.printers.set(name, { name, type, pid, status: 'starting', printed: 0 });
  }

  printerStopped(name: string, how: string): void {
    const printer = this.printers.get(name);
    if (!printer) return;
    const heldJob = this.releaseJob(printer);
    printer.status = 'dead';
    this.tell('bad', `Printer ${name} (pid ${printer.pid}) stopped: ${how}`);
    if (heldJob) {
      this.tell('warn', `Job ${shortId(heldJob.id)} had no ack, so RabbitMQ puts it back in the queue`);
    }
  }

  /** Removes the cards of dead printers of one type, to make room for a new one. */
  forgetDeadPrinters(type: JobType): void {
    for (const printer of this.printers.values()) {
      if (printer.type === type && printer.status === 'dead') this.printers.delete(printer.name);
    }
  }

  apply(printerName: string, event: PrinterEvent): void {
    const printer = this.printers.get(printerName);
    // A last message can arrive after the process has gone. Ignore it.
    if (!printer || printer.status === 'dead') return;

    switch (event.kind) {
      case 'ready':
        if (printer.status !== 'printing') printer.status = 'idle';
        break;
      case 'released':
      case 'offline':
        this.releaseJob(printer);
        printer.status = 'offline';
        break;
      case 'started': {
        const { job, attempt, redelivered } = event;
        printer.status = 'printing';
        printer.current = { jobId: job.id, title: job.title, page: 0, pages: job.pages, attempt, redelivered };
        this.jobs.set(job.id, { ...job, status: 'printing', attempt, printer: printerName });
        if (redelivered) this.tell('warn', `${printerName} picked up job ${shortId(job.id)} again (redelivered)`);
        break;
      }
      case 'page':
        if (printer.current?.jobId === event.jobId) printer.current.page = event.page;
        break;
      case 'completed':
        this.becomeIdle(printer);
        if (!event.duplicate) printer.printed++;
        this.markCompleted(event.job, printerName, new Date().toISOString());
        this.tell(
          event.duplicate ? 'warn' : 'good',
          event.duplicate
            ? `${printerName} skipped job ${shortId(event.job.id)}: already printed`
            : `${printerName} finished job ${shortId(event.job.id)} "${event.job.title}"`,
        );
        break;
      case 'retrying':
        this.becomeIdle(printer);
        this.jobs.set(event.job.id, { ...event.job, status: 'retry-wait', attempt: event.attempt });
        this.tell('warn', `Job ${shortId(event.job.id)} failed on attempt ${event.attempt} (${event.reason}). Retry later`);
        break;
      case 'dead':
        this.becomeIdle(printer);
        this.jobs.set(event.job.id, { ...event.job, status: 'dead', attempt: event.attempt });
        this.tell('bad', `Job ${shortId(event.job.id)} failed ${event.attempt} times. Moved to the dead letter queue`);
        break;
    }
  }

  private becomeIdle(printer: PrinterView): void {
    printer.status = 'idle';
    printer.current = undefined;
  }

  /** The printer lost its job. Show the job as queued, unless another printer already has it. */
  private releaseJob(printer: PrinterView): JobView | undefined {
    const job = printer.current && this.jobs.get(printer.current.jobId);
    printer.current = undefined;
    if (!job || job.status !== 'printing' || job.printer !== printer.name) return undefined;
    job.status = 'queued';
    job.printer = undefined;
    return job;
  }

  private markCompleted(job: Job, printer: string, finishedAt: string): void {
    const attempt = this.jobs.get(job.id)?.attempt ?? 1;
    this.completedIds.add(job.id);
    this.jobs.delete(job.id); // insert again at the end, so the map stays in finishing order
    this.jobs.set(job.id, { ...job, status: 'completed', attempt, printer, finishedAt });
    const finished = [...this.jobs.values()].filter((item) => item.status === 'completed');
    for (const old of finished.slice(0, -MAX_FINISHED_IN_MEMORY)) this.jobs.delete(old.id);
  }
}
