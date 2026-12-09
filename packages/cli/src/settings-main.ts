import { defaultDataDir } from './app-settings.ts';
import { settingsCli } from './settings-cli.ts';

const write = (stream: NodeJS.WriteStream) => (s: string) => void stream.write(`${s}\n`);
process.exitCode = settingsCli(process.argv.slice(2), { out: write(process.stdout), err: write(process.stderr) }, { dataDir: defaultDataDir() });
