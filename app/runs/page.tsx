import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Runs } from './runs.tsx';
import '../flows/flows.css';
import '../docs/docs.css';

export const metadata: Metadata = { title: 'Runs · Lamproom' };

/** `lamproom/runs`: lr-run-flow's runs and their logs. Everything on it loads in the browser, from /api/runs. */
export default function RunsPage() {
  return (
    <Suspense>
      <Runs />
    </Suspense>
  );
}
