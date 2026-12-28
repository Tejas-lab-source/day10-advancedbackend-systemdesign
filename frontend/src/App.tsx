import { useEffect, useState } from 'react';
import { requeueDead, sendJob, useSnapshot, type JobType, type Snapshot } from './api';
import { Lane } from './Lane';
import { jammingJob, mixedJobs } from './sampleJobs';

const LANES: { type: JobType; label: string }[] = [
  { type: 'colour', label: 'Colour' },
  { type: 'bw', label: 'Black & white' },
  { type: 'large', label: 'Large format' },
];

export function App() {
  const { snapshot, apiOnline } = useSnapshot();
  const [error, setError] = useState('');

  // Every button goes through here, so a refused request is always visible.
  const run = (action: () => Promise<unknown>) => {
    setError('');
    action().catch((problem: Error) => setError(problem.message));
  };

  if (!snapshot) return <p className="loading">{apiOnline ? 'Connecting…' : 'The API is not running.'}</p>;

  const waiting = LANES.reduce((sum, { type }) => sum + (snapshot.queues[`print.${type}`] ?? 0), 0);
  const printing = snapshot.printers.filter((printer) => printer.status === 'printing').length;
  const retrying = snapshot.queues['print.retry-wait'] ?? 0;
  const dead = snapshot.queues['print.dead-letters'] ?? 0;
  const online = apiOnline && snapshot.brokerConnected;

  return (
    <div className="page">
      <header className="top">
        <div>
          <h1>Distributed Print Job System</h1>
          <p>RabbitMQ is real. Printers are real processes. Paper and jobs are simulated.</p>
        </div>
        <span className={`broker ${online ? 'up' : 'down'}`}>
          {!apiOnline ? '✕ API offline' : online ? '✓ RabbitMQ online' : '✕ RabbitMQ offline'}
        </span>
        <ThemeButton />
      </header>

      <div className="toolbar">
        <button className="primary" onClick={() => run(() => Promise.all(mixedJobs().map(sendJob)))}>
          Send 10 mixed jobs
        </button>
        <button onClick={() => run(() => sendJob(jammingJob()))}>Send a job that always jams</button>
        {error && <p className="error" role="alert">✕ {error}</p>}
        {!error && !online && <p className="error">Numbers show the last known state</p>}
      </div>

      <dl className="numbers">
        <Figure label="Waiting" value={waiting} />
        <Figure label="Printing" value={printing} />
        <Figure label="Waiting to retry" value={retrying} />
        <Figure label="Completed" value={snapshot.completedCount} />
        <Figure label="Dead" value={dead} alert={dead > 0} />
      </dl>

      <main>
        <div className="lanes">
          {LANES.map(({ type, label }) => (
            <Lane
              key={type}
              type={type}
              label={label}
              waiting={snapshot.queues[`print.${type}`] ?? 0}
              printers={snapshot.printers.filter((printer) => printer.type === type)}
              run={run}
            />
          ))}
        </div>
        <aside>
          <DeadLetterPanel snapshot={snapshot} run={run} />
          <section className="panel story">
            <h2>What happened</h2>
            <ol>
              {snapshot.story.map((line) => (
                <li key={line.id} className={line.tone}>
                  <time>{new Date(line.at).toLocaleTimeString([], { hour12: false })}</time>
                  <span>{line.text}</span>
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </main>
    </div>
  );
}

function Figure({ label, value, alert }: { label: string; value: number; alert?: boolean }) {
  return (
    <div className={alert ? 'figure alert' : 'figure'}>
      <dt>{alert ? `! ${label}` : label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function DeadLetterPanel({ snapshot, run }: { snapshot: Snapshot; run: (action: () => Promise<unknown>) => void }) {
  const { deadJobs, settings } = snapshot;
  return (
    <section className="panel dead-letters">
      <header>
        <h2>Dead letter queue</h2>
        {deadJobs.length > 1 && <button onClick={() => run(() => requeueDead())}>Requeue all</button>}
      </header>
      {deadJobs.length === 0 && (
        <p className="empty">
          Empty. A job comes here after {settings.maxAttempts} failed attempts, {settings.retryDelayMs / 1000} s apart.
        </p>
      )}
      <ul>
        {deadJobs.map((job, index) => (
          <li key={`${job.id}-${index}`}>
            <span>
              <b>{job.title}</b> <code>{job.id.slice(0, 8)}</code>
              <small>
                {job.type}, failed {job.attempts} times
              </small>
            </span>
            <button onClick={() => run(() => requeueDead(job.id))}>Fix &amp; requeue</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ThemeButton() {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem('theme');
    return saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  });
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('theme', dark ? 'dark' : 'light');
  }, [dark]);
  return <button onClick={() => setDark(!dark)}>{dark ? 'Light mode' : 'Dark mode'}</button>;
}
