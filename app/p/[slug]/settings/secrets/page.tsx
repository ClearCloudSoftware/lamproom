import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProjectSecrets } from '../../../../projects/project-settings.tsx';

export const metadata: Metadata = { title: 'Secrets · Project settings · Lamproom' };

/** `/p/<slug>/settings/secrets`: the project's secrets for a workspace preview. A static segment, so it wins over `[section]`. The slug is read in the browser. */
export default function Page() {
  return (
    <Suspense>
      <ProjectSecrets />
    </Suspense>
  );
}
