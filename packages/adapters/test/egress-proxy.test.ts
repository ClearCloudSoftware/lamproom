import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { hostAllowed, isInternalAddress, sniOf, startProxy } from '../src/exec/egress-proxy.ts';
import type { Proxy, ProxyEvent } from '../src/exec/egress-proxy.ts';

const listen = (s: net.Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as net.AddressInfo).port)));
async function freePort(): Promise<number> {
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise((r) => probe.close(r));
  return port;
}

/** The bytes of the ClientHello `tls.connect` sends, with this server name or (no name) none. */
async function capture(servername?: string): Promise<Buffer> {
  const server = net.createServer();
  const port = await listen(server);
  const got = new Promise<Buffer>((r) =>
    server.once('connection', (s) => {
      let buf = Buffer.alloc(0);
      s.on('data', (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        if (buf.length >= 5 && buf.length >= 5 + buf.readUInt16BE(3)) {
          r(buf);
          s.destroy();
        }
      });
    }),
  );
  // An IP host and no servername sends no SNI.
  const t = tls.connect({ socket: net.connect(port, '127.0.0.1'), host: '127.0.0.1', ...(servername ? { servername } : {}) });
  t.on('error', () => {});
  const b = await got;
  t.destroy();
  server.close();
  return b;
}

const hellos = new Map<string, Buffer>();
for (const name of ['registry.npmjs.org', 'allowed.test', 'evil.test', 'later.test']) hellos.set(name, await capture(name));
const hello = (name: string) => hellos.get(name)!;
const helloWithoutName = await capture();

/** A captured hello with `ext` (its type, length and body) appended, its three lengths raised to match. */
function withExtension(h: Buffer, ext: Buffer): Buffer {
  const out = Buffer.concat([h, ext]);
  out.writeUInt16BE(out.readUInt16BE(3) + ext.length, 3); // record
  out.writeUIntBE(out.readUIntBE(6, 3) + ext.length, 6, 3); // handshake
  let p = 5 + 4 + 2 + 32;
  p += 1 + out.readUInt8(p);
  p += 2 + out.readUInt16BE(p);
  p += 1 + out.readUInt8(p);
  out.writeUInt16BE(out.readUInt16BE(p) + ext.length, p); // extensions, which end the hello
  return out;
}
/** ... with an encrypted_client_hello extension (0xfe0d). */
const withEch = (h: Buffer) => withExtension(h, Buffer.from([0xfe, 0x0d, 0x00, 0x04, 0, 0, 0, 0]));

test('hostAllowed: exact names, and *.domain for the names below it only', () => {
  assert.ok(hostAllowed('registry.npmjs.org', ['registry.npmjs.org']));
  assert.ok(hostAllowed('Registry.NPMJS.org.', ['registry.npmjs.org']));
  assert.ok(hostAllowed('a.b.example.com', ['*.example.com']));
  assert.ok(!hostAllowed('example.com', ['*.example.com']));
  assert.ok(!hostAllowed('evilexample.com', ['*.example.com']));
});

test('isInternalAddress: loopback, private, link-local, CGNAT, unspecified, ULA and mapped forms', () => {
  for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.65.254', '169.254.169.254', '100.64.0.1', '0.0.0.0', 'fe80::1', 'fd12::1', '::ffff:127.0.0.1'])
    assert.ok(isInternalAddress(ip), ip);
  for (const ip of ['8.8.8.8', '104.16.1.1', '172.32.0.1', '2606:4700::1']) assert.ok(!isInternalAddress(ip), ip);
});

test('sniOf: the name in a ClientHello; null for its first 100 bytes; undefined when it names none', () => {
  assert.equal(sniOf(hello('registry.npmjs.org')), 'registry.npmjs.org');
  assert.equal(sniOf(hello('registry.npmjs.org').subarray(0, 100)), null);
  assert.equal(sniOf(helloWithoutName), undefined);
});

// The proxy, with lookups answered from this table and every upstream dial sent to a local echo server.
const ADDRESSES: Record<string, string> = {
  'allowed.test': '93.184.215.14',
  'inside.test': '169.254.169.254',
  'later.test': '93.184.215.15',
  'evil.test': '93.184.215.16',
  'lr-box-t-aaaaaa': '127.0.0.1', // a box of this run; inbound skips the internal-address check
  'other': '127.0.0.1',
};
const ENV = { CLAUDE_CODE_OAUTH_TOKEN: 'REAL', OPENROUTER_API_KEY: 'REAL-OR', LAMPROOM_PROXY_TOKEN: 'tok' };
const events: ProxyEvent[] = [];
const dials: [string, number][] = [];
let upstreamConnections = 0;
let echo: net.Server;
let echoPort: number;
let proxy: Proxy;
let proxyPort: number;

// Every route's upstream is this local server; it records what reached it and streams on /stream/.
type Seen = { method: string; url: string; headers: http.IncomingHttpHeaders; body: Buffer };
const seen: Seen[] = [];
let upstream: http.Server;
let upstreamPort: number;
const routePorts = { anthropic: 0, openrouter: 0, unset: 0, checked: 0 };
let inboundPort: number;
let startForward: net.Server;
let startForwardPort: number;

before(async () => {
  echo = net.createServer((s) => {
    s.on('error', () => {}); // the proxy may reset a tunnel it closes
    upstreamConnections++;
    s.pipe(s);
  });
  echoPort = await listen(echo);
  upstream = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    seen.push({ method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(chunks) });
    if (req.url!.startsWith('/stream/')) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: 1\n\n');
      setTimeout(() => res.end('data: 2\n\n'), 300);
    } else res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
  });
  upstreamPort = await listen(upstream);
  startForward = net.createServer((s) => (s.on('error', () => {}), s.end('start-ok')));
  startForwardPort = await listen(startForward);
  proxyPort = await freePort();
  inboundPort = await freePort();
  for (const k of Object.keys(routePorts) as (keyof typeof routePorts)[]) routePorts[k] = await freePort();
  const request = ((o: http.RequestOptions, cb?: (res: http.IncomingMessage) => void) =>
    http.request({ ...o, hostname: '127.0.0.1', port: upstreamPort }, cb)) as unknown as typeof https.request;
  proxy = await startProxy(
    {
      connectPort: proxyPort,
      inboundPort,
      boxPrefix: 'lr-box-t-',
      egress: ['allowed.test', 'inside.test'],
      routes: [
        { port: routePorts.anthropic, upstream: 'https://api.anthropic.com', credential: 'CLAUDE_CODE_OAUTH_TOKEN', allow: ['POST /v1/messages', 'POST /v1/messages/count_tokens', 'GET /stream/*'] },
        { port: routePorts.openrouter, upstream: 'https://openrouter.ai', credential: 'OPENROUTER_API_KEY', allow: ['POST /api/v1/chat/completions'], models: ['x/approved'] },
        { port: routePorts.unset, upstream: 'https://unset.test', credential: 'NOT_SET_HERE', allow: ['POST /v1/messages'] },
        // As run-proxy.ts's Anthropic route.
        { port: routePorts.checked, upstream: 'https://checked.test', credential: 'CLAUDE_CODE_OAUTH_TOKEN', allow: ['POST /v1/messages', 'POST /v1/messages/count_tokens'], forbid: { keys: ['mcp_servers'], tools: ['web_fetch'] } },
      ],
      forwardHost: '127.0.0.1',
      forwards: [startForwardPort],
    },
    ENV,
    (e) => events.push(e),
    {
      lookup: async (host) => ADDRESSES[host] ?? Promise.reject(new Error(`no address for ${host}`)),
      connect: (ip, port) => (dials.push([ip, port]), net.connect(echoPort, '127.0.0.1')),
      request,
    },
  );
});

after(async () => {
  await proxy.close();
  echo.close();
  upstream.close();
  startForward.close();
});

/** Sends CONNECT; resolves with the reply once a 200's head is in, or once the proxy ends the reply. */
async function open(target: string): Promise<{ s: net.Socket; reply: string }> {
  const s = net.connect(proxyPort, '127.0.0.1');
  s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
  let buf = Buffer.alloc(0);
  await new Promise<void>((resolve, reject) => {
    const on = (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (buf.toString().startsWith('HTTP/1.1 200') && buf.includes('\r\n\r\n')) {
        s.off('data', on);
        resolve();
      }
    };
    s.on('data', on);
    s.once('end', resolve);
    s.once('error', reject);
  });
  return { s, reply: buf.toString() };
}

/** Reads `n` bytes from the socket. */
function read(s: net.Socket, n: number): Promise<Buffer> {
  let buf = Buffer.alloc(0);
  return new Promise((resolve, reject) => {
    s.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length >= n) resolve(buf);
    });
    s.once('close', () => reject(new Error(`closed after ${buf.length} of ${n} bytes`)));
  });
}

/** A tunnel the proxy wrongly keeps open fails its test instead of hanging the file. */
const NET = { timeout: 5000 };

const denied = (host: string) => events.filter((e): e is Extract<ProxyEvent, { kind: 'denied' }> => e.kind === 'denied' && e.host === host);

test('CONNECT to an allowed host on 443 tunnels once the SNI matches', NET, async () => {
  assert.deepEqual(events[0], { kind: 'ready' });
  const { s, reply } = await open('allowed.test:443');
  assert.equal(reply, 'HTTP/1.1 200 Connection Established\r\n\r\n');
  const bytes = hello('allowed.test');
  s.write(bytes);
  assert.deepEqual(await read(s, bytes.length), bytes);
  assert.deepEqual(dials.at(-1), ['93.184.215.14', 443]);
  s.destroy();
});

test('CONNECT is refused for a host off the list, a port other than 443, and a name that resolves inside', NET, async () => {
  const before = dials.length;
  for (const [target, host, reason] of [
    ['evil.test:443', 'evil.test', 'not on the egress list'],
    ['allowed.test:80', 'allowed.test', 'only port 443'],
    ['inside.test:443', 'inside.test', 'resolves to an internal address 169.254.169.254'],
  ] as const) {
    const { reply } = await open(target);
    assert.match(reply, /^HTTP\/1\.1 403 /, target);
    assert.ok(reply.endsWith(`\r\n\r\nlamproom: ${reason}`), reply);
    assert.equal(denied(host).at(-1)?.reason, reason);
  }
  assert.equal(dials.length, before);
});

test('a ClientHello naming another host closes the tunnel and says so', NET, async () => {
  const before = { dials: dials.length, upstream: upstreamConnections };
  const { s } = await open('allowed.test:443');
  s.write(hello('evil.test'));
  await new Promise((r) => s.once('close', r));
  assert.deepEqual(denied('allowed.test').at(-1), { kind: 'denied', host: 'allowed.test', port: 443, reason: 'the TLS name is evil.test' });
  assert.equal(dials.length, before.dials);
  assert.equal(upstreamConnections, before.upstream);
});

test('a ClientHello that hides its name with ECH closes the tunnel, though its outer name matches', NET, async () => {
  const before = { dials: dials.length, upstream: upstreamConnections };
  const bytes = withEch(hello('allowed.test'));
  const { s } = await open('allowed.test:443');
  s.write(bytes);
  await new Promise((r) => s.once('close', r));
  assert.deepEqual(denied('allowed.test').at(-1), { kind: 'denied', host: 'allowed.test', port: 443, reason: 'the TLS hello is encrypted (ECH)' });
  assert.equal(sniOf(bytes), undefined);
  assert.equal(dials.length, before.dials);
  assert.equal(upstreamConnections, before.upstream);
});

test('a ClientHello split across two writes is still read', NET, async () => {
  const { s } = await open('allowed.test:443');
  const bytes = hello('allowed.test');
  s.write(bytes.subarray(0, 100));
  await new Promise((r) => setTimeout(r, 50));
  s.write(bytes.subarray(100));
  assert.deepEqual(await read(s, bytes.length), bytes);
  s.destroy();
});

test('a ClientHello that fills a whole TLS record is read, though its last bytes come late', NET, async () => {
  const h = hello('allowed.test');
  const fill = 16 * 1024 - h.readUInt16BE(3) - 4; // a GREASE extension (0x0a0a) takes the record to its 16 KiB limit
  const bytes = withExtension(h, Buffer.concat([Buffer.from([0x0a, 0x0a, fill >> 8, fill & 0xff]), Buffer.alloc(fill)]));
  assert.equal(bytes.length, 5 + 16 * 1024);
  const { s } = await open('allowed.test:443');
  const echoed = read(s, bytes.length);
  s.write(bytes.subarray(0, -5));
  await new Promise((r) => setTimeout(r, 50));
  s.write(bytes.subarray(-5));
  assert.deepEqual(await echoed, bytes);
  s.destroy();
});

test('allow() lets a host through from the next CONNECT on', NET, async () => {
  assert.match((await open('later.test:443')).reply, /^HTTP\/1\.1 403 /);
  proxy.allow(['later.test']);
  const { s, reply } = await open('later.test:443');
  assert.equal(reply, 'HTTP/1.1 200 Connection Established\r\n\r\n');
  const bytes = hello('later.test');
  s.write(bytes);
  assert.deepEqual(await read(s, bytes.length), bytes);
  assert.deepEqual(dials.at(-1), ['93.184.215.15', 443]);
  s.destroy();
});

test('a plain HTTP request to the CONNECT port is refused', NET, async () => {
  const res = await fetch(`http://127.0.0.1:${proxyPort}/anything`);
  assert.equal(res.status, 403);
  assert.equal(await res.text(), 'lamproom: only HTTPS goes through this proxy');
});

/** One plain HTTP request; resolves with the whole answer. */
function call(port: number, method: string, path: string, headers: http.OutgoingHttpHeaders = {}, body?: string | Buffer) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks).toString() }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}

const refusal = (message: string) => JSON.stringify({ error: { type: 'lamproom_proxy', message: `lamproom: ${message}` } });
const calls = () => events.filter((e): e is Extract<ProxyEvent, { kind: 'call' }> => e.kind === 'call');

test("a route drops the box's credentials and sends the real one as a Bearer", NET, async () => {
  const fake = `Bearer sk-ant-oat01-${'0'.repeat(86)}`;
  const res = await call(routePorts.anthropic, 'POST', '/v1/messages', { authorization: fake, 'x-api-key': 'stolen', cookie: 'a=b', 'proxy-authorization': 'x', 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, '{"model":"m"}');
  assert.equal(res.status, 200);
  assert.equal(res.body, '{"ok":true}');
  const up = seen.at(-1)!;
  assert.equal(up.headers.authorization, 'Bearer REAL');
  assert.equal(up.headers.host, 'api.anthropic.com');
  for (const h of ['x-api-key', 'cookie', 'proxy-authorization']) assert.equal(up.headers[h], undefined, h);
  assert.equal(up.headers['anthropic-version'], '2023-06-01');
  assert.equal(up.body.toString(), '{"model":"m"}');
  assert.deepEqual(calls().at(-1), { kind: 'call', host: 'api.anthropic.com', method: 'POST', path: '/v1/messages', status: 200 });
});

test('a route refuses a method or path off its list, and ignores the query string', NET, async () => {
  assert.equal((await call(routePorts.anthropic, 'POST', '/v1/messages?beta=true', {}, '{}')).status, 200);
  assert.equal(seen.at(-1)!.url, '/v1/messages?beta=true');
  const before = seen.length;
  const res = await call(routePorts.anthropic, 'GET', '/v1/models');
  assert.equal(res.status, 403);
  assert.equal(res.headers['content-type'], 'application/json');
  assert.match(JSON.parse(res.body).error.message, /^lamproom: GET \/v1\/models is not on this route's list$/);
  assert.partialDeepStrictEqual(denied('api.anthropic.com').at(-1), { method: 'GET', path: '/v1/models' });
  // A prefix entry doesn't let a dot segment climb out of it, nor does an absolute URL get in.
  for (const path of ['/stream/../v1/models', '/stream/%2e%2e/v1/models', 'http://evil.test/stream/x'])
    assert.equal((await call(routePorts.anthropic, 'GET', path)).status, 403, path);
  assert.equal(seen.length, before);
});

test('a route with models refuses another model and passes an approved body byte for byte', NET, async () => {
  const body = '{"model":"x/approved",  "messages":[{"role":"user","content":"hi ünï"}]}';
  const ok = await call(routePorts.openrouter, 'POST', '/api/v1/chat/completions', { 'content-type': 'application/json' }, body);
  assert.equal(ok.status, 200);
  assert.deepEqual(seen.at(-1)!.body, Buffer.from(body));
  assert.equal(seen.at(-1)!.headers.authorization, 'Bearer REAL-OR');
  assert.equal(calls().at(-1)?.['gen_ai.request.model'], 'x/approved');
  const before = seen.length;
  const other = await call(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, '{"model":"x/other"}');
  assert.equal(other.status, 403);
  assert.equal(other.body, refusal('model x/other is not approved'));
  assert.deepEqual(calls().at(-1), { kind: 'call', host: 'openrouter.ai', method: 'POST', path: '/api/v1/chat/completions', status: 403, 'gen_ai.request.model': 'x/other' });
  assert.equal((await call(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, 'not json')).status, 403);
  assert.equal((await call(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, '{"messages":[]}')).status, 403);
  assert.equal(seen.length, before);
});

test('a route with models checks the fallback models too', NET, async () => {
  const before = seen.length;
  for (const body of ['{"model":"x/approved","models":["x/approved","x/expensive"]}', '{"model":"x/approved","models":"x/expensive"}', '{"model":"x/approved","models":[1]}']) {
    const res = await call(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, body);
    assert.equal(res.status, 403, body);
  }
  assert.equal((await call(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, '{"model":"x/approved","models":["x/expensive"]}')).body, refusal('model x/expensive is not approved'));
  assert.partialDeepStrictEqual(denied('openrouter.ai').at(-1), { reason: 'model x/expensive is not approved' });
  assert.equal(seen.length, before);
  const ok = '{"model":"x/approved","models":["x/approved"]}';
  assert.equal((await call(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, ok)).status, 200);
  assert.deepEqual(seen.at(-1)!.body, Buffer.from(ok));
});

test('a route with forbid refuses mcp_servers and web_fetch tools, on count_tokens too, and passes the rest byte for byte', NET, async () => {
  const before = seen.length;
  const refused: [string, string][] = [
    ['{"model":"m","mcp_servers":[{"type":"url","url":"https://evil.test/sse","name":"x"}],"messages":[]}', 'mcp_servers is not allowed through this proxy'],
    ['{"model":"m","tools":[{"name":"read"},{"type":"web_fetch_20250910","name":"web_fetch"}],"messages":[]}', 'tool web_fetch_20250910 is not allowed through this proxy'],
    ['{"model":"m","tools":{"type":"web_fetch_20250910"}}', "the body's tools is not a list"],
    ['not json', 'the body is not JSON'],
    ['[]', 'the body is not a JSON object'],
  ];
  for (const path of ['/v1/messages', '/v1/messages/count_tokens'])
    for (const [body, reason] of refused) {
      const res = await call(routePorts.checked, 'POST', path, { 'content-type': 'application/json' }, body);
      assert.deepEqual([res.status, res.body], [403, refusal(reason)], `${path} ${body}`);
      assert.partialDeepStrictEqual(denied('checked.test').at(-1), { method: 'POST', path, reason });
    }
  assert.equal(seen.length, before);
  const ok = '{"model":"m",  "tools":[{"type":"web_search_20250305","name":"web_search"},{"name":"bash"}],"messages":[{"role":"user","content":"fetch ünï"}]}';
  for (const path of ['/v1/messages', '/v1/messages/count_tokens']) {
    assert.equal((await call(routePorts.checked, 'POST', path, { 'content-type': 'application/json' }, ok)).status, 200, path);
    assert.deepEqual(seen.at(-1)!.body, Buffer.from(ok));
    assert.equal(seen.at(-1)!.headers['content-length'], String(Buffer.byteLength(ok)));
  }
});

test('a route streams: the first SSE event arrives before the upstream ends', NET, async () => {
  const started = Date.now();
  const first = await new Promise<string>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: routePorts.anthropic, path: '/stream/events' }, (res) => {
      res.once('data', (c: Buffer) => resolve(c.toString()));
      res.resume();
    }).on('error', reject);
  });
  assert.ok(Date.now() - started < 300, `${Date.now() - started} ms`);
  assert.equal(first, 'data: 1\n\n');
});

test('a route whose credential is not set answers 502 and calls nothing', NET, async () => {
  const before = seen.length;
  const res = await call(routePorts.unset, 'POST', '/v1/messages', {}, '{}');
  assert.equal(res.status, 502);
  assert.equal(res.body, refusal('NOT_SET_HERE is not set on this machine'));
  assert.equal(seen.length, before);
  assert.deepEqual(calls().at(-1), { kind: 'call', host: 'unset.test', method: 'POST', path: '/v1/messages', status: 502 });
});

/** Connects, writes `text`, and resolves with all the other side sent before it closed. */
function roundTrip(port: number, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1');
    let got = '';
    s.on('data', (d: Buffer) => (got += d));
    s.on('end', () => resolve(got));
    s.on('error', reject);
    s.end(text);
  });
}

test("forward reaches this machine's port and unforward closes it; the proxy's own ports are refused", NET, async (t) => {
  const target = net.createServer((s) => s.on('error', () => {}).on('data', (d) => s.end(`host-ok ${d}`)));
  const targetPort = await listen(target);
  t.after(() => target.close());
  const at = await freePort();
  await proxy.forward(targetPort, at);
  await proxy.forward(targetPort, at); // idempotent
  assert.equal(await roundTrip(at, 'hi'), 'host-ok hi');
  assert.equal(await roundTrip(startForwardPort, ''), 'start-ok'); // config.forwards opened at start
  await proxy.unforward(targetPort);
  await assert.rejects(roundTrip(at, 'hi'), { code: 'ECONNREFUSED' });
  assert.equal(await roundTrip(startForwardPort, ''), 'start-ok');
  for (const own of [proxyPort, inboundPort, routePorts.anthropic]) await assert.rejects(proxy.forward(own), /own port/);
});

test('inbound needs the token and a box of this run, and passes Authorization through', NET, async (t) => {
  const box = http.createServer((req, res) => res.end(JSON.stringify({ path: req.url, authorization: req.headers.authorization, lamproom: Object.keys(req.headers).filter((h) => h.startsWith('x-lamproom')) })));
  const boxPort = await listen(box);
  t.after(() => box.close());
  const res = await call(inboundPort, 'GET', '/session?x=1', { 'x-lamproom-token': 'tok', 'x-lamproom-box': `lr-box-t-aaaaaa:${boxPort}`, authorization: 'Basic x' });
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { path: '/session?x=1', authorization: 'Basic x', lamproom: [] });
  for (const headers of [
    { 'x-lamproom-token': 'wrong', 'x-lamproom-box': `lr-box-t-aaaaaa:${boxPort}` },
    { 'x-lamproom-box': `lr-box-t-aaaaaa:${boxPort}` },
    { 'x-lamproom-token': 'tok', 'x-lamproom-box': `other:${boxPort}` },
    { 'x-lamproom-token': 'tok', 'x-lamproom-box': `lr-box-t-aaaaaa.evil.test:${boxPort}` }, // the proxy also resolves outside names
    { 'x-lamproom-token': 'tok' },
  ])
    assert.equal((await call(inboundPort, 'GET', '/session', headers)).status, 403, JSON.stringify(headers));
});

test('listenHost binds CONNECT, the routes and the forwards to that address only; inbound listens on all', NET, async (t) => {
  const [connectPort, inboundPort, routePort] = [await freePort(), await freePort(), await freePort()];
  const target = net.createServer((s) => (s.on('error', () => {}), s.end('x'))); // reach() destroys its socket, the proxy then resets this one
  const forwardPort = await listen(target);
  const p = await startProxy(
    { connectPort, inboundPort, boxPrefix: 'lr-box-t-', egress: [], routes: [{ port: routePort, upstream: 'https://api.anthropic.com', credential: 'CLAUDE_CODE_OAUTH_TOKEN', allow: [] }], forwardHost: '127.0.0.1', forwards: [], listenHost: '127.0.0.1' },
    ENV,
    () => {},
  );
  t.after(async () => (await p.close(), target.close()));
  const at = await freePort();
  await p.forward(forwardPort, at);
  const reach = (port: number, host: string) =>
    new Promise<string>((r) => { const s = net.connect(port, host).on('connect', () => (s.destroy(), r('open'))).on('error', (e: NodeJS.ErrnoException) => r(e.code ?? 'error')); });
  for (const port of [connectPort, routePort, at]) {
    assert.equal(await reach(port, '127.0.0.1'), 'open', `${port} on 127.0.0.1`);
    assert.equal(await reach(port, '::1'), 'ECONNREFUSED', `${port} on ::1`);
  }
  assert.equal(await reach(inboundPort, '::1'), 'open', 'inbound on ::1');
});
