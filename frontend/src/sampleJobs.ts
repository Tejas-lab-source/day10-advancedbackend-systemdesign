import type { JobType, NewJob } from './api';

// SIMULATED jobs for the demo buttons.
const SAMPLES: NewJob[] = [
  { title: 'Holiday photos', type: 'colour', pages: 6 },
  { title: 'Exam papers', type: 'bw', pages: 8 },
  { title: 'Event poster', type: 'large', pages: 4 },
  { title: 'Pitch deck', type: 'colour', pages: 7 },
  { title: 'Library form', type: 'bw', pages: 5 },
  { title: 'Menu cards', type: 'colour', pages: 5 },
  { title: 'Lecture notes', type: 'bw', pages: 9 },
  { title: 'Floor plan', type: 'large', pages: 5 },
  { title: 'Brochure', type: 'colour', pages: 8 },
  { title: 'Invoices', type: 'bw', pages: 6 },
];

export const mixedJobs = (): NewJob[] => SAMPLES;

export const jammingJob = (): NewJob => ({ title: 'Crumpled paper', type: 'bw', pages: 4, jams: 99 });

export const jobOfType = (type: JobType): NewJob => {
  const matching = SAMPLES.filter((job) => job.type === type);
  return matching[Math.floor(Math.random() * matching.length)]!;
};
