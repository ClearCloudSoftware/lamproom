/**
 * `lr-project`: registers a repo as a project, lists the projects, and sets or removes one, or lists and forgets its memories, from a terminal, over the
 * functions the app's project routes call (projects.ts). Exit 0 done, 1 refused (with why), 2 a bad argument.
 */
import { platform } from 'node:os';
import { basename, resolve } from 'node:path';
import type { ParseArgsOptionsConfig } from 'node:util';
import { readAppSettings } from './app-settings.ts';
import { printable } from './ask/terminal.ts';
import { cliKit, type Io, parse } from './cli-kit.ts';
import { listRuns } from './flow-logs.ts';
import { forgetAll, forgetMemory, readMemories } from './memory.ts';
import { projectSettings } from './project.ts';
import { createProject, ownerOf, projectByRef, readProjects, removeProject, repoProblems, repoRoot, updateProject } from './projects.ts';
import { buildEdit, FROM, parseFlags, SET_FLAGS, SET_OPTIONS, trustLine } from './project-set.ts';
import { budgetText, resolveSettings, TRUST, type Trust } from './settings.ts';

/** `platform`: the machine's, for the warnings `set --trust` gives; `os.platform()` when left out. */
export interface ProjectDeps { cwd: string; dataDir: string; flowsDir: string; runsDir: string; platform?: string }

const USAGE = `usage: pnpm lr-project list [--json]
       pnpm lr-project add <repo folder> [--name <name>] [--trust trusted|normal|untrusted] [--check-command <command>]
       pnpm lr-project set <project> [--trust trusted|normal|untrusted|inherit] [--check-command <command>]
            [--budget-usd <dollars>|inherit] [--budget-alert-at <1-100>] [--budget-on-limit pause|ask]
            [--memory on|off|inherit] [--draft on|off|inherit]
            [--escalation-channel <#channel>] [--escalation-nudge-min <1-120>] [--escalation inherit]
            [--knowledge-serena on|off] [--knowledge-graphify on|off] [--knowledge-rebuild push|daily|manual] [--knowledge inherit]
            [--memory-mb <n>|none] [--cpus <n>|none]
            [--allow-host <host>]... [--drop-host <host>]...
            [--allow-edits] [--revoke-edits] [--allow-shell <prefix>]... [--revoke-shell <prefix>]... [--clear-approvals]
       pnpm lr-project memory <project> [--json]
       pnpm lr-project forget <project> <memory id> | --all --yes
       pnpm lr-project remove <project> --yes [--purge]
<project>: its slug or id. An empty --check-command removes it. inherit drops the project's own value; a setting of
several fields (budget, escalation, knowledge) keeps the fields you don't give at the values they have now.
--memory-mb and --cpus are the repo's sandbox limits, saved in its .lamproom.yaml; none removes one. --allow-host and
--drop-host edit the hosts a sandbox may reach. --allow-edits and --allow-shell save a rule that lets an agent edit files
or run commands starting with <prefix> without asking; --revoke-edits, --revoke-shell and --clear-approvals take them
away. --clear-approvals cannot go with another approvals flag. remove --purge deletes the project's runs and knowledge
assets too.
memory lists what runs saved about a project, newest first. forget takes one memory by its id or the first 8 or more
characters of it, or every memory with --all --yes, which cannot be undone.`;
/** The fewest characters of a memory id that `forget` takes. */
const MIN_ID = 8;
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const OPTIONS: Record<string, ParseArgsOptionsConfig> = {
  list: { json: { type: 'boolean' } },
  add: { name: { type: 'string' }, trust: { type: 'string' }, 'check-command': { type: 'string' } },
  set: SET_OPTIONS,
  memory: { json: { type: 'boolean' } },
  forget: { all: { type: 'boolean' }, yes: { type: 'boolean' } },
  remove: { yes: { type: 'boolean' }, purge: { type: 'boolean' } },
};

export function projectCli(args: string[], io: Io, deps: ProjectDeps): number {
  const { out, usage, refused, help } = cliKit('lr-project', USAGE, io);
  const parsed = parse(args, OPTIONS, usage, help);
  if (typeof parsed === 'number') return parsed;
  const { cmd, v, pos } = parsed;
  // forget names the project and a memory (two), or the project and --all (one).
  if (pos.length !== (cmd === 'list' ? 0 : cmd === 'forget' && !v.all ? 2 : 1)) return usage(cmd === 'forget' ? (v.all ? '--all forgets every memory; give no memory id with it' : 'give a memory id, or --all --yes') : undefined);
  if (cmd === 'forget' && !v.all && pos[1].length < MIN_ID) return usage(`give at least ${MIN_ID} characters of a memory id; pnpm lr-project memory <project> lists them`);
  const trust = v.trust as string | undefined;
  if (trust !== undefined && !(Object.hasOwn(TRUST, trust) || (cmd === 'set' && trust === 'inherit'))) return usage(`--trust: trusted, normal, untrusted${cmd === 'set' ? ' or inherit' : ''}`);
  if (cmd === 'set' && SET_FLAGS.every((f) => v[f] === undefined)) return usage('nothing to set');
  const flags = cmd === 'set' ? parseFlags(v) : {};
  if ('error' in flags) return usage(flags.error); // bad syntax is a usage error whatever the project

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
        ...(v['check-command'] !== undefined && { checkCommand: v['check-command'] as string }),
      });
      if (!r.ok) return refused(r.error);
      out(`-- added ${r.value.name} (${r.value.slug}): ${r.value.repoPath}`);
      out(trustLine(resolveSettings(app, r.value.type, r.value.overrides).trust));
      if (r.value.notCommitted) out(`-- .lamproom.yaml is not committed: ${r.value.notCommitted}`);
      return 0;
    }
    const p = projectByRef(deps.dataDir, pos[0]);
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
    if (cmd === 'memory' || cmd === 'forget') {
      // The same functions as the project's memory page and its routes; the page shows the whole text (at most 500 characters), so does this.
      const memories = readMemories(deps.dataDir, p.id);
      const some = count(memories.length, 'memory', 'memories');
      if (cmd === 'memory') {
        const on = resolveSettings(app, p.type, p.overrides).memory;
        if (v.json) io.out(printable(JSON.stringify(memories, null, 2)));
        else {
          out(`${some} of ${p.name}; memory is ${on.value ? 'on' : 'off'} for this project (${FROM[on.from]})`);
          memories.forEach((m) => out(`${m.id.slice(0, 8)}  ${m.at.slice(0, 10)}  ${m.source.run}  ${m.text}`));
        }
        return 0;
      }
      if (v.all) {
        if (memories.length && !v.yes) return refused(`forgetting ${some} of ${p.name} cannot be undone. Add --yes`);
        // With no memory left too: forgetAll also deletes the files memory was kept in before the database. No `also`: the project stays.
        if (v.yes) forgetAll(deps.dataDir, p.id);
        out(memories.length ? `-- forgot ${some} of ${p.name}` : `-- nothing to forget: ${p.name} has no memories`);
        return 0;
      }
      const hits = memories.filter((m) => m.id.startsWith(pos[1]));
      if (hits.length > 1) return refused(`${pos[1]} matches ${hits.length} memories; give more of the id`);
      if (!hits.length || !forgetMemory(deps.dataDir, p.id, hits[0].id)) return refused(`no memory ${pos[1]}; pnpm lr-project memory ${p.slug} lists them`);
      out(`-- forgot ${hits[0].id.slice(0, MIN_ID)}`);
      return 0;
    }
    // set: one updateProject call; it replaces the whole set of overrides, so buildEdit puts the project's others back in.
    const built = buildEdit(p, app, flags, deps.platform ?? platform());
    if ('error' in built) return usage(built.error);
    if ('refused' in built) return refused(built.refused);
    const r = updateProject(deps.dataDir, deps.flowsDir, p.id, built.edit);
    if (!r.ok) return refused(r.error);
    const s = resolveSettings(app, r.value.type, r.value.overrides);
    const file = projectSettings(r.value.repoPath);
    out(trustLine(s.trust));
    out(`-- budget: ${budgetText(s.budget.value)} (${FROM[s.budget.from]})`);
    built.lines.forEach(out);
    out(`-- check command: ${file.ok ? (file.settings.checkCommand ?? 'none') : `unknown, ${file.errors.join('; ')}`}`);
    if (r.value.notCommitted) out(`-- .lamproom.yaml is not committed: ${r.value.notCommitted}`);
    else if (built.edit.limits || built.edit.checkCommand !== undefined) {
      // On a branch other than the base the file is written and left uncommitted, with no reason from git: the page's problems line says it.
      const left = repoProblems(r.value).find((l) => l.startsWith('.lamproom.yaml is not committed'));
      if (left) out(`-- warning: ${left}`);
    }
    return 0;
  } catch (e) {
    return refused((e as Error).message);
  }
}
