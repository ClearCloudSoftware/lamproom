import { defaultDataDir, defaultRunsDir } from './app-settings.ts';
import { inboxCli } from './runs-cli.ts';

const write = (stream: NodeJS.WriteStream) => (s: string) => void stream.write(`${s}\n`);
const cwd = process.env.INIT_CWD ?? process.cwd(); // pnpm runs the script in the repo root; INIT_CWD is where it was typed
process.exitCode = inboxCli(process.argv.slice(2), { out: write(process.stdout), err: write(process.stderr) }, { dataDir: defaultDataDir(), runsDir: defaultRunsDir(cwd) });
