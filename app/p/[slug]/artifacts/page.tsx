import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ArtifactsPage } from '../../../projects/artifacts.tsx';
import '../../../docs/docs.css';

export const metadata: Metadata = { title: 'Artifacts · Lamproom' };

/** `/p/<slug>/artifacts`: every artifact one project's runs wrote. Slug is read in the browser. */
export default function Page() {
  return (
    <Suspense>
      <ArtifactsPage />
    </Suspense>
  );
}
