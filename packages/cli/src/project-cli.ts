/**
 * `lr-project`: registers a repo as a project, lists the projects, and sets or removes one from a terminal, over the
 * functions the app's project routes call (projects.ts). Exit 0 done, 1 refused (with why), 2 a bad argument.
 */
import { basename, resolve } from 'node:path';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { parseDecimal } from '../../core/src/hitl/question.ts';
import { readAppSettings } from './app-settings.ts';
import { printable, printableLine } from './ask/terminal.ts';
import { listRuns } from './flow-logs.ts';
import { projectSettings } from './project.ts';
import { createProject, ownerOf, readProjects, removeProject, repoRoot, updateProject } from './projects.ts';
import { type From, type Overrides, type Resolved, resolveSettings, TRUST, type Trust } from './settings.ts';

export interface ProjectDeps { cwd: string; dataDir: string; flowsDir: string; runsDir: string }

const USAGE = `usage: pnpm lr-project list [--json]
       pnpm lr-project add <repo folder> [--name <name>] [--trust trusted|normal|untrusted] [--check-command <command>]
       pnpm lr-project set <project> [--trust trusted|normal|untrusted|inherit] [--budget-usd <dollars>|inherit] [--check-command <command>]
       pnpm lr-project remove <project> --yes [--purge]
<project>: its slug or id. An empty --check-command removes it. --purge deletes its runs and knowledge assets too.`;
const OPTIONS: Record<string, ParseArgsOptionsConfig> = {
  list: { json: { type: 'boolean' } },
  add: { name: { type: 'string' }, trust: { type: 'string' }, 'check-command': { type: 'string' } },
  set: { trust: { type: 'string' }, 'budget-usd': { type: 'string' }, 'check-command': { type: 'string' } },
  remove: { yes: { type: 'boolean' }, purge: { type: 'boolean' } },
};
const FROM: Record<From, string> = { project: 'this project', type: 'its type', app: 'Lamproom settings' };
const trustLine = ({ value, from }: Resolved['trust']) => `-- trust: ${TRUST[value].label}, ${TRUST[value].tier} (${FROM[from]})`;

export function projectCli(args: string[], io: { out: (line: string) => void; err: (line: string) => void }, deps: ProjectDeps): number {
  // One line per call: names, folders and settings come from projects.json, which a Trusted run's agent can write.
  const out = (s: string) => io.out(printableLine(s));
  const err = (s: string) => io.err(printableLine(s));
  const usage = (why?: string) => {
    if (why) err(`lr-project: ${why}`);
    io.err(USAGE);
    return 2;
  };
  const refused = (why: string) => {
    err(`lr-project: ${why}`);
    return 1;
  };
  const [cmd = '', ...rest] = args;
  if (!Object.hasOwn(OPTIONS, cmd)) return usage();
  let v: Record<string, unknown>;
  let pos: string[];
  try {
    ({ values: v, positionals: pos } = parseArgs({ args: rest, options: OPTIONS[cmd], allowPositionals: true, strict: true }));
  } catch (e) {
    return usage((e as Error).message);
  }
  if (pos.length !== (cmd === 'list' ? 0 : 1)) return usage();
  const [trust, budget, check] = [v.trust, v['budget-usd'], v['check-command']] as (string | undefined)[];
  if (trust !== undefined && !(Object.hasOwn(TRUST, trust) || (cmd === 'set' && trust === 'inherit'))) return usage(`--trust: trusted, normal, untrusted${cmd === 'set' ? ' or inherit' : ''}`);
  const cap = budget === undefined || budget === 'inherit' ? undefined : (parseDecimal(budget) ?? NaN);
  if (cap !== undefined && !(cap > 0)) return usage('--budget-usd: a dollar amount above 0, or inherit');
  if (cmd === 'set' && trust === undefined && budget === undefined && check === undefined) return usage('nothing to set');

  try {
    const app = readAppSettings(deps.dataDir);
    if (cmd === 'list') {
      const rows = readProjects(deps.dataDir).map((p) => ({ ...p, settings: resolveSettings(app, p.type, p.overrides) }));
      if (v.json) io.out(printable(JSON.stringify(rows, null, 2)));
      else if (!rows.length) out('no projects yet; add one with pnpm lr-project add <repo folder>');
      else rows.forEach((p) => out(`${p.slug}  ${TRUST[p.settings.trust.value].label}  ${p.repoPath}  ${p.name}`));
      return 0;
    }
    if (cmd === 'add') {
      const top = repoRoot(pos[0].startsWith('~/') ? pos[0] : resolve(deps.cwd, pos[0]));
      if (!top.ok) return refused(top.error);
      const r = createProject(deps.dataDir, deps.flowsDir, {
        type: 'software', // the one type offered; the others are coming soon
        name: (v.name as string | undefined) ?? basename(top.value),
        repoPath: top.value,
        ...(trust !== undefined && { overrides: { trust: trust as Trust } }),
        ...(check !== undefined && { checkCommand: check }),
      });
      if (!r.ok) return refused(r.error);
      out(`-- added ${r.value.name} (${r.value.slug}): ${r.value.repoPath}`);
      out(trustLine(resolveSettings(app, r.value.type, r.value.overrides).trust));
      if (r.value.notCommitted) out(`-- .lamproom.yaml is not committed: ${r.value.notCommitted}`);
      return 0;
    }
    const p = readProjects(deps.dataDir).find((x) => x.slug === pos[0] || x.id === pos[0]);
    if (!p) return refused(`no project ${pos[0]}; pnpm lr-project list names them`);
    if (cmd === 'remove') {
      const runs = listRuns(deps.runsDir);
      const projects = readProjects(deps.dataDir);
      const mine = runs.filter((r) => ownerOf(projects, r.folder)?.id === p.id);
      const theirs = `its ${mine.length} run${mine.length === 1 ? '' : 's'}`;
      const spent = mine.reduce((n, r) => n + r.spentUsd, 0).toFixed(2);
      if (!v.yes && !v.purge) return refused(`removing ${p.name} forgets its memory, imported tasks and import history; its repo, runs and .lamproom.yaml stay. Add --yes to remove it, with --purge to delete its runs too`);
      if (!v.yes) return refused(`removing ${p.name} with --purge forgets its memory, imported tasks and import history, and deletes ${theirs} and its knowledge assets for good: the cost page loses its $${spent} of spend. Its repo and .lamproom.yaml stay. Add --yes to remove it`);
      const r = removeProject(deps.dataDir, p.id, runs, v.purge ? { runsDir: deps.runsDir } : undefined);
      if (!r.ok) return refused(r.error);
      out(v.purge ? `-- removed ${p.name} and deleted ${theirs}; its repo and .lamproom.yaml stay` : `-- removed ${p.name}; its repo, runs and .lamproom.yaml stay`);
      return 0;
    }
    // set: updateProject replaces the whole set of overrides, so the project's others go back in unchanged.
    const ov: Overrides = { ...p.overrides };
    if (trust === 'inherit') delete ov.trust;
    else if (trust !== undefined) ov.trust = trust as Trust;
    if (budget === 'inherit') delete ov.budget;
    else if (cap !== undefined) ov.budget = { ...resolveSettings(app, p.type, p.overrides).budget.value, capUsd: cap };
    const r = updateProject(deps.dataDir, deps.flowsDir, p.id, {
      ...((trust ?? budget) !== undefined && { overrides: ov }),
      ...(check !== undefined && { checkCommand: check }),
    });
    if (!r.ok) return refused(r.error);
    const s = resolveSettings(app, r.value.type, r.value.overrides);
    const file = projectSettings(r.value.repoPath);
    out(trustLine(s.trust));
    out(`-- budget: ${s.budget.value.capUsd === null ? 'no cap' : `$${s.budget.value.capUsd} a month`} (${FROM[s.budget.from]})`);
    out(`-- check command: ${file.ok ? (file.settings.checkCommand ?? 'none') : `unknown, ${file.errors.join('; ')}`}`);
    if (r.value.notCommitted) out(`-- .lamproom.yaml is not committed: ${r.value.notCommitted}`);
    return 0;
  } catch (e) {
    return refused((e as Error).message);
  }
}
