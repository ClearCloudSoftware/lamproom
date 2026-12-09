import { z } from 'zod';
import { answerInLamproom } from '../../../../../packages/cli/src/escalation.ts';
import { body, dataDir, refused, runsDir, withReason } from '../../../flows/local.ts';

const Answer = z.object({ id: z.string().regex(/^[\w-]+$/), answers: z.record(z.string(), z.unknown()) });

/** Answers an open question or gate of the run, `{ id, answers }`; the run's host picks it up, and a Slack message of it is repainted. */
export const POST = withReason(async (request: Request, { params }: { params: Promise<{ run: string }> }) => {
  const no = refused(request);
  if (no) return no;
  const { run } = await params;
  const input = Answer.safeParse(await body(request));
  if (!input.success) return Response.json({ error: 'send { id, answers }' }, { status: 400 });
  const r = answerInLamproom(dataDir(), runsDir(), run, input.data.id, input.data.answers);
  if ('error' in r) return Response.json({ error: r.error }, { status: 409 });
  void r.noted; // Slack's repaint finishes after the reply
  return Response.json({ ok: true });
});
