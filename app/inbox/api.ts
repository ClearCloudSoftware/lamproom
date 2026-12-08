/** The inbox API, as TanStack Query options. Types are the server's own (`packages/cli/src/inbox.ts`). */
import { queryOptions } from '@tanstack/react-query';
import type { Inbox, InboxCard, RunningStep } from '../../packages/cli/src/inbox.ts';
import { call } from '../flows/api.ts';

export type { Inbox, InboxCard, RunningStep };
/** Every question and gate waiting on you; the page refetches it on each pushed change, and polls as a fallback. */
export const inboxQuery = queryOptions({ queryKey: ['inbox'], queryFn: () => call<Inbox>('/api/inbox'), refetchInterval: 10_000 });
