/**
 * `lr-workspace`: lists, diffs, updates, lands and removes task workspaces (one git worktree per task, the ones the
 * `/workspaces` page shows), over the functions that page's routes call (workspace-git.ts), so a terminal lands and
 * deletes nothing the page would refuse. Exit 0 done, 1 refused (with why), 2 a bad argument.
 */
import type { ParseArgsOptionsConfig } from 'node:util';
import { printable } from './ask/terminal.ts';
import { TASK_ID } from '@lamproom/adapters';
import { afterLand } from './backlog-tick.ts';
import { cliKit, type Io, parse } from './cli-kit.ts';
import { CUT, deleteBranchCommand, shown } from './page-shared.ts';
import { toAbs } from './config.ts';
import { findProject } from './isolation.ts';
import { previewOf, previewView, startPreview, stopBeforeRemoval, stopPreview } from './preview.ts';
import { projectByRef } from './projects.ts';
import { branchOf, diffBase, diffOf, ID_RULE, dryRun, land, landMessage, listWorkspaces, openRepo, removeWorkspace, review, type Strategy, updateFromBase } from './workspace-git.ts';

/** `preview`: stand-ins for tests; `waitMs`: how long `preview` waits for the app (60 s). */
export interface WorkspaceDeps { cwd: string; dataDir: string; runsDir: string; preview?: { start?: typeof startPreview; stop?: typeof stopPreview; waitMs?: number } }

const USAGE = `usage: pnpm lr-workspace list [--folder <dir>] [--project <p>] [--json]
       pnpm lr-workspace diff <task id> [--commit <sha>] [--patch]
       pnpm lr-workspace update <task id>
       pnpm lr-workspace land <task id> --strategy merge|squash|ff [--message <text>] [--dry-run] [--json]
       pnpm lr-workspace clean <task id> [--force]
       pnpm lr-workspace preview <task id> [--stop] [--json]
Every command takes --folder <dir> (default: where you ran pnpm) or --project <slug|id>.`;
const SCOPE = { folder: { type: 'string' }, project: { type: 'string' } } as const;
const OPTIONS: Record<string, ParseArgsOptionsConfig> = {
  list: { ...SCOPE, json: { type: 'boolean' } },
  diff: { ...SCOPE, commit: { type: 'string' }, patch: { type: 'boolean' } },
  update: SCOPE,
  land: { ...SCOPE, strategy: { type: 'string' }, message: { type: 'string' }, 'dry-run': { type: 'boolean' }, json: { type: 'boolean' } },
  clean: { ...SCOPE, force: { type: 'boolean' } },
  preview: { ...SCOPE, stop: { type: 'boolean' }, json: { type: 'boolean' } },
};
const STRATEGIES: readonly string[] = ['merge', 'squash', 'ff'];

export async function workspaceCli(args: string[], io: Io, deps: WorkspaceDeps): Promise<number> {
  const kit = cliKit('lr-workspace', USAGE, io);
  const { out, err, usage, refused } = kit;
  const parsed = parse(args, OPTIONS, kit);
  if (typeof parsed === 'number') return parsed;
  const { cmd, v, pos } = parsed;
  if (pos.length !== (cmd === 'list' ? 0 : 1)) return usage();
  if (cmd !== 'list' && !TASK_ID.test(pos[0])) return usage(`task id ${JSON.stringify(pos[0])}: ${ID_RULE}`);
  if (v.folder !== undefined && v.project !== undefined) return usage('give --folder or --project, not both');
  const strategy = v.strategy as string | undefined;
  if (cmd === 'land' && (strategy === undefined || !STRATEGIES.includes(strategy))) return usage('--strategy merge, squash or ff is required');

  // The folder the repo is found from: the project's repo, or --folder (default: where pnpm ran).
  let input: string;
  if (v.project !== undefined) {
    const p = projectByRef(deps.dataDir, v.project as string);
    if (!p) return refused(`no project ${v.project}; pnpm lr-project list names them`);
    input = p.repoPath;
  } else input = toAbs((v.folder as string | undefined) ?? deps.cwd, deps.cwd);
  /** Where a hint's next command finds the repo: nothing when it is where the person already is. */
  const scope = v.project !== undefined ? ` --project ${shown(v.project as string)}` : v.folder !== undefined ? ` --folder ${shown(v.folder as string)}` : '';
  const fail = (why: string, conflicts?: string[]) => {
    for (const c of conflicts ?? []) err(`  conflict: ${c}`);
    return refused(why);
  };

  if (cmd === 'clean') {
    // openRepo, as the page: a detached HEAD is refused, since what counts as merged is judged against the branch checked out.
    const repo = openRepo(input, deps.dataDir);
    if ('error' in repo) return refused(repo.error);
    const no = await stopBeforeRemoval(deps.dataDir, input, pos[0]); // its app has the folder open
    if ('error' in no) return refused(no.error);
    if (no.stopped) out(`-- stopped the preview of task ${pos[0]}`);
    const r = await removeWorkspace(repo.root, repo.sub, pos[0], !!v.force, deps.runsDir);
    if (!r.ok) return refused(r.error);
    out(`-- removed the workspace of task ${pos[0]}`);
    if (r.branchKept) out(`-- kept branch ${r.branchKept}: it has commits not merged into HEAD; delete it with ${deleteBranchCommand(repo.root, r.branchKept)}`);
    return 0;
  }

  const repo = openRepo(input, deps.dataDir);
  if ('error' in repo) return refused(repo.error);
  const id = pos[0];

  if (cmd === 'preview') return preview(id, repo.root, input, !!v.stop, !!v.json, kit, io, deps);

  if (cmd === 'list') {
    // ponytail: marking landed costs a few git calls a workspace (about 0.3 s each, measured on the app's list), fine for a one-shot command; the page's poll skips it.
    const rows = listWorkspaces(repo, deps.runsDir, { landed: true });
    if (v.json) io.out(printable(JSON.stringify({ repo, rows }, null, 2)));
    else {
      out(`workspaces of ${repo.root} (base ${repo.base} @ ${repo.head})`);
      if (!rows.length) out('no workspaces');
      for (const r of rows) {
        // A squash land leaves the branch ahead; its work is in the base all the same.
        out([r.id, r.landed && r.state === 'unmerged' ? 'landed' : r.state, `+${r.ahead}/-${r.behind}`, r.branch, r.path].join('  ') + (r.uncommitted.length ? `  uncommitted ${r.uncommitted.length}` : '') + (r.lastRun ? `  last run ${r.lastRun.flow} ${r.lastRun.status}` : ''));
        if (r.problem) out(`  ${r.problem}`);
        if (r.fix) out(`  → ${r.fix}`);
      }
    }
    return 0;
  }

  if (cmd === 'diff') {
    const files = diffOf(input, id, deps.dataDir, v.commit as string | undefined);
    if ('error' in files) return refused(files.error);
    if (!files.length) out('no changes');
    for (const f of files) {
      out(f.binary ? `binary  ${f.path}` : `+${f.a} -${f.d}  ${f.path}`);
      if (!v.patch || f.binary) continue;
      io.out(printable(f.patch)); // agent-written files: a control character in one must not reach the terminal raw
      const rows = f.patch.split('\n');
      if (rows.length >= CUT && rows[CUT - 1] !== '') out(`-- cut at ${CUT} lines; the rest: git -C ${shown(repo.root)} ${v.commit === undefined ? `diff ${shown(diffBase(repo, id))}...${shown(branchOf(id))}` : `show ${shown(v.commit as string)}`} -- ${shown(f.path)}`);
    }
    return 0;
  }

  if (cmd === 'update') {
    const r = updateFromBase(input, id, deps.runsDir, deps.dataDir);
    if (!r.ok) return fail(r.error, r.conflicts);
    out(`-- ${branchOf(id)} now on ${repo.base}: ${r.head}`);
    return 0;
  }

  if (cmd === 'land' && v['dry-run']) {
    const r = dryRun(input, id, deps.runsDir, deps.dataDir, { strategy: strategy as Strategy, message: v.message as string | undefined });
    if (v.json) {
      // The page's answer, with the strategy's own checks; exit 1 when landing would be refused or would conflict.
      io.out(printable(JSON.stringify(r, null, 2)));
      return r.ok && !r.checks?.some((c) => !c.ok) ? 0 : 1;
    }
    for (const c of r.checks ?? []) out(`${c.ok ? 'ok' : 'no'}  ${c.text}`);
    if (!r.ok) return fail(r.error, r.conflicts);
    if (r.checks?.some((c) => !c.ok)) return refused('landing would be refused; see the checks above');
    out(`-- ${branchOf(id)} would land in ${repo.base} with no conflicts`);
    return 0;
  }

  // land
  let message = v.message as string | undefined;
  if (message === undefined) {
    const rv = strategy === 'ff' ? undefined : review(input, id, deps.runsDir, deps.dataDir); // ff makes no commit of its own
    if (rv && 'error' in rv) return refused(rv.error);
    message = rv ? landMessage(rv) : '';
  }
  const no = await stopBeforeRemoval(deps.dataDir, input, id); // its app is running on the branch being landed
  if ('error' in no) return refused(no.error);
  if (no.stopped) out(`-- stopped the preview of task ${id}`);
  const r = land(input, id, strategy as Strategy, message, deps.runsDir, deps.dataDir);
  if (!r.ok) return fail(r.error, r.conflicts);
  const notes = await afterLand(deps.dataDir, input, id, repo, r.head); // the cards are done, their backlog boxes ticked, their Jira issues told
  if (v.json) {
    io.out(printable(JSON.stringify({ ok: true, base: repo.base, head: r.head, ...(r.note && { note: r.note }), notes }, null, 2)));
    return 0;
  }
  out(`-- landed: ${repo.base} is now at ${r.head}`);
  if (r.note) out(`-- ${r.note}`);
  for (const n of notes) out(`-- ${n}`);
  out(`→ pnpm lr-workspace clean ${shown(id)}${scope}`);
  return 0;
}

/** `preview`: starts task `id`'s preview and says where it is, or stops it. */
async function preview(id: string, root: string, folder: string, stop: boolean, json: boolean, kit: ReturnType<typeof cliKit>, io: Io, deps: WorkspaceDeps): Promise<number> {
  const { out, refused } = kit;
  const say = (v: unknown) => io.out(printable(JSON.stringify(v, null, 2)));
  const project = findProject(deps.dataDir, root);
  if (stop) {
    if (!project) return refused(`${root} is not in a Lamproom project`);
    const r = await (deps.preview?.stop ?? stopPreview)(deps.dataDir, project.id, id);
    if (json) say(r);
    if (r.running) return refused(`the preview of task ${id} did not stop within 10 seconds; run --stop again`);
    if (json) return 0;
    if (!r.stopped) out(`-- no preview of task ${id} is running`);
    else {
      out(`-- stopped the preview of task ${id}`);
      if (r.leftFiles) out(`-- it left ${r.leftFiles} ${r.leftFiles === 1 ? 'file' : 'files'} uncommitted in the workspace`);
    }
    return 0;
  }
  // One already running is shown, not refused: that is how a start that outlasted the wait is looked at again.
  const running = project && previewOf(deps.dataDir, project.id, id);
  if (!running || running.state === 'failed') {
    const r = await (deps.preview?.start ?? startPreview)(deps.dataDir, deps.runsDir, folder, id);
    if (!r.ok) return refused(r.error);
  }
  let s = project ? previewOf(deps.dataDir, project.id, id) : undefined;
  for (const end = Date.now() + (deps.preview?.waitMs ?? 60_000); s?.state === 'starting' && Date.now() < end; ) {
    await new Promise((r) => setTimeout(r, 200));
    s = previewOf(deps.dataDir, project!.id, id);
  }
  if (!s) return refused(`the preview of task ${id} stopped as it started; its output is in ${deps.dataDir}/previews`);
  if (json) say(previewView(s));
  if (s.state === 'failed') return refused(`the preview of task ${id} failed: ${s.error ?? 'it did not start'}`);
  if (!json) out(s.state === 'ready' ? `-- preview of task ${id}: ${s.url}` : 'starting… run again to see the address');
  return 0;
}
