/**
 * `lr-library`: lists, installs, checks and removes the skills library's plugins from a terminal, over the functions
 * the library page's routes call (library.ts), so a terminal installs nothing the page would refuse. `add` shows what
 * a plugin holds, and its hooks, and asks before it installs. Exit 0 done, 1 refused (with why), 2 a bad argument or
 * no way to ask, 130 Ctrl+C at the question.
 */
import type { ParseArgsOptionsConfig } from 'node:util';
import { defaultPrompts, printable, type Prompts } from './ask/terminal.ts';
import { cliKit, type Io, parse } from './cli-kit.ts';
import { q } from './knowledge.ts';
import { checkUpdates, discardPreview, installPreview, listPlugins, type PluginView, previewPlugin, removePlugin, storeDir } from './library.ts';

/** `tty`: stdin and stdout are both a terminal; `prompts`: stand-ins for @inquirer/prompts (tests). */
export interface LibraryDeps { cwd: string; dataDir: string; flowsDir: string; runsDir: string; tty: boolean; prompts?: Prompts }

const USAGE = `usage: pnpm lr-library list [--json]
       pnpm lr-library add <git url> [--yes] [--allow-hooks]
       pnpm lr-library check [--json]
       pnpm lr-library remove <name> --yes
<git url>: https://…, ssh://…, git@host:path or file:///…. add shows what the plugin holds and asks before installing; give the URL of an installed plugin to update it.`;
const OPTIONS: Record<string, ParseArgsOptionsConfig> = {
  list: { json: { type: 'boolean' } },
  add: { yes: { type: 'boolean' }, 'allow-hooks': { type: 'boolean' } },
  check: { json: { type: 'boolean' } },
  remove: { yes: { type: 'boolean' } },
};
// The app's route (app/api/library/preview) takes a URL of 1 to 2048 characters.
const MAX_URL = 2048;

const short = (commit: string) => commit.slice(0, 7);

/** One plugin as `list` and `check` show it, with a line under it for a problem and one for how to update. */
function rows(p: PluginView): string[] {
  const parts = [p.name, short(p.commit), `${p.skills.length} skill${p.skills.length === 1 ? '' : 's'}`, p.url];
  if (p.hooks) parts.push('hooks');
  if (p.mcp) parts.push('mcp');
  if (p.latest && p.latest !== p.commit) parts.push(`update available → ${short(p.latest)}`);
  if (p.usedBy.length) parts.push(`used by ${p.usedBy.map((u) => `${u.flow} · ${u.step}`).join(', ')}`);
  return [
    parts.join('  '),
    ...(p.problem ? [`  problem: ${p.problem}`] : []),
    ...(p.latest && p.latest !== p.commit ? [`  → pnpm lr-library add ${q(p.url)}`] : []),
  ];
}

export async function libraryCli(args: string[], io: Io, deps: LibraryDeps): Promise<number> {
  const kit = cliKit('lr-library', USAGE, io);
  const { out, err, usage, refused } = kit;
  const parsed = parse(args, OPTIONS, kit);
  if (typeof parsed === 'number') return parsed;
  const { cmd, v, pos } = parsed;
  const [least, most] = cmd === 'add' || cmd === 'remove' ? [1, 1] : [0, 0];
  if (pos.length < least || pos.length > most) return usage();
  const { dataDir, flowsDir } = deps;

  try {
    if (cmd === 'list') {
      const plugins = listPlugins(dataDir, flowsDir);
      if (v.json) io.out(printable(JSON.stringify(plugins, null, 2)));
      else if (!plugins.length) out(`no plugins in ${storeDir(dataDir)}; add one with: pnpm lr-library add <git url>`);
      else plugins.flatMap(rows).forEach((l) => out(l));
      return 0;
    }

    if (cmd === 'check') {
      // Each remote is asked with `git ls-remote`, which gives up after 30 seconds, so an unreachable one cannot hang this.
      const { plugins, errors } = await checkUpdates(dataDir, flowsDir);
      if (v.json) io.out(printable(JSON.stringify({ plugins, errors }, null, 2)));
      else if (!plugins.length) out('no plugins to check');
      else plugins.flatMap(rows).forEach((l) => out(l));
      for (const [name, why] of Object.entries(errors)) err(`-- ${name}: ${why}`);
      return Object.keys(errors).length ? 1 : 0; // so a script notices a remote it could not reach
    }

    if (cmd === 'remove') {
      const name = pos[0];
      if (!v.yes) return refused(`removing ${name} deletes its files from ${storeDir(dataDir)}; flows that use it fail until it is installed again. Add --yes to remove it`);
      const r = removePlugin(dataDir, flowsDir, deps.runsDir, name); // the app's runs folder, so a run that mounts it blocks the remove
      if (!r.ok) return refused(r.error);
      out(`-- removed ${name}`);
      return 0;
    }

    // add
    const url = pos[0].trim();
    if (!url || url.length > MAX_URL) return usage(`<git url>: 1 to ${MAX_URL} characters`);
    if (!v.yes && !deps.tty) {
      err('lr-library: no terminal to confirm in; add --yes'); // a script or an agent: never wait on stdin
      return 2;
    }
    out(`-- fetching ${url}`);
    const fetched = await previewPlugin(dataDir, url);
    if (!fetched.ok) return refused(fetched.error);
    const p = fetched.value;
    try {
      out(p.installed ? `-- update ${p.name}: ${short(p.installed.commit)} → ${short(p.commit)} from ${p.url}` : `-- ${p.name} @ ${short(p.commit)} from ${p.url}`);
      if (p.installed) out(`-- ${short(p.installed.commit)} has: ${p.installed.skills.join(', ') || 'none'}`);
      for (const s of p.skills) out(`  ${s.slug}  ${s.description}  tools: ${s.tools.join(', ') || 'none'}`);
      if (p.hooks) out('-- ships hooks or LSP servers: commands Claude Code runs by itself in every step that mounts this plugin');
      if (p.mcp) out('-- ships .mcp.json: MCP servers; they do not start in runs');
      if (v.yes) {
        if (p.hooks && !v['allow-hooks']) {
          err('lr-library: this plugin ships hooks: add --allow-hooks as well as --yes to install it');
          return 2;
        }
      } else {
        const message = `${p.installed ? `Update to ${short(p.commit)}` : `Install ${p.name}`}?${p.hooks ? ' It ships hooks.' : ''}`;
        let yes: boolean;
        try {
          yes = await (deps.prompts ?? defaultPrompts).confirm({ message: printable(message), default: false });
        } catch (e) {
          if ((e as Error).name !== 'ExitPromptError') throw e;
          out('-- not installed'); // Ctrl+C
          return 130;
        }
        if (!yes) {
          out('-- not installed');
          return 0;
        }
      }
      const done = installPreview(dataDir, flowsDir, p.id, deps.runsDir); // the app's runs folder, so an old commit a run still names stays
      if (!done.ok) return refused(done.error);
      out(p.installed ? `-- updated ${p.name} (${short(p.commit)})` : `-- installed ${p.name} (${short(p.commit)})`);
      return 0;
    } finally {
      // A no, Ctrl+C or a refusal leaves no fetched files; after an install there are none. A delete that fails (a virus
      // scanner holding a fresh clone on Windows) is said, and the hour's sweep takes them: the exit code stands.
      try {
        discardPreview(dataDir, p.id);
      } catch (e) {
        err(`-- warning: the fetched files stay until a fetch an hour from now clears them: ${(e as Error).message}`);
      }
    }
  } catch (e) {
    return refused((e as Error).message); // the store could not be read, or git is missing
  }
}
