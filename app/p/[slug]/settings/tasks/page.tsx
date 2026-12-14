import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProjectTaskSource } from '../../../../projects/project-settings.tsx';

export const metadata: Metadata = { title: 'Task source · Project settings · Lamproom' };

/** `/p/<slug>/settings/tasks`: where the project's tasks come from. A static segment, so it wins over `[section]`. The slug is read in the browser. */
export default function Page() {
  return (
    <Suspense>
      <ProjectTaskSource />
    </Suspense>
  );
}
