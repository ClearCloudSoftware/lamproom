import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Runs } from '../../../runs/runs.tsx';
import '../../../flows/flows.css';
import '../../../docs/docs.css';

export const metadata: Metadata = { title: 'Runs · Lamproom' };

/** `/p/<slug>/runs`: the runs screen with one project's runs, so opening a run keeps the rail in that project. Slug is read in the browser. */
export default function Page() {
  return (
    <Suspense>
      <Runs />
    </Suspense>
  );
}
