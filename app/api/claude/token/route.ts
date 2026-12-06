import { z } from 'zod';
import { claudeTokenView, removeClaudeToken, saveClaudeToken } from '../../../../packages/cli/src/openrouter.ts';
import { body, dataDir, refused } from '../../flows/local.ts';

const Token = z.object({ token: z.string() });

/** Which Claude token runs would use, never the token. A read, so the page shows it even without the install key; localhost only. */
export async function GET(request: Request) {
  const no = refused(request);
  if (no) return no;
  return Response.json(claudeTokenView(dataDir()));
}

/** Saves `{ token }` (from `claude setup-token`) for Claude's runs; answers with which token runs would use. */
export async function PUT(request: Request) {
  const no = refused(request);
  if (no) return no;
  const input = Token.safeParse(await body(request));
  if (!input.success) return Response.json({ error: 'send { token }' }, { status: 400 });
  const r = saveClaudeToken(dataDir(), input.data.token);
  return r.ok ? Response.json(claudeTokenView(dataDir())) : Response.json({ error: r.error }, { status: 400 });
}

/** Forgets the saved token; an exported one still counts. */
export async function DELETE(request: Request) {
  const no = refused(request);
  if (no) return no;
  removeClaudeToken(dataDir());
  return Response.json(claudeTokenView(dataDir()));
}
