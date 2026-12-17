/**
 * A workspace preview's own process: `node preview-main.ts <folder> <task id>`, started detached by `startPreview`, its
 * output the preview's log. It refuses as a start would (one line, exit 2), else claims the state file, then runs the
 * app: in a box behind its own run proxy, or on this machine for a Trusted project; either way reached through a relay
 * on 127.0.0.1. Ready once the app answers; it ends on a stop (SIGTERM, SIGINT, the stop file, the desktop app gone), when
 * the app exits, or when the app has not answered in 5 minutes, and takes down what it opened.
 * The project's secrets reach the app as variables, by name: never on a command line, in this log or in the state.
 */
import { spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dockerExecHost, hostExecHost, killTree, openRelay, openRunProxy, posixShell, pruneProxyNetworks } from '@lamproom/adapters';
import type { RunProxy } from '@lamproom/adapters';
import { appPidOf, watchStop } from './ask/page.ts';
import { printableLine } from './ask/terminal.ts';
import { defaultDataDir, defaultRunsDir, readAppSettings } from './app-settings.ts';
import { LAMPROOM_CODE, processStart, shellEnv } from './flow-exec.ts';
import { boxImage, isolationFor } from './isolation.ts';
import { publish } from './pin.ts';
import { PREVIEW_PORTS } from './preview-box.ts';
import { previewFiles, previewLabel, previewOf, previewPlan, STARTING_LINE } from './preview.ts';
import type { PreviewState } from './preview.ts';
import { dockerDefaultMemoryMb, dockerHasGvisor, dockerNotReady } from './project.ts';
import { ensureHome, projectBox } from './project-image.ts';
import { projectSecrets, secretNameProblem } from './secrets.ts';
import { resolveSettings } from './settings.ts';

const READY_MS = 300_000;
const POLL_MS = 1000;
/** How long the app gets to stop before it is killed. */
const GRACE_MS = 3000;
const PREVIEW_BOX = fileURLToPath(new URL('./preview-box.ts', import.meta.url));

const say = (line: string) => console.log(line);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Any HTTP answer from the app; the relay's and the proxy's own 502 (nothing listens yet) are not the app's. */
async function answers(url: string, stop: AbortSignal): Promise<boolean> {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.any([AbortSignal.timeout(5000), stop]) });
    if (res.status !== 502) {
      await res.body?.cancel();
      return true;
    }
    const text = await res.text();
    return !text.startsWith('the preview did not answer') && !text.includes('"type":"lamproom_proxy"');
  } catch {
    return false;
  }
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer();
    s.once('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

/** Resolves with why the app ended, once its process (the box's `docker run`, or `sh` here) has closed. */
const exitOf = (child: ChildProcess, boxed: boolean) =>
  new Promise<string>((resolve) => {
    child.once('error', (e) => resolve(`the app could not start: ${e.message}`));
    child.once('close', (code, signal) => resolve(boxed && code === 125 ? 'the box could not start (docker exited 125; see the log)' : `the app exited (${signal ?? code})`));
  });

async function main(): Promise<number> {
  const [folder = '', id = ''] = process.argv.slice(2);
  const dataDir = defaultDataDir();
  const runsDir = defaultRunsDir(process.cwd());
  const plan = previewPlan(dataDir, runsDir, folder, id);
  if ('error' in plan) return (say(plan.error), 2);
  const { project } = plan;
  const at = previewFiles(dataDir, project.id, id);
  if (!at) return (say(`project id ${JSON.stringify(project.id)} is no file name`), 2);

  // The state file is claimed whole, so two starts at once get one preview; a failed one is replaced.
  if (previewOf(dataDir, project.id, id)?.state === 'failed') rmSync(at.state, { force: true });
  const startedAt = new Date().toISOString();
  const pidStart = processStart(process.pid);
  let state: PreviewState = { pid: process.pid, state: 'starting', startedAt, filesAtStart: plan.row.uncommitted.length, ...(pidStart && { pidStart }) };
  const write = (s: Partial<PreviewState>, replace = true) => publish(at.state, JSON.stringify((state = { ...state, ...s })) + '\n', replace);
  try {
    write({}, false);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    return (say(`a preview of task ${id} is already running`), 2);
  }
  const refuse = (line: string) => {
    rmSync(at.state, { force: true });
    say(line);
    return 2;
  };

  let stopping = false;
  let stop!: () => void;
  const stopped = new Promise<'stop'>((r) => (stop = () => r('stop')));
  const abort = new AbortController(); // a poll in flight ends at once
  const onStop = () => {
    stopping = true;
    abort.abort();
    stop();
  };
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, onStop);
  const unwatch = watchStop(at.base, { stop: onStop }, appPidOf(), at.stop);

  // Secrets by name only; a name a hand-edited secrets.json holds that a box or Lamproom sets itself is left out.
  const secrets: Record<string, string> = {};
  for (const [k, v] of Object.entries(projectSecrets(dataDir, project.id))) {
    const bad = secretNameProblem(k);
    if (bad) say(`-- warning: the secret ${printableLine(k)} is left out: ${bad}`);
    else secrets[k] = v;
  }

  const trust = resolveSettings(readAppSettings(dataDir), project.type, project.overrides).trust.value;
  if (trust !== 'trusted') say('-- checking Docker');
  const iso = isolationFor(trust, undefined, [], trust === 'untrusted' && dockerHasGvisor(), project.networkHosts ?? []);
  if ('refused' in iso) return refuse(iso.refused);
  const sb = iso.sandbox?.runtime === 'docker' ? iso.sandbox : undefined;
  let boxed: { image: string; kit?: { path: string }; home: string } | undefined;
  if (sb) {
    const why = dockerNotReady(sb.image); // the proxy's image too: the box's is lamproom:cli unless the project names one
    if (why) return refuse(why);
    const box = await Promise.race([projectBox(dataDir, runsDir, project, plan.settings, !!sb.gvisor, { print: say }), stopped]);
    if (box === 'stop') return (rmSync(at.state, { force: true }), 0);
    if ('refused' in box) return refuse(box.refused);
    const homeWhy = ensureHome(box.home);
    if (homeWhy) return refuse(homeWhy);
    boxed = { image: box.image ?? sb.image, ...(box.kit && { kit: box.kit }), home: box.home };
    if (box.line) say(box.line);
  }
  if (stopping) return (rmSync(at.state, { force: true }), 0);
  write(boxed ? { image: boxed.image } : {});
  say(STARTING_LINE);

  // What is open, closed last first.
  const closers: Array<() => unknown> = [];
  let failed: string | undefined;
  try {
    let url: string;
    let child: ChildProcess;
    let exited!: Promise<string>;
    /** The app's process from its spawn on: its output to the log, and its end (listened for at once, so none is missed). */
    const follow = (c: ChildProcess) => {
      exited = exitOf(c, !!sb);
      c.stdout?.pipe(process.stdout, { end: false });
      c.stderr?.pipe(process.stdout, { end: false });
      return c;
    };
    if (sb && boxed) {
      await pruneProxyNetworks().catch(() => {});
      const proxy: RunProxy = await openRunProxy({
        image: boxImage(),
        packagesDir: LAMPROOM_CODE[0],
        egress: sb.egress,
        credentials: [],
        models: {},
        claudePrices: {},
        forwards: [],
        // ponytail: refusals only, host and reason: a path can carry a query's token
        onEvent: (e) => e.kind === 'denied' && say(printableLine(`-- sandbox: refused ${e.host}: ${e.reason}`)),
        onExit: (stderr) => say(`-- sandbox: the egress proxy stopped: ${stderr.replace(/\s+/g, ' ') || 'no message'}`),
      });
      closers.push(() => proxy.close());
      say(`-- sandbox: proxy ${proxy.hostName}; egress ${sb.egress.join(', ') || 'none'}`);
      if (stopping) return 0;
      const limits = { ...plan.settings.limits };
      if (limits.memoryMb === undefined) {
        const mb = dockerDefaultMemoryMb();
        if (mb !== undefined) limits.memoryMb = mb;
      }
      const hide = [...new Set([dataDir, runsDir].flatMap((p) => [p, existsSync(p) ? realpathSync.native(p) : p]))];
      const host = dockerExecHost(
        {
          tier: sb.gvisor ? 'gvisor' : 'container',
          image: boxed.image,
          egressAllow: sb.egress,
          limits,
          ...(boxed.kit && { kit: boxed.kit }),
          home: boxed.home,
          mounts: [{ source: LAMPROOM_CODE[0], target: LAMPROOM_CODE[0], readOnly: true }],
          hide,
          env: Object.keys(secrets), // a secret equal to this process's own variable is passed by this name
        },
        { proxy, label: 'preview', labels: [previewLabel(project.id, id)] },
      );
      if (!host.endpoint) throw new Error('the box host has no endpoint to reach the box by');
      const arg = Buffer.from(JSON.stringify({ command: plan.app.command, ...PREVIEW_PORTS })).toString('base64url');
      child = follow(host.spawn('node', [PREVIEW_BOX, arg], { cwd: plan.folder, env: { ...process.env, ...secrets } }));
      const target = await host.endpoint(PREVIEW_PORTS.listenPort);
      const name = target.headers?.['x-lamproom-box']?.split(':')[0] ?? '';
      say(`-- preview box ${name}`);
      closers.push(async () => {
        child.kill('SIGTERM'); // `docker run` passes it on: preview-box stops the app's group
        await Promise.race([new Promise((r) => (child.exitCode !== null || child.signalCode !== null ? r(0) : child.once('close', r))), sleep(GRACE_MS)]);
        spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore', timeout: 15_000 });
      });
      const relay = await openRelay(target);
      closers.push(() => relay.close());
      url = relay.url;
    } else {
      const sh = posixShell();
      if (!sh) throw new Error('no sh here: install Git for Windows');
      const port = await freePort();
      // ponytail: HOST is a hint most dev servers take; one that ignores it may listen wider than 127.0.0.1
      child = follow(hostExecHost.spawn(sh, ['-c', plan.app.command], { cwd: plan.folder, env: { ...shellEnv(process.env).env, ...secrets, PORT: String(port), HOST: '127.0.0.1' } }));
      // The app's whole group, even once `sh` has exited: what it left running ends here, not on a timer this process exits before.
      closers.push(async () => {
        const pid = child.pid;
        if (!pid || !killTree(pid, 'SIGTERM', true)) return; // the group is gone
        for (const end = performance.now() + GRACE_MS; performance.now() < end && killTree(pid, 0, true); ) await sleep(100);
        killTree(pid, 'SIGKILL', true);
      });
      // A relay in front, as for a box: it refuses a Host other than its own (DNS rebinding), and the app holds the secrets.
      const relay = await openRelay({ url: `http://127.0.0.1:${port}` });
      closers.push(() => relay.close());
      url = relay.url;
    }

    const deadline = performance.now() + READY_MS;
    for (let gone: string | undefined; !stopping; ) {
      if (await answers(url, abort.signal)) {
        write({ state: 'ready', url });
        say(`-- preview ready at ${url}`);
        const end = await Promise.race([stopped, exited]);
        if (end !== 'stop') failed = end;
        break;
      }
      if (performance.now() > deadline) {
        failed = `the app did not answer in ${READY_MS / 60_000} minutes`;
        break;
      }
      gone = await Promise.race([sleep(POLL_MS).then(() => undefined), stopped.then(() => undefined), exited]);
      if (gone) {
        failed = gone;
        break;
      }
    }
  } catch (e) {
    failed = `the preview could not start: ${(e as Error).message}`;
  } finally {
    unwatch();
    for (const close of closers.reverse()) {
      try {
        await close();
      } catch (e) {
        say(`-- warning: ${(e as Error).message}`);
      }
    }
    if (failed && !stopping) {
      say(`-- ${failed}`);
      write({ state: 'failed', error: failed, url: undefined });
    } else rmSync(at.state, { force: true });
  }
  return failed && !stopping ? 1 : 0;
}

process.exitCode = await main();
process.exit(); // what the app or Docker left on stdout's pipes must not keep this process alive
