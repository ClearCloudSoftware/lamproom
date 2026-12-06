/**
 * The three git calls the skills library makes: clone a plugin's default branch, ask a remote for its HEAD, and say
 * why a URL is refused. git never prompts and always ends: no terminal prompt, a timeout on every call, and only
 * https, ssh and file transports (so `ext::` and plain http never run).
 */
import { execFile } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

const SAFE = ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always', '-c', 'protocol.file.allow=always', '-c', 'submodule.recurse=false'];

/** Why Lamproom won't clone `url`, or undefined. It never runs git. */
export function gitUrlProblem(url: string): string | undefined {
  if (/^(https|ssh):\/\/\S+$/.test(url) || /^git@[^\s:]+:\S+$/.test(url) || /^file:\/\/\/\S*$/.test(url)) return undefined;
  return 'not a git URL Lamproom can clone: use https://…, ssh://…, git@host:path or file:///…';
}

/** git with `args`, ending after `seconds`; on failure an Error whose message is git's reason. */
async function git(args: string[], seconds: number, cwd?: string): Promise<string> {
  try {
    const { stdout } = await run('git', [...SAFE, ...args], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeout: seconds * 1000 });
    return stdout;
  } catch (e) {
    const err = e as { killed?: boolean; stderr?: string; message: string };
    if (err.killed) throw new Error(`git took longer than ${seconds} s; check the URL and the network`);
    const lines = (err.stderr ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
    const fatal = lines.find((l) => l.startsWith('fatal:'));
    throw new Error(fatal ? fatal.slice('fatal:'.length).trim() : (lines.at(-1) ?? err.message));
  }
}

/** Clones the remote's default branch one commit deep into `dir`, drops `dir/.git`, and returns the commit. A failure leaves no `dir`. */
export async function cloneAt(url: string, dir: string): Promise<string> {
  mkdirSync(dirname(dir), { recursive: true });
  try {
    await git(['clone', '--quiet', '--depth', '1', '--no-tags', '--', url, dir], 120);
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
