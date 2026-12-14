/**
 * The app check: starts a project's app, waits until it answers, fetches its pages and prints a report.
 * `node app-check.ts '{"command":"pnpm dev --port $PORT","paths":["/"]}'` (the `app:` of `.lamproom.yaml`).
 * A flow step passes the same JSON as base64url (one word of `A-Za-z0-9_-`: nothing a shell or Windows quoting can change).
 * Exit 0 when every page answers below 400; 1 when the app never answers, stops first, or a page fails; 2 for a bad argument.
 *
 * It runs inside a sandbox box from a read-only mount of Lamproom's code, with no install and nothing built, so it
 * imports Node's built-ins and two adapters files by path (they import only built-ins at run time; their one package
 * import is `import type`, which Node erases), never a package.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { posixShell } from '../../adapters/src/exec/host.ts';
import { killTree, terminate } from '../../adapters/src/exec/terminate.ts';

/** The report's size limit: `OUTPUT_TAIL` in flow-exec.ts, which a step's output is cut to (that file pulls in packages, so it is not imported). */
const OUTPUT_TAIL = 20_000;
const OUTPUT_LINES = 80;
const MAX_REDIRECTS = 5;
const TITLE_CHARS = 200;
const BODY_CHARS = 200_000;
const GRACE_MS = 5000;
/** The grace when a signal stops the check: under flow-exec's 2 s between its SIGTERM and SIGKILL of the step, so the app is gone before that. */
const SIGNAL_GRACE_MS = 1000;
/** The waits; `LAMPROOM_APP_CHECK_TEST_TIMES` (JSON, set only by tests) shortens them. */
const TIMES = { waitMs: 120_000, pathMs: 60_000, pollMs: 1000, ...testTimes(process.env.LAMPROOM_APP_CHECK_TEST_TIMES) };

/** The test waits, or none when the value is unset or anything but a JSON object of numbers from 0 up: a stray value must not break every app step. */
function testTimes(raw = ''): Record<string, number> {
  try {
    const times: unknown = JSON.parse(raw);
    return typeof times === 'object' && times !== null && !Array.isArray(times) && Object.values(times).every((n) => Number.isFinite(n) && n >= 0) ? (times as Record<string, number>) : {};
  } catch {
    return {}; // unset, or not JSON
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Text an agent or a server wrote, made safe to print: no escape sequences, no control or direction-changing characters. */
const clean = (text: string) =>
  text
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, '?');
/** A table cell: one line, `|` escaped, at most `max` characters before the escapes. */
const cell = (text: string, max = TITLE_CHARS) => clean(text.replace(/\s+/g, ' ').trim()).slice(0, max).replace(/\|/g, '\\|');

interface Page { path: string; status: number | 'error'; ms: number; note: string; failed?: string }

/** One page: redirects are followed inside the app's origin only (at most 5); one that leaves it is reported, never fetched. */
async function fetchPage(origin: string, path: string): Promise<Page> {
  const started = Date.now();
  const page = (status: Page['status'], note: string, failed?: string): Page => ({ path, status, ms: Date.now() - started, note, failed });
  let url: URL;
  try {
    url = new URL(path, origin);
  } catch {
    return page('error', 'not a path', 'not a path');
  }
  if (url.origin !== origin) return page('error', 'outside the app, not fetched', 'outside the app, not fetched');
  const signal = AbortSignal.timeout(TIMES.pathMs);
  try {
    for (let hops = 0; ; hops++) {
      const res = await fetch(url, { redirect: 'manual', signal });
      const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (location !== null) {
        await res.body?.cancel();
        const next = new URL(location, url);
        if (next.origin !== origin) return page(res.status, `redirects to ${next.host || next.protocol}, not followed`);
        if (hops >= MAX_REDIRECTS) return page('error', `more than ${MAX_REDIRECTS} redirects`, `more than ${MAX_REDIRECTS} redirects`);
        url = next;
        continue;
      }
      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let html = '';
      while (reader && html.length < BODY_CHARS) {
        const { done, value } = await reader.read();
        if (done) break;
        html += decoder.decode(value, { stream: true });
      }
      await reader?.cancel();
      const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '';
      return page(res.status, title, res.status >= 400 ? `answered ${res.status}` : undefined);
    }
  } catch (e) {
    const why = signal.aborted ? `timed out after ${TIMES.pathMs / 1000}s` : String((e as { cause?: { code?: string } }).cause?.code ?? (e as Error).message);
    return page('error', why, why);
  }
}

/** A free port: asks the system for one and lets it go. */
// ponytail: another process can take the port between close and the app's bind; the app then fails to start and the report says so
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

function usage(message: string): never {
  console.error(`app-check: ${message}. Usage: app-check.ts '{"command": "pnpm dev --port $PORT", "paths": ["/"]}'`);
  process.exit(2);
}

/** The argument: the app's JSON as it is (starts with `{`, after any whitespace, for a run by hand), or base64url of it, which a flow step passes so no shell quoting can change it. */
function parseApp(arg: string | undefined): { command: string; paths: string[] } {
  let app: { command?: unknown; paths?: unknown };
  try {
    const text = arg?.trimStart().startsWith('{') ? arg : /^[A-Za-z0-9_-]+$/.test(arg ?? '') ? Buffer.from(arg!, 'base64url').toString('utf8') : '';
    app = JSON.parse(text);
  } catch {
    return usage('the argument is not JSON, or base64url of JSON');
  }
  const { command, paths = ['/'] } = app ?? {};
  if (typeof command !== 'string' || !command.trim()) return usage('"command" is missing');
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(command)) return usage('"command" holds a control character other than a tab or a newline'); // as .lamproom.yaml's schema (project.ts)
  if (!Array.isArray(paths) || paths.length > 20 || paths.some((p) => typeof p !== 'string')) return usage('"paths" is not a list of at most 20 paths');
  return { command, paths };
}

async function main() {
  const app = parseApp(process.argv[2]);
  const win = process.platform === 'win32';
  const shell = posixShell(); // on Windows Git's sh.exe by absolute path: a bare name would be looked up in the cwd first
  if (!shell) {
    console.log('App check: FAILED\n\nfailed: could not start the app: sh was not found (on Windows it comes with Git for Windows)');
    process.exit(1);
  }
  const port = await freePort();
  const origin = `http://localhost:${port}`;

  // The app leads its own process group (Windows has none: `terminate` takes the tree there), so ending it ends what it started.
  // Off Windows a watchdog in that group ends it too, within a second, when this process is gone without having stopped
  // it (SIGKILL, a crash, the host's crash recovery): the group is a session of its own, out of reach of whoever stopped us.
  // The command goes through the environment, so no quoting reaches it. Its stdio is /dev/null: it holds no pipe of the step.
  // It ignores SIGTERM: the check's own stop sends one to the group, and a check killed during that stop still needs it.
  const watchdog = `( trap '' TERM; while kill -0 ${process.pid} 2>/dev/null; do sleep 1; done; kill -KILL 0 ) </dev/null >/dev/null 2>&1 & exec sh -c "$LAMPROOM_APP_COMMAND"`;
  // ponytail: no watchdog on Windows (no groups, no `kill -0`); there a killed check leaves the app running
  const child = spawn(shell, ['-c', win ? app.command : watchdog], {
    env: { ...process.env, PORT: String(port), LAMPROOM_APP_COMMAND: app.command },
    detached: !win,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  const take = (d: Buffer) => (output = (output + d.toString()).slice(-4 * OUTPUT_TAIL));
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  let ended = '';
  let launchError = '';
  const exited = new Promise<void>((resolve) => {
    child.once('exit', (code, signal) => ((ended = signal ? `killed by ${signal}` : `exit code ${code}`), resolve()));
    child.once('error', (e: NodeJS.ErrnoException) => {
      launchError = e.code === 'ENOENT' ? 'sh was not found (on Windows it comes with Git for Windows)' : e.message;
      ended = 'not started';
      resolve();
    });
  });

  let stopping: Promise<void> | undefined;
  let swept = false;
  const stop = (graceMs = GRACE_MS) =>
    (stopping ??= (async () => {
      if (!child.pid) return;
      terminate(child, graceMs, !win);
      await Promise.race([exited, sleep(graceMs + 300)]);
      // ponytail: once the group is empty its number can go to a new process that leads a group of its own (a window of
      // microseconds after the SIGTERM, up to the 200 ms wait of a failed start); this signals it. Nothing here owns the number longer.
      killTree(child.pid, 'SIGKILL', true); // what the app left running in its group, once it has had its SIGTERM
      swept = true;
      child.stdout.destroy();
      child.stderr.destroy();
    })());
  process.on('exit', () => child.pid && !swept && killTree(child.pid, 'SIGKILL', true));
  for (const sig of ['SIGINT', 'SIGTERM'] as const)
    process.on(sig, () => {
      console.error(`app-check: ${sig}, stopping the app`);
      void stop(SIGNAL_GRACE_MS).then(() => process.exit(1));
    });

  const failures: string[] = [];
  const pages: Page[] = [];

  // Any HTTP answer means the app is up; a request that never gets one is waited on until the time is up.
  const deadline = Date.now() + TIMES.waitMs;
  let up = false;
  while (!up && !ended) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    await Promise.race([
      fetch(`${origin}/`, { redirect: 'manual', signal: AbortSignal.timeout(left) }).then(async (res) => ((up = true), await res.body?.cancel()), () => sleep(TIMES.pollMs)),
      exited,
    ]);
  }
  if (!up) {
    await sleep(200); // what the app printed as it stopped is still on its way
    failures.push(launchError ? `could not start the app: ${launchError}` : ended ? `the app stopped before it answered (${ended})` : `the app did not answer on port ${port} within ${TIMES.waitMs / 1000} s`);
  } else {
    for (const path of app.paths) pages.push(await fetchPage(origin, path));
    failures.push(...pages.filter((p) => p.failed).map((p) => `failed: ${p.path} ${p.failed}`));
  }
  await stop();

  const head = [
    `App check on ${origin}: ${failures.length ? 'FAILED' : 'passed'}`,
    ...(pages.length ? ['', '| path | status | ms | title |', '|---|---|---|---|', ...pages.map((p) => `| ${cell(p.path, 200)} | ${p.status} | ${p.ms} | ${cell(p.note)} |`)] : []),
    ...(failures.length ? ['', ...failures.map((f) => cell(f, 400))] : []),
  ]
    .join('\n')
    .slice(0, OUTPUT_TAIL - 400);
  // A terminal shows what a carriage return redraws, not what it overwrote; each line is cleaned after the split.
  const lines = output
    .split('\n')
    .map((l) => clean(l.replace(/\r+$/, '').split('\r').pop() ?? ''))
    .filter((l, i, all) => l || i < all.length - 1)
    .slice(-OUTPUT_LINES);
  // Whole lines from the end, each cut at 500 characters, while they fit: a cut line would lose its indent, and with it the code block.
  let room = OUTPUT_TAIL - head.length - 100;
  const kept: string[] = [];
  for (const l of lines.reverse().map((l) => `    ${l.slice(0, 500)}`)) {
    if ((room -= l.length + 1) < 0) break;
    kept.unshift(l);
  }
  console.log(`${head}\n\nThe app's output (last ${kept.length} lines):\n\n${kept.join('\n')}`); // the blank line makes the indented lines a code block, whatever they say
  process.exit(failures.length ? 1 : 0);
}

await main();
