/**
 * The egress proxy a run's docker boxes reach the outside through. It runs in its own container, standard
 * library only. Default deny: a CONNECT gets through only to port 443 of a host on the run's list, whose one
 * address is outside, and whose TLS ClientHello names that same host. See docs/Lamproom/Sandboxing/Egress Allowlist.md.
 * A route sends a listed `METHOD path` on to a model API with the real credential, which no box holds; a forward
 * reaches a port on this machine; inbound reaches a server in a box of this run.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { Socket } from 'node:net';
import { priceOf, usageOf, usdOf } from './meter.ts';
import type { Prices } from './meter.ts';

export interface Route {
  port: number; upstream: string; credential: string; allow: string[];
  /** The model ids a body may name; a route with it speaks OpenAI's chat completions (OpenRouter). */
  models?: string[];
  /**
   * A priced route meters: its body must name a model with a price here (else 403), and each 2xx answer's usage becomes
   * a `spend` event. It also sends the body on as parsed and re-serialized, so the check and the call see the same fields.
   * A call's path must begin `/s/<run>-<tag>` (see `tagOf`): the proxy strips it, then judges the rest as any path.
   */
  prices?: Prices;
  /** What a body may not hold: these top-level `keys`, or a `tools[]` entry whose `type` starts with one of `tools`. */
  forbid?: { keys: string[]; tools: string[] };
}
export interface ProxyConfig {
  connectPort: number; inboundPort: number; boxPrefix: string; egress: string[]; routes: Route[]; forwardHost: string; forwards: number[];
  /** Where CONNECT, the routes and the forwards listen (the run network's address); all interfaces when unset. Inbound always listens on all. */
  listenHost?: string;
}
export type ProxyEvent =
  | { kind: 'ready' }
  | { kind: 'denied'; host: string; port?: number; method?: string; path?: string; reason: string }
  | { kind: 'call'; host: string; method: string; path: string; status: number; 'gen_ai.request.model'?: string }
  /** An allowed tunnel that reached its host closed: the bytes the box sent `host` and those it got back. */
  | { kind: 'tunnel'; host: string; sent: number; received: number }
  /** A request from this machine into a box that inbound refused for its token. */
  | { kind: 'inbound'; reason: string }
  /**
   * One model call's usage, priced; `cut`: the box left, or the call was cut, before the answer ended, so only what was seen
   * is counted. `run` is the step run, from the tag in the call's path. On OpenRouter, `usd` is what its answer says it billed, when it says.
   */
  | { kind: 'spend'; run: number; host: string; path: string; 'gen_ai.request.model': string; 'gen_ai.usage.input_tokens': number; 'gen_ai.usage.output_tokens': number; cacheRead: number; cacheWrite: number; usd: number; cut?: true };
export interface ProxyDeps {
  /** One address for the host; the tunnel dials that address, so a second lookup can't move it. */
  lookup: (host: string) => Promise<string>;
  connect: (ip: string, port: number) => Socket;
  request: typeof import('node:https').request;
  /** How long a dial out may take to connect (CONNECT_MS); and how long a tunnel or a route call may move no byte either way (IDLE_MS). */
  connectMs: number;
  idleMs: number;
}
export interface Proxy {
  allow(hosts: string[]): void;
  /** Takes back an `allow` of these hosts: one entry each, the last one added. A tunnel already open stays open. */
  disallow(hosts: string[]): void;
  forward(port: number, at?: number): Promise<void>;
  unforward(port: number): Promise<void>;
  /** The key the tags on priced routes are made with (`tagOf`), set once; until then every priced call is refused. It stays in this process's memory. */
  key(key: string): void;
  /** The run's budget is spent: from now on every priced call gets 402, before its body is read. */
  spent(): void;
  /** Step run `run` has ended: its tag is refused from now on (a call already past the tag check carries on). */
  end(run: number): void;
  close(): Promise<void>;
}

/** The tag a step run's calls carry in their path: 8 hex characters of an HMAC-SHA256 of the run id. Made by run-proxy.ts, checked here. */
export const tagOf = (key: string, run: number) => createHmac('sha256', key).update(String(run)).digest('hex').slice(0, 8);
/** `/s/<run>-<tag>` then the path proper (a run id has no leading zero), so `/s/3-ab12cd34/v1/messages` is the call `/v1/messages` of step run 3. */
const TAGGED = /^\/s\/(0|[1-9]\d{0,8})-([0-9a-f]{8})(\/.*)$/;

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

/** The most of a ClientHello the proxy reads before giving up on finding its name: one whole TLS record, header and 16 KiB. */
const HELLO_MAX = 5 + 16 * 1024;

/** A dial out that has not connected in this long is given up. */
const CONNECT_MS = 10_000;
/**
 * A tunnel or a route call that moves no byte either way for this long is closed.
 * ponytail: 10 min outlasts a slow model answer (a non-streaming one sends nothing until it is done; Anthropic's own SDK waits
 * 10 min) while a stalled call still frees its metered slot. Lower it if stalled calls starve a run's 16 slots.
 */
const IDLE_MS = 10 * 60_000;

function refuse(socket: Socket, reason: string) {
  const body = `lamproom: ${reason}`;
  socket.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
}

/** A route's or inbound's own answer, in the shape the agent CLIs print as an API error. */
function answer(res: http.ServerResponse, status: number, message: string, headers: http.OutgoingHttpHeaders = {}) {
  if (res.headersSent) return void res.destroy();
  res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify({ error: { type: 'lamproom_proxy', message: `lamproom: ${message}` } }));
}

/** Headers for one hop only, never sent on, plus the names the Connection header lists. */
const HOP = ['connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'];
/** Where a box could put a key of its own; a route sends only the real one. */
const BOX_KEYS = ['authorization', 'x-api-key', 'proxy-authorization', 'cookie'];

function without(headers: http.IncomingHttpHeaders, drop: string[]): http.OutgoingHttpHeaders {
  const named = String(headers.connection ?? '').split(',').map((h) => h.trim().toLowerCase());
  const out: http.OutgoingHttpHeaders = {};
  for (const [k, v] of Object.entries(headers)) if (v !== undefined && !drop.includes(k) && !named.includes(k)) out[k] = v;
  return out;
}

/**
 * `METHOD path` is on the list: exactly, or below an entry ending in `*`. A path a URL parser would rewrite
 * (a dot segment, `//`, an absolute URL) matches nothing, so a prefix can't be climbed out of.
 */
function routeAllows(allow: string[], method: string, path: string): boolean {
  if (!path.startsWith('/') || new URL(path, 'http://x').pathname !== path) return false;
  const line = `${method} ${path}`;
  return allow.some((a) => (a.endsWith('*') ? line.startsWith(a.slice(0, -1)) : line === a));
}

/** The most of a body a route that checks bodies (`models`, `forbid` or `prices`) reads. */
const BODY_MAX = 32 * 1024 * 1024;
/** How many metered calls a proxy holds at once; the next gets 429, which the agent CLIs retry. Each holds a body and a usage buffer. */
const METERED_MAX = 16;
/** The most fallback models a body may list (OpenRouter's `models`); each is checked against the approved list. */
const FALLBACKS_MAX = 64;
/** A model name comes from the box (or upstream): keep what is logged or sent back short. */
const shown = (name: string) => (name.length > 200 ? `${name.slice(0, 200)}...` : name);

/** Pipes `out`'s response into `res` once `head` has written its head; either side failing or leaving tears down the other. */
function relay(out: http.ClientRequest, res: http.ServerResponse, head: (up: http.IncomingMessage) => void, failed: () => void) {
  out.on('response', (up) => {
    head(up);
    up.pipe(res);
    up.on('close', () => !up.complete && res.destroy());
  });
  out.on('error', () => (res.headersSent ? res.destroy() : failed()));
  res.on('close', () => !res.writableFinished && out.destroy());
}

/** Pipes two sockets both ways, half-closes included; either one closing or failing closes the other. */
function join(a: Socket, b: Socket, ...tracks: Set<Socket>[]) {
  for (const [s, other] of [[a, b], [b, a]]) {
    for (const t of tracks) t.add(s);
    s.on('error', () => s.destroy());
    s.on('close', () => {
      for (const t of tracks) t.delete(s);
      other.destroy();
    });
  }
  a.pipe(b).pipe(a);
}

const digest = (s: string) => createHash('sha256').update(s).digest();
/** The header holds exactly `want`, compared in constant time. */
const sameSecret = (given: unknown, want: string) => typeof given === 'string' && timingSafeEqual(digest(given), digest(want));

// A server listening keeps an 'error' listener: an accept that fails (EMFILE) is logged, and the proxy keeps running.
const listenOn = (s: net.Server, port: number, host?: string) =>
  new Promise<void>((resolve, reject) => {
    s.once('error', reject);
    s.listen({ port, host }, () => {
      s.off('error', reject);
      s.on('error', (e) => process.stderr.write(`egress proxy: port ${port}: ${e.message}\n`));
      resolve();
    });
  });

const closeServer = (s: net.Server) =>
  new Promise<void>((resolve) => {
    s.close(() => resolve());
    if (s instanceof http.Server) s.closeAllConnections();
  });

export async function startProxy(config: ProxyConfig, env: NodeJS.ProcessEnv, emit: (e: ProxyEvent) => void, deps: Partial<ProxyDeps> = {}): Promise<Proxy> {
  const d: ProxyDeps = {
    lookup: async (host) => (await dnsLookup(host)).address,
    connect: (ip, port) => net.connect(port, ip),
    request: https.request,
    connectMs: CONNECT_MS,
    idleMs: IDLE_MS,
    ...deps,
  };
  const egress = [...config.egress];
  const open = new Set<Socket>();

  const server = http.createServer((_req, res) => {
    res.writeHead(403, { 'Content-Type': 'text/plain' }).end('lamproom: only HTTPS goes through this proxy');
  });

  // A handler that throws must not take the proxy down: its tunnel just closes.
  server.on('connect', (req: http.IncomingMessage, socket: Socket, head: Buffer) => void onConnect(req, socket, head).catch(() => socket.destroy()));
  async function onConnect(req: http.IncomingMessage, socket: Socket, head: Buffer) {
    open.add(socket);
    socket.on('close', () => open.delete(socket));
    socket.on('error', () => socket.destroy());
    // From the CONNECT on: a box that never sends its hello, and a tunnel gone quiet both ways, are closed.
    socket.setTimeout(d.idleMs, () => socket.destroy());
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
      let reached = !up.connecting;
      if (up.connecting) {
        up.setTimeout(d.connectMs, () => up.destroy());
        up.once('connect', () => ((reached = true), up.setTimeout(0)));
      }
      // Only a tunnel that reached its host: a dial that timed out or was refused carried nothing.
      up.once('close', () => reached && emit({ kind: 'tunnel', host, sent: up.bytesWritten, received: up.bytesRead }));
      open.add(up);
      up.on('close', () => (open.delete(up), socket.destroy()));
      up.on('error', () => up.destroy());
      socket.on('close', () => up.destroy());
      up.write(hello);
      socket.pipe(up).pipe(socket);
    };
    socket.on('data', onData);
    if (head.length) onData(Buffer.alloc(0));
  }

  let metered = 0;
  let tagKey: string | undefined;
  let budgetSpent = false;
  const ended = new Set<number>(); // step runs whose box is done: a tag left in a shared folder must not outlive its step

  // A route: a listed request goes on to its upstream with the real credential and none of the box's.
  async function onRoute(route: Route, upstream: URL, req: http.IncomingMessage, res: http.ServerResponse) {
    const host = upstream.host;
    const method = req.method ?? '';
    let target = req.url ?? '';
    const q = target.indexOf('?');
    let path = q < 0 ? target : target.slice(0, q);
    let run: number | undefined; // the step run a priced call's tag names
    let model: string | undefined;
    let priced: string | undefined; // the model the body names, whole, when this route prices it
    let fallbackNames: string[] = []; // OpenRouter's fallback `models`, all approved: the call may be billed at any of them
    const called = (status: number) => emit({ kind: 'call', host, method, path, status, ...(model === undefined ? {} : { 'gen_ai.request.model': model }) });
    const deny = (reason: string) => {
      emit({ kind: 'denied', host, method, path, reason });
      answer(res, 403, reason);
      called(403);
    };
    const spentRefusal = () => (answer(res, 402, "this run's budget is spent", { 'x-should-retry': 'false' }), called(402));

    const prices = route.prices;
    if (prices) {
      // The tag comes off first and the rest of the path is judged as any path is, so the prefix opens no way round the list.
      const tag = TAGGED.exec(path);
      // Equal-length buffers: the tag is 8 hex characters by the pattern, as tagOf's is.
      if (!tag || !tagKey || !timingSafeEqual(Buffer.from(tag[2]), Buffer.from(tagOf(tagKey, Number(tag[1])))) || ended.has(Number(tag[1]))) return deny('the call carries no tag of this run');
      run = Number(tag[1]);
      target = target.slice(path.length - tag[3].length);
      path = tag[3];
    }
    if (!routeAllows(route.allow, method, path)) return deny(`${method} ${path} is not on this route's list`);
    const secret = env[route.credential];
    if (!secret) return answer(res, 502, `${route.credential} is not set on this machine`), called(502);
    // A body read here goes on as the proxy's own bytes: a compressed one would fail the JSON check, or go on under a false header.
    const reads = !!(route.models || route.forbid || prices);
    const encoding = String(req.headers['content-encoding'] ?? '').trim().toLowerCase();
    if (reads && encoding && encoding !== 'identity') return answer(res, 415, `the body is ${shown(encoding)}-encoded; send it uncompressed`, { 'accept-encoding': 'identity' }), called(415);
    if (prices) {
      // Refusals that need no body come first: a spent run's call never takes a slot or has its body read.
      if (budgetSpent) return spentRefusal();
      if (metered >= METERED_MAX) return answer(res, 429, 'too many model calls at once', { 'retry-after': '1' }), called(429);
      metered++;
      // 'close' ends every call: it finished, the box hung up, upstream failed, or the handler threw.
      res.once('close', () => void metered--);
    }
    let body: Buffer | undefined;
    if (reads) {
      if (Number(req.headers['content-length']) > BODY_MAX) return deny('the body is over 32 MiB');
      const chunks: Buffer[] = [];
      let size = 0;
      // ponytail: a chunked body past the cap ends the loop, which resets the box's connection before the 403 lands.
      for await (const chunk of req as AsyncIterable<Buffer>) {
        if ((size += chunk.length) > BODY_MAX) return deny('the body is over 32 MiB');
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
      let parsed: unknown;
      try {
        parsed = JSON.parse(body.toString('utf8'));
      } catch {
        return deny('the body is not JSON');
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return deny('the body is not a JSON object');
      const fields = parsed as Record<string, unknown>;
      if (route.models) {
        const named = fields.model;
        if (typeof named !== 'string') return deny('the body names no model');
        model = shown(named);
        if (!route.models.includes(named)) return deny(`model ${shown(named)} is not approved`);
        // OpenRouter also takes fallback models; each must be approved too.
        const approved = route.models;
        const fallbacks = fields.models;
        if (fallbacks !== undefined) {
          if (!Array.isArray(fallbacks) || !fallbacks.every((m) => typeof m === 'string')) return deny('the body\'s models is not a list of names');
          if (fallbacks.length > FALLBACKS_MAX) return deny(`the body's models lists more than ${FALLBACKS_MAX} names`);
          const off = fallbacks.find((m: string) => !approved.includes(m));
          if (off !== undefined) return deny(`model ${shown(off)} is not approved`);
          fallbackNames = [...new Set(fallbacks)];
        }
      }
      if (route.forbid) {
        const { keys, tools: prefixes } = route.forbid;
        const key = keys.find((k) => Object.hasOwn(fields, k));
        if (key !== undefined) return deny(`${key} is not allowed through this proxy`);
        const tools = fields.tools ?? [];
        if (!Array.isArray(tools)) return deny('the body\'s tools is not a list');
        const type = tools.map((t) => (t as { type?: unknown } | null)?.type).find((t) => typeof t === 'string' && prefixes.some((p) => t.startsWith(p)));
        if (type !== undefined) return deny(`tool ${type} is not allowed through this proxy`);
      }
      if (prices) {
        const named = fields.model;
        if (typeof named !== 'string') return deny('the body names no model');
        model = shown(named);
        if (!priceOf(prices, named)) return deny(`model ${shown(named)} has no price`);
        priced = named;
        if (fields.stream !== undefined && typeof fields.stream !== 'boolean') return deny("the body's stream is not true or false");
        if (route.models && fields.stream === true) {
          // OpenRouter sends a stream's usage only when asked; without it the call is not counted.
          const so = fields.stream_options;
          fields.stream_options = { ...(typeof so === 'object' && so !== null && !Array.isArray(so) ? so : {}), include_usage: true };
        }
        body = Buffer.from(JSON.stringify(fields));
      }
    }

    // Again: spent() may have come while the body was still arriving.
    if (prices && budgetSpent) return spentRefusal();
    const headers = without(req.headers, [...HOP, ...BOX_KEYS, 'host']);
    headers.host = host;
    headers.authorization = `Bearer ${secret}`;
    if (body) headers['content-length'] = body.length;
    if (prices) headers['accept-encoding'] = 'identity'; // the tap reads plain bytes
    const out = d.request({ hostname: upstream.hostname, port: Number(upstream.port) || 443, method, path: target, headers });
    // A dial that does not connect, and an answer that stalls, end the call: a stalled one would hold its metered slot for good.
    out.setTimeout(d.idleMs, () => out.destroy());
    const dial = setTimeout(() => out.destroy(), d.connectMs);
    out.once('socket', (s) => (s.connecting ? s.once('connect', () => clearTimeout(dial)) : clearTimeout(dial)));
    out.once('close', () => clearTimeout(dial));
    relay(
      out,
      res,
      (up) => {
        res.writeHead(up.statusCode ?? 502, without(up.headers, HOP));
        called(up.statusCode ?? 502);
        if (prices && priced !== undefined && up.statusCode! >= 200 && up.statusCode! < 300) {
          // A second reader beside the pipe: it counts the usage the answer carries and never changes a byte.
          const reader = usageOf();
          const sent = priced;
          let booked = false;
          // Uncut once the answer's end has passed through the reader; cut when the call closes first (the box left, or
          // backpressure still held the end back), so a short count is never booked as whole.
          const book = (cut: boolean) => {
            if (booked) return;
            booked = true;
            const u = reader.result();
            // The answer's own model when the table has it. Else the dearest of the models the body named: OpenRouter may
            // have fallen back to any of them, and a box must not get a paid model counted at a free one's price.
            const own = u?.model ? priceOf(prices, u.model) : undefined;
            const named = [sent, ...fallbackNames].flatMap((m) => priceOf(prices, m) ?? []);
            const price = own ?? (u ? named.sort((a, b) => usdOf(u, b) - usdOf(u, a))[0] : undefined);
            // OpenRouter's own charge when its answer says: the table holds the price at approval, and the provider OpenRouter picked may cost more.
            const charged = route.models ? u?.cost : undefined;
            emit({
              kind: 'spend', run: run!, host, path, 'gen_ai.request.model': model!,
              'gen_ai.usage.input_tokens': u?.input ?? 0, 'gen_ai.usage.output_tokens': u?.output ?? 0, cacheRead: u?.cacheRead ?? 0, cacheWrite: u?.cacheWrite ?? 0,
              usd: charged ?? (u && price ? usdOf(u, price) : 0),
              ...(cut && { cut: true as const }),
            });
          };
          up.on('data', (c: Buffer) => reader.push(c));
          up.on('end', () => book(false));
          up.on('close', () => book(true));
          res.on('close', () => book(true));
        }
      },
      () => (answer(res, 502, `${host} did not answer`), called(502)),
    );
    req.on('error', () => out.destroy());
    if (body) out.end(body);
    else req.pipe(out);
  }

  const routeServers = config.routes.map((route) => {
    const upstream = new URL(route.upstream);
    // A handler that throws must not take the proxy down: its request just ends.
    return http.createServer((req, res) => void onRoute(route, upstream, req, res).catch(() => res.destroy()));
  });

  // Inbound: this machine reaches a server in a box of this run, by the box's name and port.
  async function onInbound(req: http.IncomingMessage, res: http.ServerResponse) {
    const token = env.LAMPROOM_PROXY_TOKEN;
    if (!token || !sameSecret(req.headers['x-lamproom-token'], token)) {
      emit({ kind: 'inbound', reason: 'the inbound token is wrong' });
      return answer(res, 403, 'the inbound token is wrong');
    }
    // A box's name has no dot: the proxy, joined to bridge, would resolve an outside name too.
    const box = /^([\w-]+):(\d{1,5})$/.exec(String(req.headers['x-lamproom-box'] ?? ''));
    const port = Number(box?.[2]);
    if (!box || !config.boxPrefix || !box[1].startsWith(config.boxPrefix) || port < 1 || port > 65535) return answer(res, 403, 'not a box of this run');
    const name = box[1];
    let ip: string;
    try {
      ip = await d.lookup(name); // boxes are internal, so no address check
    } catch {
      return answer(res, 502, `${name} does not resolve`);
    }
    const headers = { ...req.headers };
    delete headers['x-lamproom-token'];
    delete headers['x-lamproom-box'];
    const out = http.request({ host: ip, port, method: req.method, path: req.url, headers });
    relay(out, res, (up) => res.writeHead(up.statusCode ?? 502, up.headers), () => answer(res, 502, `${name}:${port} did not answer`));
    req.on('error', () => out.destroy());
    req.pipe(out);
  }
  const inbound = http.createServer((req, res) => void onInbound(req, res).catch(() => res.destroy()));

  // Forwards: a box reaches a port on this machine at the same number on the proxy.
  const own = new Set([config.connectPort, config.inboundPort, ...config.routes.map((r) => r.port)]);
  const forwards = new Map<number, { server: net.Server; sockets: Set<Socket>; at: number; ready: Promise<void> }>();
  /** The closes under way, by the port they free: until one is done, its port is still bound. */
  const closing = new Map<number, Promise<void>>();
  const forward = async (port: number, at = port) => {
    if (own.has(at)) throw new Error(`egress proxy: ${at} is its own port`);
    const known = forwards.get(port);
    if (known) return known.ready;
    const sockets = new Set<Socket>();
    const server = net.createServer({ allowHalfOpen: true }, (s) => join(s, net.connect({ port, host: config.forwardHost, allowHalfOpen: true }), sockets, open));
    // Recorded before the first await, so an unforward read next finds it and closes it. It listens once a close of the
    // same port (an unforward read just before) is done: listening sooner fails with the port still bound.
    const f = { server, sockets, at, ready: (closing.get(at) ?? Promise.resolve()).then(() => listenOn(server, at, config.listenHost)) };
    forwards.set(port, f);
    try {
      await f.ready;
    } catch (e) {
      if (forwards.get(port) === f) forwards.delete(port);
      throw e;
    }
  };
  const unforward = async (port: number) => {
    const f = forwards.get(port);
    if (!f) return;
    forwards.delete(port);
    const done = f.ready.catch(() => {}).then(async () => {
      for (const s of f.sockets) s.destroy();
      await closeServer(f.server);
    });
    closing.set(f.at, done);
    await done;
    if (closing.get(f.at) === done) closing.delete(f.at);
  };

  const proxy: Proxy = {
    allow: (hosts) => void egress.push(...hosts),
    disallow: (hosts) => {
      for (const h of hosts) {
        const i = egress.lastIndexOf(h);
        if (i >= 0) egress.splice(i, 1);
      }
    },
    key: (key) => {
      if (tagKey) throw new Error('the tag key is already set');
      tagKey = key;
    },
    spent: () => void (budgetSpent = true),
    end: (run) => void ended.add(run),
    forward,
    unforward,
    close: async () => {
      for (const s of open) s.destroy();
      await Promise.all([...[server, inbound, ...routeServers].map(closeServer), ...[...forwards.keys()].map(unforward)]);
    },
  };
  try {
    await listenOn(server, config.connectPort, config.listenHost);
    await listenOn(inbound, config.inboundPort);
    for (const [i, route] of config.routes.entries()) await listenOn(routeServers[i], route.port, config.listenHost);
    for (const port of config.forwards) await forward(port);
  } catch (e) {
    await proxy.close();
    throw e;
  }
  emit({ kind: 'ready' });
  return proxy;
}
