import { randomUUID } from 'node:crypto';
import { access, link, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Job } from './job.ts';

export type Receipt = { job: Job; printer: string; finishedAt: string };

/**
 * One small file per printed job. This is what makes printers idempotent: before printing,
 * a printer checks if a receipt with this job id exists. With many servers you would use a
 * database table with a unique job id instead of a shared folder.
 */
export class ReceiptStore {
  private readonly folder: string;

  constructor(dataDir: string) {
    this.folder = path.join(dataDir, 'receipts');
  }

  async has(jobId: string): Promise<boolean> {
    return access(this.fileFor(jobId)).then(() => true, () => false);
  }

  /** Returns false if another printer already saved a receipt for this job. */
  async save(receipt: Receipt): Promise<boolean> {
    await mkdir(this.folder, { recursive: true });
    const temporary = path.join(this.folder, `${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(receipt), { flush: true });
    try {
      // link() is atomic and fails if the name exists, so a receipt is never half written or replaced.
      await link(temporary, this.fileFor(receipt.job.id));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    } finally {
      await unlink(temporary);
    }
  }

  async list(): Promise<Receipt[]> {
    await mkdir(this.folder, { recursive: true });
    const files = (await readdir(this.folder)).filter((file) => file.endsWith('.json'));
    const receipts = await Promise.all(
      files.map(async (file) => JSON.parse(await readFile(path.join(this.folder, file), 'utf8')) as Receipt),
    );
    return receipts.sort((a, b) => a.finishedAt.localeCompare(b.finishedAt));
  }

  private fileFor(jobId: string): string {
    return path.join(this.folder, `${jobId}.json`);
  }
}
