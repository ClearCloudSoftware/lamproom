import { watch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import { touchesInbox } from '../../../../packages/cli/src/inbox.ts';
import { refused, runsDir } from '../../flows/local.ts';

/**
 * Server-sent events: `change` whenever an ask, answer, state or host file changes in any run folder, so the inbox
 * refetches at once. With no runs folder yet there is only the 15 s beat, and the page's poll carries on.
 */
export async function GET(request: Request) {
  const no = refused(request);
  if (no) return no;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          close();
        }
      };
      let watcher: FSWatcher | undefined;
      try {
        // ponytail: one recursive watcher per open inbox; a shared one if many pages watch
        watcher = watch(runsDir(), { recursive: true }, (_event, file) => {
          if (!touchesInbox(file)) return;
          clearTimeout(timer);
          timer = setTimeout(() => send('data: change\n\n'), 150);
        });
        watcher.on('error', () => watcher?.close());
      } catch {
        // no runs folder yet
      }
      const beat = setInterval(() => send(': beat\n\n'), 15_000);
      const close = () => {
        watcher?.close();
        clearInterval(beat);
        clearTimeout(timer);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      request.signal.addEventListener('abort', close);
      send('data: change\n\n');
    },
  });
  return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive' } });
}
