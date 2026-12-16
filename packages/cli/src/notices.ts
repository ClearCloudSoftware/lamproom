/** Notes a project shows until the user dismisses them, in the `project_notices` table. */
import { randomUUID } from 'node:crypto';
import { realpathSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { and, asc, eq } from 'drizzle-orm';
import { hostGit } from '@lamproom/adapters';
import { isDir } from './config.ts';
import type { LamproomDb } from './db.ts';
import { commitRepoFile, currentBranch, LITERAL_PATHSPECS, owns } from './projects.ts';
import type { Project } from './projects.ts';
import { projectNoticesTable as N } from './schema.ts';

/** `delete-backlog`: a backlog file was imported and can now be deleted, in the repo or elsewhere on the machine. */
export interface Notice { id: string; projectId: string; kind: 'delete-backlog'; file: string; location: 'repo' | 'machine'; tasks: number; at: string }

/** Replaces the project's notice of the same kind, file and location, so importing a file again leaves one note with the new count. */
export function addNotice(db: LamproomDb, n: Omit<Notice, 'id' | 'at'>, now: Date = new Date()): Notice {
  const notice: Notice = { ...n, id: randomUUID(), at: now.toISOString() };
  db.transaction((tx) => {
    tx.delete(N).where(and(eq(N.projectId, n.projectId), eq(N.kind, n.kind), eq(N.file, n.file), eq(N.location, n.location))).run();
    tx.insert(N).values(notice).run();
  });
  return notice;
}

/** Oldest first; every project's when `projectId` is omitted. */
export function listNotices(db: LamproomDb, projectId?: string): Notice[] {
  return db.select().from(N).where(projectId === undefined ? undefined : eq(N.projectId, projectId)).orderBy(asc(N.at), asc(N.id)).all();
}

/** False when the project has no such notice. */
export function dismissNotice(db: LamproomDb, projectId: string, id: string): boolean {
  return db.delete(N).where(and(eq(N.projectId, projectId), eq(N.id, id))).returning({ id: N.id }).all().length > 0;
}

/**
 * Deletes a repo notice's backlog file and commits that deletion alone on the base branch, as Lamproom commits
 * `.lamproom.yaml` (`commitRepoFile`), then dismisses the notice. A deletion made by hand is committed the same way; a
 * file git never tracked, or whose deletion is committed already, is only dismissed. Changes nothing when the
 * checkout is off the base branch or the path leaves the repo or reaches into `.git`. When git refuses the commit,
 * the file stays deleted and the notice stays, so deleting again retries the commit.
 */
export function deleteBacklog(
  db: LamproomDb,
  project: Pick<Project, 'id' | 'repoPath' | 'baseBranch'>,
  id: string,
): { ok: true } | { ok: false; status: number; error: string } {
  const fail = (status: number, error: string) => ({ ok: false as const, status, error });
  const n = listNotices(db, project.id).find((x) => x.id === id);
  if (!n) return fail(404, 'no such notice; it may be dismissed already');
  if (n.location !== 'repo') return fail(400, `${n.file} is not in the repo; delete it from this machine yourself`);
  const repo = project.repoPath;
  const abs = resolve(repo, n.file);
  // The folder's real path, so a symlinked folder cannot lead outside the repo; a folder deleted by hand has none.
  const full = join(isDir(dirname(abs)) ? realpathSync.native(dirname(abs)) : dirname(abs), basename(abs));
  const rel = relative(repo, full);
  if (!owns(project, full) || full === repo || rel.split(sep)[0] === '.git') return fail(400, `${n.file}: not a file in ${repo}`);
  const on = currentBranch(repo);
  if (!project.baseBranch || on !== project.baseBranch) return fail(409, `${repo} is on ${on ?? 'no branch'}, not ${project.baseBranch ?? 'a base branch'}; check out the base branch, then delete again`);
  try {
    unlinkSync(full);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return fail(400, `${rel}: ${(e as Error).message}`);
  }
  const tracked = hostGit(repo, repo, ['ls-files', '--', rel], { env: LITERAL_PATHSPECS });
  if ('refused' in tracked || tracked.status !== 0) return fail(409, `git cannot read ${repo}: ${'refused' in tracked ? tracked.refused : tracked.stderr.trim()}`);
  if (tracked.stdout.trim()) {
    const why = commitRepoFile(repo, project.baseBranch, rel, `Remove ${rel}; its tasks are on the Lamproom board`);
    if (why) return fail(409, `${rel} is deleted but not committed: ${why}`);
  }
  dismissNotice(db, project.id, id);
  return { ok: true };
}
