import type { Metadata } from 'next';
import { Inbox } from './inbox.tsx';

export const metadata: Metadata = { title: 'Inbox · Lamproom' };

/** `/inbox`: every question and gate waiting on you, across runs. Everything on it loads in the browser, from /api/inbox. */
export default function InboxPage() {
  return <Inbox />;
}
