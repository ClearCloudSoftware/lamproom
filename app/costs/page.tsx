import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Costs } from './costs.tsx';

export const metadata: Metadata = { title: 'Cost · Lamproom' };

/** `lamproom/cost`: spend per day, the burn rate now, and the wasted runs. Everything on it loads in the browser, from /api/costs. */
export default function CostsPage() {
  return (
    <Suspense>
      <Costs />
    </Suspense>
  );
}
