import { addPrinter, killPrinter, sendJob, type JobType, type Printer } from './api';
import { jobOfType } from './sampleJobs';

const MAX_SHEETS = 24;

type Run = (action: () => Promise<unknown>) => void;
type LaneProps = { type: JobType; label: string; waiting: number; printers: Printer[]; run: Run };

/** One queue on the left and the printers that compete for its jobs on the right. */
export function Lane({ type, label, waiting, printers, run }: LaneProps) {
  return (
    <section className={`lane lane-${type}`}>
      <div className="queue">
        <div className="queue-title">
          <h2>{label}</h2>
          <code>print.{type}</code>
        </div>
        <div className="queue-body">
          <strong className="queue-count">{waiting}</strong>
          <div className="sheets" aria-hidden="true">
            {Array.from({ length: Math.min(waiting, MAX_SHEETS) }, (_, index) => (
              <span key={index} className="sheet" />
            ))}
            {waiting > MAX_SHEETS && <span className="more">+{waiting - MAX_SHEETS}</span>}
          </div>
        </div>
        <div className="queue-actions">
          <button onClick={() => run(() => sendJob(jobOfType(type)))}>+ Job</button>
          <button onClick={() => run(() => addPrinter(type))}>+ Printer</button>
        </div>
      </div>
      <div className="printers">
        {printers.length === 0 && <p className="empty">No printer. Jobs wait safely in the queue.</p>}
        {printers.map((printer) => (
          <PrinterCard key={printer.name} printer={printer} run={run} />
        ))}
      </div>
    </section>
  );
}

const STATUS_TEXT: Record<Printer['status'], string> = {
  starting: '… Starting',
  idle: '✓ Free',
  printing: '▶ Printing',
  offline: '! No broker',
  dead: '✕ Killed',
};

function PrinterCard({ printer, run }: { printer: Printer; run: Run }) {
  const { current } = printer;
  return (
    <article className={`printer is-${printer.status}`}>
      <header>
        <h3>{printer.name}</h3>
        <span className="status">{STATUS_TEXT[printer.status]}</span>
      </header>
      {current ? (
        <div className="work">
          <p className="job-title">
            {current.title} <code>{current.jobId.slice(0, 8)}</code>
          </p>
          <progress max={current.pages} value={current.page} />
          <p className="detail">
            Page {current.page} of {current.pages}
            {current.attempt > 1 && <span className="tag">Attempt {current.attempt}</span>}
            {current.redelivered && <span className="tag">↻ Redelivered</span>}
          </p>
        </div>
      ) : (
        <p className="work detail">
          {printer.status === 'dead' ? 'The process is gone' : `${printer.printed} printed`}
        </p>
      )}
      <footer>
        <span className="detail">pid {printer.pid}</span>
        {printer.status !== 'dead' && (
          <button className="danger" onClick={() => run(() => killPrinter(printer.name))}>
            Kill
          </button>
        )}
      </footer>
    </article>
  );
}
