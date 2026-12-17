import { readFileSync } from 'node:fs';
import { defaultDataDir, defaultFlowsDir, defaultRunsDir } from './app-settings.ts';
import { projectCli } from './project-cli.ts';

const write = (stream: NodeJS.WriteStream) => (s: string) => void stream.write(`${s}\n`);
const cwd = process.env.INIT_CWD ?? process.cwd(); // pnpm runs the script in the repo root; INIT_CWD is where it was typed
process.exitCode = await projectCli(process.argv.slice(2), { out: write(process.stdout), err: write(process.stderr) }, { cwd, dataDir: defaultDataDir(), flowsDir: defaultFlowsDir(), runsDir: defaultRunsDir(cwd), stdin: () => (process.stdin.isTTY ? '' : readFileSync(0, 'utf8')) }); // at a terminal there is no value to read: the person is told to pipe it
