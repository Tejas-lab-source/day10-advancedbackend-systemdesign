import { fork, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import type { JobType } from './job.ts';
import type { JobBoard } from './jobBoard.ts';
import { createLogger } from './logger.ts';
import type { PrinterEvent } from './printerEvents.ts';

const log = createLogger('FLEET');
const PRINTER_SCRIPT = path.join(import.meta.dirname, 'printer.ts');

// Every printer is a full Node.js process, so protect the laptop from too many clicks.
const MAX_PRINTERS = 12;

/** Starts and kills printers. Each printer is a real child process with its own pid. */
export class PrinterFleet {
  private readonly processes = new Map<string, ChildProcess>();
  private readonly nextNumber: Record<JobType, number> = { colour: 1, bw: 1, large: 1 };
  private readonly board: JobBoard;

  constructor(board: JobBoard) {
    this.board = board;
  }

  /** Returns the new printer's name, or undefined if the limit is reached. */
  add(type: JobType): string | undefined {
    if (this.processes.size >= MAX_PRINTERS) return undefined;
    const name = `${type}-${this.nextNumber[type]++}`;
    const child = fork(PRINTER_SCRIPT, [name, type]);
    this.processes.set(name, child);
    this.board.forgetDeadPrinters(type);
    this.board.printerAdded(name, type, child.pid ?? 0);
    log(`Started printer ${name} as process ${child.pid}`);

    child.on('message', (event) => this.board.apply(name, event as PrinterEvent));
    child.on('error', (error) => log(`Printer ${name}: ${error.message}`));
    child.on('exit', (code, signal) => {
      this.processes.delete(name);
      const how = signal ? `killed with ${signal}` : `exit code ${code}`;
      log(`Printer ${name} (process ${child.pid}) is gone: ${how}`);
      this.board.printerStopped(name, how);
    });
    return name;
  }

  /**
   * SIGKILL cannot be caught. The printer gets no chance to say goodbye, to send an ack or to
   * return its job, just like a crash.
   */
  kill(name: string): boolean {
    const child = this.processes.get(name);
    if (!child) return false;
    log(`Killing printer ${name} (process ${child.pid}) with SIGKILL`);
    return child.kill('SIGKILL');
  }

  stopAll(): void {
    for (const child of this.processes.values()) child.kill('SIGKILL');
  }
}
