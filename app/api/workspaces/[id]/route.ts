import { z } from 'zod';
import { afterLand, afterPullRequest } from '../../../../packages/cli/src/backlog-tick.ts';
import { BODY_MAX } from '../../../../packages/cli/src/land-message.ts';
import { stopBeforeRemoval } from '../../../../packages/cli/src/preview.ts';
import { dryRun, land, openPullRequest, openRepo, removeWorkspace, review, updateFromBase } from '../../../../packages/cli/src/workspace-git.ts';
import { body, dataDir, refused, runsDir } from '../../flows/local.ts';

/** One task's branch against the base: its commits, the base's since the cut, and the files both changed. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refused(request);
  if (no) return no;
  const { id } = await params;
  const r = review(new URL(request.url).searchParams.get('folder') ?? '', id, runsDir(), dataDir());
  return 'error' in r ? Response.json({ error: r.error }, { status: 422 }) : Response.json(r);
}

const Action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('dry-run'), folder: z.string() }),
  z.object({ action: z.literal('update'), folder: z.string() }),
  z.object({ action: z.literal('land'), folder: z.string(), strategy: z.enum(['merge', 'squash', 'ff']), message: z.string() }),
  // GitHub's own limits are 256 for a title and 65,536 for a body; the body's is a little under it, for the trailer
  z.object({ action: z.literal('pr'), folder: z.string(), title: z.string().min(1).max(256), body: z.string().max(BODY_MAX), draft: z.boolean(), allowGithubChanges: z.boolean().optional() }),
  z.object({ action: z.literal('clean'), folder: z.string(), force: z.boolean().optional() }),
]);

/**
 * What the host does to a task workspace, on a person's say-so: a dry-run merge, an update from the base, landing
 * the branch, or removing the workspace. 422 with git's or lr-workspace's own words when it refuses.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = refused(request);
  if (no) return no;
  const { id } = await params;
  const input = Action.safeParse(await body(request));
  if (!input.success) return Response.json({ error: 'send { action: dry-run | update | land | pr | clean, folder, … }' }, { status: 400 });
  const a = input.data;
  if (a.action === 'dry-run') return Response.json(dryRun(a.folder, id, runsDir(), dataDir()));
  if (a.action === 'pr') {
    const { title, body: text, draft, allowGithubChanges } = a;
    const opened = await openPullRequest(a.folder, id, { title, body: text, draft, allowGithubChanges }, runsDir(), dataDir());
    if (!opened.ok) return Response.json(opened, { status: 422 });
    // The cards are done; a new pull request is told to Jira. A database error is logged and a failed comment is a note: the pull request stands.
    const jira = await afterPullRequest(dataDir(), a.folder, id, opened.url, opened.updated);
    return Response.json({ ok: true, url: opened.url, updated: opened.updated, ...(opened.base && { base: opened.base }), notes: [...(opened.notes ?? []), ...jira] });
  }
  if (a.action === 'land' || a.action === 'clean') {
    const stopped = await stopBeforeRemoval(dataDir(), a.folder, id); // its app has the branch's folder open
    if ('error' in stopped) return Response.json({ ok: false, error: stopped.error }, { status: 422 });
  }
  const r =
    a.action === 'update' ? updateFromBase(a.folder, id, runsDir(), dataDir())
    : a.action === 'land' ? land(a.folder, id, a.strategy, a.message, runsDir(), dataDir())
    : await clean(a.folder, id, !!a.force);
  if (a.action === 'land' && r.ok) {
    // The cards are done, their backlog boxes ticked on the base and their Jira issues told; a skipped tick or a failed comment is a note, the land stands.
    const repo = openRepo(a.folder, dataDir());
    const notes = 'error' in repo ? [] : await afterLand(dataDir(), a.folder, id, repo, 'head' in r ? r.head : undefined);
    return Response.json({ ...r, notes });
  }
  return Response.json(r, { status: r.ok ? 200 : 422 });
}

async function clean(folder: string, id: string, force: boolean) {
  const repo = openRepo(folder, dataDir());
  if ('error' in repo) return { ok: false as const, error: repo.error };
  return removeWorkspace(repo.root, repo.sub, id, force, runsDir());
}
