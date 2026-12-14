import { defaultDataDir, defaultRunsDir } from './app-settings.ts';
import { join } from 'node:path';
import { importCli } from './import-cli.ts';
import { clientSecretFromEnvLocal } from './jira-import.ts';

const write = (stream: NodeJS.WriteStream) => (s: string) => void stream.write(`${s}\n`);
const cwd = process.env.INIT_CWD ?? process.cwd(); // pnpm runs the script in the repo root; INIT_CWD is where it was typed
const tty = !!process.stdin.isTTY && !!process.stdout.isTTY;
clientSecretFromEnvLocal(join(import.meta.dirname, '../../../.env.local')); // the repo root's, which the app reads
const code = await importCli(process.argv.slice(2), { out: write(process.stdout), err: write(process.stderr) }, { cwd, dataDir: defaultDataDir(), runsDir: defaultRunsDir(cwd), tty });
// Leave now whatever is still pending: after Ctrl+C or a refusal because another import runs, a wait on it is still polling (the importer's run goes on without us).
for (const stream of [process.stdout, process.stderr]) await new Promise((done) => stream.write('', done));
// ponytail: exits the hard way because startBacklogImport starts importEnded eagerly on a reused start and the importer's loop has no cancel; give ImportDeps an AbortSignal to end them in order.
process.exit(code);
