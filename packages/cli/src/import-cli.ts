/**
 * `lr-import`: imports a markdown backlog file (over `startBacklogImport`) or Jira issues (over `startIntake`) into a
 * project from a terminal, as the app's import dialogs do, and saves or removes a Jira API token. Exit 0 done, 1
 * refused (with why), 2 a bad argument, 130 Ctrl+C.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ParseArgsOptionsConfig } from 'node:util';
import { redactJiraTokens, type McpTransport } from '@lamproom/adapters';
import { defaultPrompts, printable, type Prompts } from './ask/terminal.ts';
import { MAX_BACKLOG_BYTES, startBacklogImport, type ImportDeps } from './backlog-import.ts';
import { cliKit, type Io, parse } from './cli-kit.ts';
import { isFile, toAbs } from './config.ts';
import { startIntake } from './intake.ts';
import { clearJiraCredential, jiraSiteUrl, readJira, saveApiToken, type JiraCredential } from './jira.ts';
import { collectJiraTokens, ensureFreshCredential, jiraImportSource, oauthSecretMissing, readJiraSettings } from './jira-import.ts';
import { projectByRef, type Project } from './projects.ts';
import { failRunning, findLiveImport, getImport, openDb } from './storage.ts';

/**
 * `tty`: stdin and stdout are both a terminal; `prompts`: stand-ins for @inquirer/prompts (tests); `env`: where the
 * Jira token is read from, `process.env` when left out. `signals`: where Ctrl+C arrives, `process` when left out (a
 * test passes an emitter). `import`: fakes for the importer run. `jiraTransport`: a fake for Jira (tests never reach it).
 */
export interface ImportCliDeps {
  cwd: string;
  dataDir: string;
  runsDir: string;
  tty: boolean;
  prompts?: Prompts;
  env?: NodeJS.ProcessEnv;
  import?: ImportDeps;
  signals?: Pick<NodeJS.Process, 'on' | 'off'>;
  jiraTransport?: (cred: JiraCredential) => McpTransport;
}

const USAGE = `usage: pnpm lr-import markdown <file> --project <project> [--json]
       pnpm lr-import jira-login --base-url https://<site>.atlassian.net --email <email> [--jql <default query>]
       pnpm lr-import jira --project <project> [--jql <query>] [--json]
       pnpm lr-import jira-logout
<project>: its slug or id. <file> is read here, so it may be anywhere on this machine (at most ${MAX_BACKLOG_BYTES / 1024} KB).
markdown: the importer agent reads the backlog first, the parser if it can't. Ctrl+C marks the import failed and stops
waiting; the importer's run keeps going (see pnpm lr-runs list), up to its own budget.
jira-login: saves a Jira API token. The token is never an argument: set LAMPROOM_JIRA_TOKEN, or type it at the hidden
prompt. It is never printed. jira: --jql, else the default query saved with the login or in the app. Ctrl+C marks the
import failed and stops it. jira-logout: removes the saved Jira credential, API token or OAuth sign-in, as the app's
Disconnect does; the default query stays.
One import of a project's backlog, and one of its Jira issues, runs at a time.`;
const OPTIONS: Record<string, ParseArgsOptionsConfig> = {
  markdown: { project: { type: 'string' }, json: { type: 'boolean' } },
  'jira-login': { 'base-url': { type: 'string' }, email: { type: 'string' }, jql: { type: 'string' } },
  'jira-logout': {},
  jira: { project: { type: 'string' }, jql: { type: 'string' }, json: { type: 'boolean' } },
};

/** The refusal for a start that found another process's import of the same project and source. */
const alreadyRunning = (project: Project, other: { pid: number | null } | undefined, id: string) =>
  `an import of ${project.name} was already running (${other?.pid != null ? `process ${other.pid}, ` : ''}import ${id}); yours was not started. Import again when it ends`;

export async function importCli(args: string[], io: Io, deps: ImportCliDeps): Promise<number> {
  const { out, err, usage, refused, help } = cliKit('lr-import', USAGE, io);
  const parsed = parse(args, OPTIONS, usage, help);
  if (typeof parsed === 'number') return parsed;
  const { cmd, v, pos } = parsed;

  if (cmd === 'jira-logout') {
    if (pos.length) return usage('jira-logout takes no arguments');
    if (readJira(deps.dataDir).credential === undefined) {
      out('-- no Jira credentials saved');
      return 0;
    }
    clearJiraCredential(deps.dataDir);
    out('-- Jira credentials removed');
    return 0;
  }

  if (cmd === 'jira-login') {
    if (pos.length) return usage('jira-login takes no arguments; the token comes from LAMPROOM_JIRA_TOKEN or the prompt'); // not echoed: it may be the token
    if (v['base-url'] === undefined || v.email === undefined) return usage('--base-url and --email are required');
    const baseUrl = String(v['base-url']);
    if (jiraSiteUrl(baseUrl.trim()) === undefined) return refused('--base-url must be https://<site>.atlassian.net'); // before the token is asked for
    // The token is never a flag (shell history, ps). Once read it leaves the environment, so no child process inherits it.
    const env = deps.env ?? process.env;
    let token = env.LAMPROOM_JIRA_TOKEN?.trim();
    delete env.LAMPROOM_JIRA_TOKEN;
    if (!token) {
      if (!deps.tty) {
        err('lr-import: no terminal to ask the Jira token in; set LAMPROOM_JIRA_TOKEN'); // a script or an agent: never wait on stdin
        return 2;
      }
      try {
        token = await (deps.prompts ?? defaultPrompts).password({ message: 'Jira API token', mask: true });
      } catch (e) {
        if ((e as Error).name !== 'ExitPromptError') throw e;
        out('-- not saved'); // Ctrl+C
        return 130;
      }
    }
    // saveApiToken's refusals are fixed texts that never carry a value, so the token cannot reach stderr.
    const saved = saveApiToken(deps.dataDir, { baseUrl, email: v.email, token, ...(v.jql !== undefined ? { defaultJql: v.jql } : {}) });
    if (!saved.ok) return refused(saved.error);
    out(`-- Jira credentials saved for ${saved.value.email} at ${saved.value.baseUrl}`);
    return 0;
  }

  if (v.project === undefined) return usage('--project <project> is required');
  // A wrong call is a bad argument (2) whatever the project is: these come before the lookup.
  if (cmd === 'jira' && pos.length) return usage('jira takes no file; --project and --jql name what to import');
  if (cmd === 'markdown' && pos.length !== 1) return usage('give the backlog file');
  const project = projectByRef(deps.dataDir, v.project as string);
  if (!project) return refused(`no project ${v.project}; pnpm lr-project list names them`);
  const db = openDb(join(deps.dataDir, 'lamproom.db'));
  const signals = deps.signals ?? process;

  /**
   * Ctrl+C from just before the import is claimed: set then, so no Ctrl+C can kill the process between the claim and the
   * wait and leave a `running` row behind. `own` names the import once claimed: Ctrl+C marks it failed, unless it just
   * finished, and the work in flight keeps going. `off` before any return.
   */
  const trapCtrlC = () => {
    let id: string | undefined;
    let hit = false;
    let onSignal!: () => void;
    const fail = () => id !== undefined && failRunning(db, [id], 'interrupted from the terminal');
    const interrupted = new Promise<number>((done) => {
      onSignal = () => {
        hit = true;
        fail();
        done(130);
      };
      signals.on('SIGINT', onSignal);
    });
    return {
      interrupted,
      own: (importId: string) => {
        id = importId;
        if (hit) fail(); // it came while the import was being started
      },
      off: () => signals.off('SIGINT', onSignal),
    };
  };

  /** Waits for our import, or for Ctrl+C, then prints the row. This import is ours (a reused start returned before). Returns the exit code. */
  const settle = async (trap: ReturnType<typeof trapCtrlC>, importId: string, finished: Promise<unknown>): Promise<number> => {
    trap.own(importId);
    const code = await Promise.race([finished.then(() => undefined), trap.interrupted]);
    trap.off();
    if (code === 130) return 130;

    const row = getImport(db, importId)!;
    if (row.state === 'failed') return refused(row.error ?? 'the import failed');
    // --json prints only the final row, what GET /api/imports/<id> returns (its id is in it); the `--` lines are for people.
    if (v.json) io.out(printable(JSON.stringify(row, null, 2)));
    else {
      out(`-- imported: ${row.created} created, ${row.updated} updated`);
      if (row.note) out(`-- ${row.note}`);
    }
    return 0;
  };

  if (cmd === 'jira') {
    // The route's order: project, credential, JQL, a live import, the OAuth refresh, the source, then startIntake's claim.
    const settings = readJiraSettings(deps.dataDir);
    if (settings.credential === undefined) return refused('no Jira credentials saved; pnpm lr-import jira-login …, or connect Jira in the app');
    const jql = (v.jql as string | undefined)?.trim() || settings.defaultJql || '';
    if (jql === '') return refused('no JQL given and no default saved; add --jql <query>');
    // A running import answers before any token refresh: it holds a valid token, and a refresh that fails now must not hide it.
    const live = findLiveImport(db, project.id, 'jira');
    if (live) return refused(alreadyRunning(project, live, live.id));
    let built: ReturnType<typeof jiraImportSource>;
    // A refresh error can quote a secret: redact the saved ones, as the import's own errors are.
    const secrets = [...collectJiraTokens(settings.credential), settings.oauthClientSecret];
    try {
      const fresh = await ensureFreshCredential(deps.dataDir, settings);
      built = jiraImportSource(deps.dataDir, fresh, jql, deps.jiraTransport);
    } catch (e) {
      // The refresh needs the OAuth client secret: the app may have it only in .env.local, which this command does not read.
      const hint = oauthSecretMissing(settings) && /refresh failed/.test((e as Error).message) ? "; the OAuth client secret is not saved: save the client secret on the app's Jira page" : '';
      return refused(`Jira: ${redactJiraTokens((e as Error).message, ...secrets)}${hint}`);
    }
    const trap = trapCtrlC();
    const r = startIntake(db, { projectId: project.id, sourceId: 'jira', source: built.source, input: {}, redactFn: built.redact });
    if (r.reused) {
      trap.off();
      return refused(alreadyRunning(project, getImport(db, r.importId), r.importId)); // started elsewhere since the check
    }
    if (!v.json) out(`-- importing Jira issues into ${project.slug} (import ${r.importId}); JQL: ${jql}`);
    return settle(trap, r.importId, r.finished);
  }

  const path = toAbs(pos[0], deps.cwd);
  if (!existsSync(path)) return refused(`${path}: no such file`);
  if (!isFile(path)) return refused(`${path}: is not a file`);
  // Stat before reading, so a huge file is never loaded; startBacklogImport checks the text again, as for the app.
  if (statSync(path).size > MAX_BACKLOG_BYTES) return refused(`${path} is larger than ${MAX_BACKLOG_BYTES / 1024} KB`);
  let content: string;
  try {
    content = readFileSync(path, 'utf8');
  } catch (e) {
    return refused(`${path}: ${(e as Error).message}`);
  }

  const trap = trapCtrlC();
  const r = await startBacklogImport(db, deps.dataDir, deps.runsDir, project, { content, from: path }, deps.import);
  if (!r.ok || r.reused) trap.off();
  // The file is the whole input, so a refusal here (empty, or too big once decoded) is about it: name it.
  if (!r.ok) return refused(`${path}: ${r.error}`);
  // Another process owns that import: refuse rather than wait on it.
  if (r.reused) return refused(alreadyRunning(project, getImport(db, r.importId), r.importId));
  if (!v.json) out(`-- importing ${path} into ${project.slug} (import ${r.importId}); the importer agent reads it first, the parser if it can't`);
  return settle(trap, r.importId, r.finished);
}
