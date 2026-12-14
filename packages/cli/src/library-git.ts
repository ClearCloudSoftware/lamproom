/**
 * The three git calls the skills library makes: clone a plugin's default branch, ask a remote for its HEAD, and say
 * why a URL is refused. git never prompts and always ends: no terminal prompt, a timeout on every call, and only
 * https, ssh and file transports (so `ext::` and plain http never run).
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { absolutePath, hostCommand } from '@lamproom/adapters';

const run = promisify(execFile);

const SAFE = ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always', '-c', 'protocol.file.allow=always', '-c', 'submodule.recurse=false'];

/** Why Lamproom won't clone `url`, or undefined. It never runs git. */
export function gitUrlProblem(url: string): string | undefined {
  if (/^(https|ssh):\/\/\S+$/.test(url) || /^git@[^\s:]+:\S+$/.test(url) || /^file:\/\/\/\S*$/.test(url)) return undefined;
  return 'not a git URL Lamproom can clone: use https://…, ssh://…, git@host:path or file:///…';
}

// ssh asks on /dev/tty for a passphrase or an unknown host, which GIT_TERMINAL_PROMPT=0 does not stop: BatchMode makes it fail, a blank askpass keeps a GUI prompt from opening, GCM_INTERACTIVE=never stops Git Credential Manager's own window, and skipping the LFS smudge keeps git-lfs, which git still starts, from fetching what an untrusted repo's pointers name.
// PATH's absolute entries only: `rev-parse` runs in the fresh clone, and git starts a filter (git-lfs) from its work tree, so a
// relative entry would find a `git` or a filter program the plugin repo ships, before anyone trusts it.
const env = (root?: string) => absolutePath({
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_SSH_COMMAND: `${process.env.GIT_SSH_COMMAND || 'ssh'} -o BatchMode=yes`,
  GIT_ASKPASS: '',
  SSH_ASKPASS: '',
  GCM_INTERACTIVE: 'never',
  GIT_LFS_SKIP_SMUDGE: '1',
}, root ? [root] : []);

/** git with `args`, ending after `seconds`; on failure an Error whose message is git's reason. `root`: the clone's folder, kept off PATH. */
async function git(args: string[], seconds: number, cwd?: string, root = cwd): Promise<string> {
  try {
    // git by its path: on Windows a bare name is looked up in the cwd, the fresh clone, first. None on PATH throws its own reason.
    const vars = env(root);
    const { command, args: argv, ...verbatim } = hostCommand('git', [...SAFE, ...args], process.platform, vars);
    const { stdout } = await run(command, argv, { ...verbatim, cwd, env: vars, timeout: seconds * 1000 });
    return stdout;
  } catch (e) {
    const err = e as { killed?: boolean; stderr?: string; message: string };
    if (err.killed) throw new Error(`git took longer than ${seconds} s; check the URL and the network`);
    const lines = (err.stderr ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
    const at = lines.findIndex((l) => l.startsWith('fatal:'));
    const fatal = at < 0 ? undefined : lines[at].slice('fatal:'.length).trim();
    // ssh's own line (Permission denied, Host key verification failed, Connection refused…) comes before git's generic one
    if (fatal === 'Could not read from remote repository.' && at > 0) throw new Error(lines[at - 1]);
    throw new Error(fatal ?? lines.at(-1) ?? err.message);
  }
}

/** Clones the remote's default branch one commit deep into `dir`, drops `dir/.git`, and returns the commit. A failure leaves no `dir`; one that already exists is refused untouched. */
export async function cloneAt(url: string, dir: string): Promise<string> {
  if (existsSync(dir)) throw new Error(`${dir} already exists`);
  mkdirSync(dirname(dir), { recursive: true });
  try {
    await git(['clone', '--quiet', '--depth', '1', '--no-tags', '--', url, dir], 120, undefined, dir);
    const commit = (await git(['rev-parse', 'HEAD'], 10, dir)).trim();
    rmSync(join(dir, '.git'), { recursive: true, force: true });
    return commit;
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

/** The commit the remote's HEAD points at, asked with `ls-remote` so nothing is downloaded. */
export async function remoteHead(url: string): Promise<string> {
  const first = (await git(['ls-remote', '--', url, 'HEAD'], 30)).split(/\s+/)[0] ?? '';
  if (!/^[0-9a-f]{40,64}$/.test(first)) throw new Error('the remote has no HEAD');
  return first;
}
