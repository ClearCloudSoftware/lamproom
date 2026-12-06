/**
 * The egress proxy container's entry process. It runs from the read-only `packages` folder, so it imports
 * only files beside it. Env: LAMPROOM_PROXY_CONFIG (a ProxyConfig plus idleMs, default 15000),
 * LAMPROOM_PROXY_TOKEN, and the credentials by name.
 * stdin lines: {"id":1,"op":"allow","hosts":["x"]} | {"id":2,"op":"forward","port":51234} | {"id":3,"op":"unforward","port":51234} | {"op":"ping"}
 * stdout lines: each ProxyEvent, and the replies {"id":1,"ok":true} or {"id":1,"ok":false,"error":"…"}.
 * It exits 0 when stdin ends, or when no line arrives for idleMs: a run that died takes its proxy with it.
 */
import { networkInterfaces } from 'node:os';
import { createInterface } from 'node:readline';
import { startProxy } from './egress-proxy.ts';
import type { Proxy, ProxyConfig } from './egress-proxy.ts';

const config = JSON.parse(process.env.LAMPROOM_PROXY_CONFIG ?? '') as ProxyConfig & { idleMs?: number };
const out = (line: object) => process.stdout.write(`${JSON.stringify(line)}\n`);
// stdout to a pipe is asynchronous on macOS: let the last replies out first.
const exit = () => process.stdout.write('', () => process.exit(0));

// At start the container is on its run network only, so its one outside address is that network's. CONNECT,
// the routes and the forwards listen there alone: once joined to bridge, other containers on bridge can't use them.
// A listenHost in the config wins (the tests on this machine).
const own = Object.values(networkInterfaces()).flat().flatMap((i) => (i && i.family === 'IPv4' && !i.internal ? [i.address] : []));
if (!config.listenHost && own.length !== 1) {
  process.stderr.write(`egress proxy: wants one network address at start, has ${own.join(', ') || 'none'}\n`);
  process.exit(1);
}

let proxy: Proxy;
try {
  proxy = await startProxy({ ...config, listenHost: config.listenHost ?? own[0] }, process.env, out);
} catch (e) {
  process.stderr.write(`egress proxy: ${(e as Error).message}\n`);
  process.exit(1);
}

const isPort = (p: unknown) => Number.isInteger(p) && (p as number) > 0 && (p as number) < 65536;

async function handle(line: string) {
  let msg: { id?: unknown; op?: unknown; hosts?: unknown; port?: unknown };
  try {
    msg = JSON.parse(line) ?? {};
  } catch {
    return out({ ok: false, error: 'not a JSON line' });
  }
  const { id, op, hosts, port } = msg;
  if (op === 'ping') return;
  try {
    if (op === 'allow' && Array.isArray(hosts) && hosts.every((h) => typeof h === 'string')) proxy.allow(hosts);
    else if ((op === 'forward' || op === 'unforward') && isPort(port)) await proxy[op](port as number);
    else throw new Error('not a control line');
    out({ id, ok: true });
  } catch (e) {
    out({ id, ok: false, error: (e as Error).message });
  }
}

let idle: NodeJS.Timeout | undefined;
const wake = () => {
  clearTimeout(idle);
  idle = setTimeout(exit, config.idleMs ?? 15_000);
};
wake();
createInterface({ input: process.stdin })
  .on('line', (line) => (wake(), void handle(line)))
  .on('close', exit);
