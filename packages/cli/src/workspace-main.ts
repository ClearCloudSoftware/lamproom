import { join } from 'node:path';
import { defaultDataDir, defaultRunsDir } from './app-settings.ts';
import { clientSecretFromEnvLocal } from './jira-import.ts';
import { workspaceCli } from './workspace-cli.ts';

const write = (stream: NodeJS.WriteStream) => (s: string) => void stream.write(`${s}\n`);
const cwd = process.env.INIT_CWD ?? process.cwd(); // pnpm runs the script in the repo root; INIT_CWD is where it was typed
clientSecretFromEnvLocal(join(import.meta.dirname, '../../../.env.local')); // a land's Jira comment may refresh the sign-in
process.exitCode = await workspaceCli(process.argv.slice(2), { out: write(process.stdout), err: write(process.stderr) }, { cwd, dataDir: defaultDataDir(), runsDir: defaultRunsDir(cwd) });
