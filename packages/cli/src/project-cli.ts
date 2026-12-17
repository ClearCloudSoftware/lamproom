/**
 * `lr-project`: registers a repo as a project, lists the projects, and sets or removes one, or lists and forgets its memories, from a terminal, over the
 * functions the app's project routes call (projects.ts). Exit 0 done, 1 refused (with why), 2 a bad argument.
 */
import { platform } from 'node:os';
import { basename, join } from 'node:path';
import type { ParseArgsOptionsConfig } from 'node:util';
import { readAppSettings } from './app-settings.ts';
import { printable } from './ask/terminal.ts';
import { cliKit, type Io, parse } from './cli-kit.ts';
import { toAbs } from './config.ts';
import { listRuns } from './flow-logs.ts';
import { forgetAll, forgetMemory, readMemories } from './memory.ts';
import { projectSettings } from './project.ts';
import { dropProjectPreviews, stopProjectPreviews, type stopPreview } from './preview.ts';
import { projectSecrets, setProjectSecret } from './secrets.ts';
import { createProject, ownerOf, projectByRef, readProjects, removeProject, repoProblems, repoRoot, updateProject } from './projects.ts';
import { readReadyStart, readyStartLine } from './ready-starts.ts';
import { openDb } from './storage.ts';
import { buildEdit, FROM, parseFlags, SET_FLAGS, SET_OPTIONS, trustLine } from './project-set.ts';
import { budgetText, resolveSettings, TRUST, type Trust } from './settings.ts';

/** `platform`: the machine's, for the warnings `set --trust` gives; `os.platform()` when left out. `stdin`: reads all of standard input, for `secret set`; left out, it reads nothing. */
export interface ProjectDeps { cwd: string; dataDir: string; flowsDir: string; runsDir: string; platform?: string; stdin?: () => string; stopPreview?: typeof stopPreview }

const USAGE = `usage: pnpm lr-project list [--json]
       pnpm lr-project add <repo folder> [--name <name>] [--trust trusted|normal|untrusted] [--check-command <command>]
       pnpm lr-project set <project> [--name <name>] [--flow <flow>] [--type-flow task|bug=<flow>]... [--auto-start on|off] [--runs-at-once <1-10>]
            [--base-branch <branch>]
            [--trust trusted|normal|untrusted|inherit] [--check-command <command>]
            [--budget-usd <dollars>|inherit] [--budget-alert-at <1-100>] [--budget-on-limit pause|ask]
            [--memory on|off|inherit] [--draft on|off|inherit]
            [--escalation-channel <#channel>] [--escalation-nudge-min <1-120>] [--escalation inherit]
            [--knowledge-serena on|off] [--knowledge-graphify on|off] [--knowledge-rebuild push|daily|manual] [--knowledge inherit]
            [--memory-mb <n>|none] [--cpus <n>|none]
            [--allow-host <host>]... [--drop-host <host>]...
            [--allow-edits] [--revoke-edits] [--allow-shell <prefix>]... [--revoke-shell <prefix>]... [--clear-approvals]
       pnpm lr-project memory <project> [--json]
       pnpm lr-project forget <project> <memory id> | --all --yes
       pnpm lr-project secret list <project> [--json]
       pnpm lr-project secret set <project> <NAME>     (the value comes on standard input)
       pnpm lr-project secret unset <project> <NAME>
       pnpm lr-project remove <project> --yes [--purge]
<project>: its slug or id. An empty --check-command, --flow or --base-branch removes it; with no default flow, each run
names one. --type-flow gives tasks or bugs their own flow; bug= with no flow sends bugs back to the default flow.
--auto-start on starts a card moved to ready-for-agent by itself, while fewer than --runs-at-once of the project's
cards are in progress; off leaves each for Start. inherit drops the project's own value; a setting of
several fields (budget, escalation, knowledge) keeps the fields you don't give at the values they have now.
--memory-mb and --cpus are the repo's sandbox limits, saved in its .lamproom.yaml; none removes one. --allow-host and
--drop-host edit the hosts a sandbox may reach. --allow-edits and --allow-shell save a rule that lets an agent edit files
or run commands starting with <prefix> without asking; --revoke-edits, --revoke-shell and --clear-approvals take them
away. --clear-approvals cannot go with another approvals flag. remove --purge deletes the project's runs, knowledge
assets and box home too.
memory lists what runs saved about a project, newest first. forget takes one memory by its id or the first 8 or more
characters of it, or every memory with --all --yes, which cannot be undone.
secret keeps the variables a workspace preview's app starts with, such as DATABASE_URL, for every trust level and never for
an agent. set reads the value from standard input, never from an argument:
  echo -n 'postgres://...' | pnpm lr-project secret set <project> DATABASE_URL
list prints names only. Removing a project forgets its secrets.`;
/** The repo's check command as `.lamproom.yaml` holds it; `bad` heads the reason when the file does not pass. */
function checkLine(repo: string, bad: string) {
  const file = projectSettings(repo);
  return `-- check command: ${file.ok ? (file.settings.checkCommand ?? 'none') : `${bad}, .lamproom.yaml does not pass: ${file.errors.join('; ')}`}`;
}
/** The fewest characters of a memory id that `forget` takes, unless the whole id is given. */
const MIN_ID = 8;
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const OPTIONS: Record<string, ParseArgsOptionsConfig> = {
  list: { json: { type: 'boolean' } },
  add: { name: { type: 'string' }, trust: { type: 'string' }, 'check-command': { type: 'string' } },
  set: SET_OPTIONS,
  memory: { json: { type: 'boolean' } },
  forget: { all: { type: 'boolean' }, yes: { type: 'boolean' } },
  remove: { yes: { type: 'boolean' }, purge: { type: 'boolean' } },
  secret: { json: { type: 'boolean' } },
};

/** The exit code; `remove` answers with a promise (it stops the project's previews first), every other command at once. */
export function projectCli(args: string[], io: Io, deps: ProjectDeps): number | Promise<number> {
  const kit = cliKit('lr-project', USAGE, io);
  const { out, usage, refused } = kit;
  const parsed = parse(args, OPTIONS, kit);
  if (typeof parsed === 'number') return parsed;
  const { cmd, v, pos } = parsed;
  if (cmd === 'forget') {
    // forget names the project and a memory (two), or the project and --all (one).
    if (v.all && pos.length !== 1) return usage('--all forgets every memory; give no memory id with it');
    if (!v.all && pos.length !== 2) return usage('give a memory id, or --all --yes');
  } else if (cmd === 'secret') {
    // secret names an action and the project, and for set and unset a variable name.
    if (!['list', 'set', 'unset'].includes(pos[0])) return usage('secret: list, set or unset');
    if (pos.length !== (pos[0] === 'list' ? 2 : 3)) return usage();
  } else if (pos.length !== (cmd === 'list' ? 0 : 1)) return usage();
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
      const top = repoRoot(toAbs(pos[0], deps.cwd));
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
      if (v['check-command'] !== undefined) out(checkLine(r.value.repoPath, 'not saved'));
      if (r.value.notCommitted) out(`-- .lamproom.yaml is not committed: ${r.value.notCommitted}`);
      return 0;
    }
    const ref = cmd === 'secret' ? pos[1] : pos[0];
    const p = projectByRef(deps.dataDir, ref);
    if (!p) return refused(`no project ${ref}; pnpm lr-project list names them`);
    if (cmd === 'secret') {
      const [action, , name] = pos;
      if (action === 'list') {
        const names = Object.keys(projectSecrets(deps.dataDir, p.id)).sort(); // names only, never a value
        if (v.json) io.out(JSON.stringify({ names }, null, 2));
        else names.forEach(out);
        return 0;
      }
      const value = action === 'set' ? (deps.stdin?.() ?? '').replace(/\r?\n$/, '') : null; // one trailing newline, as echo adds
      if (value === '') return refused('the value is empty; give it on standard input: echo -n <value> | pnpm lr-project secret set <project> <NAME>');
      const r = setProjectSecret(deps.dataDir, p.id, name, value);
      if (!r.ok) return refused(r.error);
      out(`-- ${value === null ? 'removed' : 'saved'} ${name} ${value === null ? 'from' : 'for'} ${p.name}`);
      return 0;
    }
    if (cmd === 'remove') {
      const runs = listRuns(deps.runsDir);
      const projects = readProjects(deps.dataDir);
      const mine = runs.filter((r) => ownerOf(projects, r.folder)?.id === p.id);
      const theirs = `its ${mine.length} run${mine.length === 1 ? '' : 's'}`;
      const spent = mine.reduce((n, r) => n + r.spentUsd, 0).toFixed(2);
      if (!v.yes && !v.purge) return refused(`removing ${p.name} forgets its memory, imported tasks and import history; its repo, runs and .lamproom.yaml stay. Add --yes to remove it, with --purge to delete its runs too`);
      if (!v.yes) return refused(`removing ${p.name} with --purge forgets its memory, imported tasks and import history, and deletes ${theirs} and its knowledge assets for good: the cost page loses its $${spent} of spend. Its repo and .lamproom.yaml stay. Add --yes to remove it`);
      // Its previews stop first: once it is forgotten nothing could find them. The only async step here, so the rest of the command stays sync.
      return stopProjectPreviews(deps.dataDir, p.id, deps.stopPreview).then((live) => {
        if (live) return refused(live.error);
        const r = removeProject(deps.dataDir, p.id, runs, v.purge ? { runsDir: deps.runsDir } : undefined);
        if (!r.ok) return refused(r.error);
        dropProjectPreviews(deps.dataDir, p.id);
        out(v.purge ? `-- removed ${p.name} and deleted ${theirs}; its repo and .lamproom.yaml stay` : `-- removed ${p.name}; its repo, runs and .lamproom.yaml stay`);
        return 0;
      });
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
      // An exact id wins, so a full id that starts a longer one names one memory, and an old id shorter than MIN_ID can go; ids are matched in any case.
      const want = pos[1].toLowerCase();
      const exact = memories.filter((m) => m.id.toLowerCase() === want);
      if (!exact.length && want.length < MIN_ID) return usage(`give at least ${MIN_ID} characters of a memory id; pnpm lr-project memory <project> lists them`);
      const hits = exact.length ? exact : memories.filter((m) => m.id.toLowerCase().startsWith(want));
      if (hits.length > 1) return refused(`${pos[1]} matches ${hits.length} memories; give more of the id`);
      if (!hits.length || !forgetMemory(deps.dataDir, p.id, hits[0].id)) return refused(`no memory ${pos[1]}; pnpm lr-project memory ${p.slug} lists them`);
      out(`-- forgot ${hits[0].id.slice(0, MIN_ID)}`);
      return 0;
    }
    // set: one updateProject call; it replaces the whole set of overrides, so buildEdit puts the project's others back in.
    const built = buildEdit(p, app, flags, deps.platform ?? platform());
    if ('refused' in built) return refused(built.refused);
    const r = updateProject(deps.dataDir, deps.flowsDir, p.id, built.edit);
    if (!r.ok) return refused(r.error);
    const s = resolveSettings(app, r.value.type, r.value.overrides);
    if (built.edit.name !== undefined) out(`-- name: ${r.value.name}`);
    if (built.edit.defaultFlow !== undefined) out(`-- default flow: ${r.value.defaultFlow ?? 'none: each run names one'}`);
    for (const [type, flow] of Object.entries(built.edit.typeFlows ?? {})) out(`-- ${type} flow: ${flow ?? 'the default flow'}`);
    if (built.edit.readyStart) out(`-- ready-for-agent: ${readyStartLine(readReadyStart(openDb(join(deps.dataDir, 'lamproom.db')), p.id))}`);
    if (built.edit.baseBranch !== undefined) out(`-- base branch: ${r.value.baseBranch ?? 'none'}`);
    out(trustLine(s.trust));
    out(`-- budget: ${budgetText(s.budget.value)} (${FROM[s.budget.from]})`);
    built.lines.forEach(out);
    out(checkLine(r.value.repoPath, 'unknown'));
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
