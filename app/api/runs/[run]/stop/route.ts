import { z } from 'zod';
import { stopRun } from '../../../../../packages/cli/src/flow-logs.ts';
import { refused, runsDir, withReason } from '../../../flows/local.ts';

const Stop = z.object({ run: z.number().int().positive().optional() });

/**
 * Asks the run's host to stop, as one Ctrl+C would; `--resume` continues it. A body `{ run }` stops that one step
 * run instead, and its step waits for Retry or Fail. No body stops the whole flow.
 */
export const POST = withReason(async (request: Request, { params }: { params: Promise<{ run: string }> }) => {
  const no = refused(request);
  if (no) return no;
  const text = await request.text();
  let one: number | undefined;
  if (text.trim()) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return Response.json({ error: 'send { run? }' }, { status: 400 });
    }
    const input = Stop.safeParse(json);
    if (!input.success) return Response.json({ error: 'run: a positive whole number' }, { status: 400 });
    one = input.data.run;
  }
  const { run } = await params;
  const why = stopRun(runsDir(), run, one);
  return why ? Response.json({ error: why }, { status: 409 }) : Response.json({ ok: true });
});
