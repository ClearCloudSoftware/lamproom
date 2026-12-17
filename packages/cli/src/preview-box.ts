/**
 * The preview's forwarder: runs inside the preview box, starts the app and forwards 0.0.0.0:<listenPort> to the app.
 * `node preview-box.ts <base64url of {"command", "appPort", "listenPort"}>`. Most dev servers bind to localhost only, and the
 * box is reached from outside it, so something has to listen on every address and pass the traffic on.
 * It runs from a read-only mount of Lamproom's code under the kit's Node, so it imports Node's built-ins only.
 * Exit: the app's own code when it exits (1 when a signal ended it), 0 after SIGTERM or SIGINT, 2 for a bad argument.
 */
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import type { Socket } from 'node:net';

/** The ports inside the box: the app gets `PORT=appPort`, the forwarder listens on `listenPort`. */
export const PREVIEW_PORTS = { appPort: 3000, listenPort: 9100 };

const GRACE_MS = 1000;

function usage(message: string): never {
  console.error(`preview-box: ${message}. Usage: preview-box.ts <base64url of {"command", "appPort", "listenPort"}>`);
  process.exit(2);
}

function parse(arg: string | undefined): { command: string; appPort: number; listenPort: number } {
  let json: { command?: unknown; appPort?: unknown; listenPort?: unknown };
  try {
    json = JSON.parse(/^[A-Za-z0-9_-]+$/.test(arg ?? '') ? Buffer.from(arg!, 'base64url').toString('utf8') : '');
  } catch {
    return usage('the argument is not base64url of JSON');
  }
  const { command, appPort, listenPort } = json ?? {};
  const port = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) < 65536;
  if (typeof command !== 'string' || !command.trim()) return usage('"command" is missing');
  if (!port(appPort) || !port(listenPort)) return usage('"appPort" and "listenPort" are not ports');
  return { command, appPort, listenPort };
}

/** One connection: to the app on 127.0.0.1, or on ::1 when that refuses (a dev server bound to the one address only). */
function forward(client: Socket, appPort: number) {
  client.on('error', () => client.destroy());
  const attempt = (host: string) => {
    const upstream = connect(appPort, host);
    upstream.once('connect', () => {
      upstream.on('error', () => client.destroy());
      client.on('close', () => upstream.destroy());
      client.pipe(upstream); // not before: until then the client's bytes wait
      upstream.pipe(client);
    });
    upstream.once('error', (e: NodeJS.ErrnoException) => {
      if (host === '127.0.0.1' && e.code === 'ECONNREFUSED') attempt('::1');
      else client.destroy();
    });
  };
  attempt('127.0.0.1');
}

function main() {
  const { command, appPort, listenPort } = parse(process.argv[2]);
  // The app leads its own process group, so stopping it stops what it started.
  const app = spawn('sh', ['-c', command], { env: { ...process.env, PORT: String(appPort) }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  app.stdout.pipe(process.stdout, { end: false });
  app.stderr.pipe(process.stdout, { end: false });
  const killGroup = (sig: NodeJS.Signals) => {
    try {
      if (app.pid) process.kill(-app.pid, sig);
    } catch {
      // the group is gone
    }
  };

  const groupGone = () => {
    try {
      process.kill(-app.pid!, 0);
      return false;
    } catch {
      return true;
    }
  };

  let stopping = false;
  app.once('error', (e) => {
    console.log(`-- could not start the app: ${e.message}`);
    process.exit(1);
  });
  // The group's leftovers go at once; the line and the exit wait for 'close', so the app's last output is printed first.
  app.once('exit', () => !stopping && killGroup('SIGKILL'));
  app.once('close', (code, signal) => {
    if (stopping) return;
    console.log(`-- the app exited (${signal ?? code})`);
    process.exit(code ?? 1);
  });
  for (const sig of ['SIGTERM', 'SIGINT'] as const)
    process.on(sig, () => {
      if (stopping) return;
      stopping = true;
      killGroup('SIGTERM');
      // The grace is for the whole group, not just `sh`: sh may die at once while the app it forked is still stopping.
      const deadline = Date.now() + GRACE_MS;
      const wait = setInterval(() => {
        if (!groupGone() && Date.now() < deadline) return;
        clearInterval(wait);
        killGroup('SIGKILL');
        process.exit(0);
      }, 20);
    });

  const server = createServer((client) => forward(client, appPort));
  server.on('error', (e) => {
    console.log(`-- preview-box could not listen on ${listenPort}: ${e.message}`);
    killGroup('SIGKILL');
    process.exit(1);
  });
  server.listen(listenPort, '0.0.0.0', () => console.log(`-- preview-box listening on 0.0.0.0:${(server.address() as { port: number }).port}`));
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) main(); // argv[1] is not symlink-resolved, import.meta.filename is
