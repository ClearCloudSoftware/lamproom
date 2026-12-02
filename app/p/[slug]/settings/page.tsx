import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProjectGeneral } from '../../../projects/project-settings.tsx';

export const metadata: Metadata = { title: 'General · Project settings · Lamproom' };

/** `/p/<slug>/settings`: General, what is the project's own, reached from Settings in its side rail. The slug is read in the browser. */
export default function Page() {
  return (
    <Suspense>
      <ProjectGeneral />
    </Suspense>
  );
}
