import { defaultDataDir, defaultFlowsDir, defaultRunsDir } from './app-settings.ts';
import { libraryCli } from './library-cli.ts';

const write = (stream: NodeJS.WriteStream) => (s: string) => void stream.write(`${s}\n`);
const cwd = process.env.INIT_CWD ?? process.cwd(); // pnpm runs the script in the repo root; INIT_CWD is where it was typed
const tty = !!process.stdin.isTTY && !!process.stdout.isTTY;
process.exitCode = await libraryCli(process.argv.slice(2), { out: write(process.stdout), err: write(process.stderr) }, { cwd, dataDir: defaultDataDir(), flowsDir: defaultFlowsDir(), runsDir: defaultRunsDir(cwd), tty });
