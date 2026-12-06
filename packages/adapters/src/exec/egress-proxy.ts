/**
 * The egress proxy a run's docker boxes reach the outside through. It runs in its own container, standard
 * library only. Default deny: a CONNECT gets through only to port 443 of a host on the run's list, whose one
 * address is outside, and whose TLS ClientHello names that same host. See docs/Lamproom/Sandboxing/Egress Allowlist.md.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { Socket } from 'node:net';

export interface Route { port: number; upstream: string; credential: string; allow: string[]; models?: string[] }
export interface ProxyConfig { connectPort: number; inboundPort: number; boxPrefix: string; egress: string[]; routes: Route[]; forwardHost: string; forwards: number[] }
export type ProxyEvent =
  | { kind: 'ready' }
  | { kind: 'denied'; host: string; port?: number; method?: string; path?: string; reason: string }
  | { kind: 'call'; host: string; method: string; path: string; status: number; 'gen_ai.request.model'?: string };
export interface ProxyDeps {
  /** One address for the host; the tunnel dials that address, so a second lookup can't move it. */
  lookup: (host: string) => Promise<string>;
  connect: (ip: string, port: number) => Socket;
  request: typeof import('node:https').request;
}
export interface Proxy { allow(hosts: string[]): void; forward(port: number, at?: number): Promise<void>; unforward(port: number): Promise<void>; close(): Promise<void> }

const norm = (host: string) => host.toLowerCase().replace(/\.$/, '');

/** `host` is on the list by its exact name, or below a `*.domain` entry (never the domain itself). */
export function hostAllowed(host: string, egress: string[]): boolean {
  const h = norm(host);
  return egress.some((entry) => {
    const e = norm(entry);
    return e.startsWith('*.') ? h.endsWith(e.slice(1)) : h === e;
  });
}

const INTERNAL = new net.BlockList();
// Unspecified, private, CGNAT, loopback, link-local (cloud metadata), and multicast plus reserved.
for (const [net4, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]] as const)
  INTERNAL.addSubnet(net4, bits, 'ipv4');
// Unspecified, loopback and v4-compatible; ULA; link-local; multicast; NAT64 and 6to4, which carry an IPv4
// address inside (deny rather than decode). BlockList judges a mapped ::ffff:a.b.c.d by the IPv4 rules above.
for (const [net6, bits] of [['::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['2002::', 16]] as const)
  INTERNAL.addSubnet(net6, bits, 'ipv6');

/** Addresses a box must not reach through the proxy: anything not plainly on the public internet. */
export function isInternalAddress(ip: string): boolean {
  const v = net.isIP(ip);
  return v === 0 || INTERNAL.check(ip, v === 4 ? 'ipv4' : 'ipv6');
}

/** The extension type of Encrypted Client Hello: the real server name rides inside, out of the proxy's sight. */
const ECH = 0xfe0d;

/** What the proxy judges in a ClientHello; null while `hello` holds less than one whole record; undefined when it isn't one. */
function readHello(hello: Buffer): { sni?: string; ech: boolean } | undefined | null {
  if (hello.length < 5) return null;
  if (hello[0] !== 0x16) return undefined; // not a handshake record
  const end = 5 + hello.readUInt16BE(3);
  if (hello.length < end) return null;
  const r = hello.subarray(5, end);
  try {
    if (r.readUInt8(0) !== 1) return undefined; // not a ClientHello
    let p = 4 + 2 + 32; // handshake header, version, random
    p += 1 + r.readUInt8(p); // session id
    p += 2 + r.readUInt16BE(p); // cipher suites
    p += 1 + r.readUInt8(p); // compression methods
    const extEnd = p + 2 + r.readUInt16BE(p);
    p += 2;
    const found: { sni?: string; ech: boolean } = { ech: false };
    while (p + 4 <= extEnd) {
      const type = r.readUInt16BE(p);
      const len = r.readUInt16BE(p + 2);
      p += 4;
      if (type === ECH) found.ech = true;
      if (type === 0) {
        // server_name: a list of (name type, length, name); type 0 is a host name
        for (let q = p + 2; q + 3 <= p + len; ) {
          const kind = r.readUInt8(q);
          const n = r.readUInt16BE(q + 1);
          q += 3;
          if (kind === 0 && q + n <= r.length && found.sni === undefined) found.sni = r.toString('latin1', q, q + n);
          q += n;
        }
      }
      p += len;
    }
    return found;
  } catch {
    // A field ran past the record: a malformed hello names nothing.
    return undefined;
  }
}

/** The server name in a TLS ClientHello; null while `hello` holds less than one whole record; undefined when it names none (or hides the real one with ECH). */
export function sniOf(hello: Buffer): string | undefined | null {
  const h = readHello(hello);
  return h === null ? null : h && !h.ech ? h.sni : undefined;
}

/** The most of a ClientHello the proxy reads before giving up on finding its name. */
const HELLO_MAX = 16 * 1024;

function refuse(socket: Socket, reason: string) {
  const body = `lamproom: ${reason}`;
  socket.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
}

export function startProxy(config: ProxyConfig, env: NodeJS.ProcessEnv, emit: (e: ProxyEvent) => void, deps: Partial<ProxyDeps> = {}): Promise<Proxy> {
  void env; // ponytail: the credential routes (next task) read it
  const d: ProxyDeps = {
    lookup: async (host) => (await dnsLookup(host)).address,
    connect: (ip, port) => net.connect(port, ip),
    request: https.request,
    ...deps,
  };
  const egress = [...config.egress];
  const open = new Set<Socket>();

  const server = http.createServer((_req, res) => {
    res.writeHead(403, { 'Content-Type': 'text/plain' }).end('lamproom: only HTTPS goes through this proxy');
  });

  server.on('connect', async (req: http.IncomingMessage, socket: Socket, head: Buffer) => {
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    socket.on('error', () => socket.destroy());
    const target = req.url ?? '';
    const colon = target.lastIndexOf(':');
    const host = colon > 0 ? target.slice(0, colon) : target;
    const port = Number(target.slice(colon + 1));
    const deny = (reason: string) => {
      emit({ kind: 'denied', host, port, reason });
      return reason;
    };

    if (port !== 443) return refuse(socket, deny('only port 443'));
    if (!hostAllowed(host, egress)) return refuse(socket, deny('not on the egress list'));
    let ip: string;
    try {
      ip = await d.lookup(host);
    } catch {
      return refuse(socket, deny('does not resolve'));
    }
    if (isInternalAddress(ip)) return refuse(socket, deny(`resolves to an internal address ${ip}`));
    if (socket.destroyed) return;
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');

    // Hold the client's bytes until its ClientHello names this same host; only then dial out.
    let hello = head;
    const onData = (chunk: Buffer) => {
      hello = Buffer.concat([hello, chunk]);
      const read = readHello(hello);
      if (read === null && hello.length < HELLO_MAX) return;
      socket.off('data', onData);
      if (read?.ech) return deny('the TLS hello is encrypted (ECH)'), socket.destroy();
      const name = read?.sni;
      if (name === undefined) return deny('the TLS hello names no host'), socket.destroy();
      if (norm(name) !== norm(host)) return deny(`the TLS name is ${name}`), socket.destroy();
      const up = d.connect(ip, 443);
      open.add(up);
      up.on('close', () => (open.delete(up), socket.destroy()));
      up.on('error', () => up.destroy());
      socket.on('close', () => up.destroy());
      up.write(hello);
      socket.pipe(up).pipe(socket);
    };
    socket.on('data', onData);
    if (head.length) onData(Buffer.alloc(0));
  });

  const proxy: Proxy = {
    allow: (hosts) => void egress.push(...hosts),
    forward: () => Promise.reject(new Error('egress proxy: forwards are not implemented yet')),
    unforward: () => Promise.reject(new Error('egress proxy: forwards are not implemented yet')),
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of open) s.destroy();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.connectPort, () => {
      server.off('error', reject);
      emit({ kind: 'ready' });
      resolve(proxy);
    });
  });
}
