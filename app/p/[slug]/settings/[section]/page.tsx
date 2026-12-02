import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProjectSection } from '../../../../projects/project-settings.tsx';

export const metadata: Metadata = { title: 'Project settings · Lamproom' };

/** `/p/<slug>/settings/<section>`: one setting the project inherits, such as `budget`. Slug and section are read in the browser. */
export default function Page() {
  return (
    <Suspense>
      <ProjectSection />
    </Suspense>
  );
}
