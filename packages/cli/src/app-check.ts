/**
 * The app check: starts a project's app, waits until it answers, fetches its pages and prints a report.
 * `node app-check.ts '{"command":"pnpm dev --port $PORT","paths":["/"]}'` (the `app:` of `.lamproom.yaml`).
 * Exit 0 when every page answers below 400; 1 when the app never answers, stops first, or a page fails; 2 for a bad argument.
 *
 * It runs inside a sandbox box from a read-only mount of Lamproom's code, with no install and nothing built, so it
 * imports Node's built-ins and `terminate` by file path (that file imports only built-ins), never a package.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { killTree, terminate } from '../../adapters/src/exec/terminate.ts';

/** The report's size limit: `OUTPUT_TAIL` in flow-exec.ts, which a step's output is cut to (that file pulls in packages, so it is not imported). */
const OUTPUT_TAIL = 20_000;
const OUTPUT_LINES = 80;
const MAX_REDIRECTS = 5;
const TITLE_CHARS = 200;
const BODY_CHARS = 200_000;
const GRACE_MS = 5000;
/** The waits; `LAMPROOM_APP_CHECK_TEST_TIMES` (JSON, set only by tests) shortens them. */
const TIMES = { waitMs: 120_000, pathMs: 60_000, pollMs: 1000, ...(process.env.LAMPROOM_APP_CHECK_TEST_TIMES ? JSON.parse(process.env.LAMPROOM_APP_CHECK_TEST_TIMES) : {}) };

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

function parseApp(arg: string | undefined): { command: string; paths: string[] } {
  let app: { command?: unknown; paths?: unknown };
  try {
    app = JSON.parse(arg ?? '');
  } catch {
    return usage('the argument is not JSON');
  }
  const { command, paths = ['/'] } = app ?? {};
  if (typeof command !== 'string' || !command.trim()) return usage('"command" is missing');
  if (!Array.isArray(paths) || paths.length > 20 || paths.some((p) => typeof p !== 'string')) return usage('"paths" is not a list of at most 20 paths');
  return { command, paths };
}

async function main() {
  const app = parseApp(process.argv[2]);
  const win = process.platform === 'win32';
  const port = await freePort();
  const origin = `http://localhost:${port}`;

  // The app leads its own process group (Windows has none: `terminate` takes the tree there), so ending it ends what it started.
  const child = spawn('sh', ['-c', app.command], { env: { ...process.env, PORT: String(port) }, detached: !win, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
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
  const stop = () =>
    (stopping ??= (async () => {
      if (!child.pid) return;
      terminate(child, GRACE_MS, !win);
      await Promise.race([exited, sleep(GRACE_MS + 1000)]);
      killTree(child.pid, 'SIGKILL', true); // what the app left running in its group, once it has had its SIGTERM
      child.stdout.destroy();
      child.stderr.destroy();
    })());
  process.on('exit', () => child.pid && !stopping && killTree(child.pid, 'SIGKILL', true));
  for (const sig of ['SIGINT', 'SIGTERM'] as const)
    process.on(sig, () => {
      console.error(`app-check: ${sig}, stopping the app`);
      void stop().then(() => process.exit(1));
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
  const lines = clean(output).split(/\r?\n/).filter((l, i, all) => l || i < all.length - 1).slice(-OUTPUT_LINES);
  const tail = lines.map((l) => `    ${l}`).join('\n').slice(-(OUTPUT_TAIL - head.length - 100));
  console.log(`${head}\n\nThe app's output (last ${lines.length} lines):\n${tail}`);
  process.exit(failures.length ? 1 : 0);
}

if (import.meta.main) await main();
