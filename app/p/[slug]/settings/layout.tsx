import type { ReactNode } from 'react';
import { Suspense } from 'react';
import { ProjectSettingsFrame } from '../../../projects/project-settings.tsx';

/** `/p/<slug>/settings/*`: a project's settings, a section per page beside a sidebar listing them, as `/settings` has Lamproom's. */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <ProjectSettingsFrame>{children}</ProjectSettingsFrame>
    </Suspense>
  );
}
