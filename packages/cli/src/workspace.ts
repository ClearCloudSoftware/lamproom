/**
 * Task workspaces from the command line: `lr-run-flow --workspace <id>` works in one, and `pnpm lr-workspace`
 * (workspace-cli.ts) lists, diffs, updates, lands and removes them. Only ever removed by hand.
 */
import { join } from 'node:path';
import { worktreeWorkspace } from '@lamproom/adapters';
import { linkRefusal } from './lock.ts';
import { repoOf } from './workspace-git.ts';

/**
 * Makes task `id`'s workspace in the repo of `folder`'s project (in `dataDir`), or picks it up again; `folder` is the
 * run's place in it. `making`: told the worktree's path just before git makes it.
 */
export async function openWorkspace(folder: string, id: string, dataDir: string, making?: (path: string) => void): Promise<{ path: string; branch?: string; reused: boolean; folder: string } | { error: string }> {
  const repo = repoOf(folder, dataDir);
  if ('error' in repo) return repo;
  const lamproom = join(repo.root, '.lamproom');
  const link = linkRefusal(lamproom) ?? linkRefusal(join(lamproom, 'worktrees'));
  if (link) return { error: link };
  try {
    const ws = await worktreeWorkspace(repo.root, making).create({ id });
    return { ...ws, folder: join(ws.path, repo.sub) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
