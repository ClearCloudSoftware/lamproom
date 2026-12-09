/**
 * `lr-import`: imports a markdown backlog file into a project from a terminal, over `startBacklogImport`, the function the
 * app's import dialog calls. Exit 0 done, 1 refused (with why), 2 a bad argument, 130 Ctrl+C.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ParseArgsOptionsConfig } from 'node:util';
import { printable } from './ask/terminal.ts';
import { MAX_BACKLOG_BYTES, startBacklogImport, type ImportDeps } from './backlog-import.ts';
import { cliKit, type Io, parse } from './cli-kit.ts';
import { isFile, toAbs } from './config.ts';
import { readProjects } from './projects.ts';
import { failRunning, getImport, openDb } from './storage.ts';

/** `signals`: where Ctrl+C arrives; `process` when left out (a test passes an emitter). `import`: fakes for the importer run. */
export interface ImportCliDeps {
  cwd: string;
  dataDir: string;
  runsDir: string;
  import?: ImportDeps;
  signals?: Pick<NodeJS.Process, 'on' | 'off'>;
}

const USAGE = `usage: pnpm lr-import markdown <file> --project <project> [--json]
<project>: its slug or id. <file> is read here, so it may be anywhere on this machine (at most ${MAX_BACKLOG_BYTES / 1024} KB).
The importer agent reads the backlog first, the parser if it can't. Ctrl+C marks the import failed and stops waiting; the
importer's run keeps going (see pnpm lr-runs list), up to its own budget. One import of a project's backlog runs at a time.`;
const OPTIONS: Record<string, ParseArgsOptionsConfig> = { markdown: { project: { type: 'string' }, json: { type: 'boolean' } } };

export async function importCli(args: string[], io: Io, deps: ImportCliDeps): Promise<number> {
  const { out, usage, refused, help } = cliKit('lr-import', USAGE, io);
  const parsed = parse(args, OPTIONS, usage, help);
  if (typeof parsed === 'number') return parsed;
  const { v, pos } = parsed;
  if (pos.length !== 1) return usage('give the backlog file');
  if (v.project === undefined) return usage('--project <project> is required');

  const project = readProjects(deps.dataDir).find((p) => p.slug === v.project || p.id === v.project);
  if (!project) return refused(`no project ${v.project}; pnpm lr-project list names them`);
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

  const db = openDb(join(deps.dataDir, 'lamproom.db'));
  const r = await startBacklogImport(db, deps.dataDir, deps.runsDir, project, { content }, deps.import);
  // The file is the whole input, so a refusal here (empty, or too big once decoded) is about it: name it.
  if (!r.ok) return refused(`${path}: ${r.error}`);
  if (r.reused) {
    // Another process owns that import: refuse rather than wait on it.
    const other = getImport(db, r.importId);
    return refused(`an import of ${project.name} was already running (${other?.pid != null ? `process ${other.pid}, ` : ''}import ${r.importId}); yours was not started. Import again when it ends`);
  }
  if (!v.json) out(`-- importing ${path} into ${project.slug} (import ${r.importId}); the importer agent reads it first, the parser if it can't`);

  // Ctrl+C: this import is ours (a reused start returned above), so mark it failed unless it just finished; the importer's run keeps going.
  const signals = deps.signals ?? process;
  let onSignal!: () => void;
  const interrupted = new Promise<number>((done) => {
    onSignal = () => {
      failRunning(db, [r.importId], 'interrupted from the terminal');
      done(130);
    };
    signals.on('SIGINT', onSignal);
  });
  const code = await Promise.race([r.finished.then(() => undefined), interrupted]);
  signals.off('SIGINT', onSignal);
  if (code === 130) return 130;

  const row = getImport(db, r.importId)!;
  if (row.state === 'failed') return refused(row.error ?? 'the import failed');
  // --json prints only the final row, what GET /api/imports/<id> returns (its id is in it); the `--` lines are for people.
  if (v.json) io.out(printable(JSON.stringify(row, null, 2)));
  else {
    out(`-- imported: ${row.created} created, ${row.updated} updated`);
    if (row.note) out(`-- ${row.note}`);
  }
  return 0;
}
