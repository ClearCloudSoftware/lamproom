import { connection } from 'next/server';
import { modelsView } from '../../../../packages/cli/src/agent-models.ts';
import { dataDir, refused } from '../../flows/local.ts';

/** `?cli=claude-code|opencode`: the models a settings cell may hold (`offeredModels`: for OpenCode, the approved ones), from the CLI's saved list unless over an hour old or `refresh=1`; a failed list falls back to the saved one with an `error`. */
export async function GET(request: Request) {
  await connection();
  const no = refused(request);
  if (no) return no;
  const q = new URL(request.url).searchParams;
  const cli = q.get('cli');
  if (cli !== 'claude-code' && cli !== 'opencode') return Response.json({ error: 'cli must be claude-code or opencode' }, { status: 400 });
  return Response.json(await modelsView(dataDir(), cli, q.get('refresh') === '1'));
}
