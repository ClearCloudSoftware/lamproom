import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { gzipSync } from 'node:zlib';
import { hostAllowed, isInternalAddress, sniOf, startProxy, tagOf } from '../src/exec/egress-proxy.ts';
import type { Proxy, ProxyDeps, ProxyEvent } from '../src/exec/egress-proxy.ts';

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
  'later2.test': '93.184.215.17',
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
const routePorts = { anthropic: 0, openrouter: 0, unset: 0, checked: 0, claude: 0, forbidOnly: 0 };
/** The answers /hold has begun and not ended; a test ends them. */
const held: http.ServerResponse[] = [];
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
    if (req.url === '/hold') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ type: 'message_start', message: { model: 'claude-hold', usage: { input_tokens: 7, output_tokens: 1 } } })}\n\n`);
      held.push(res);
    } else if (req.url === '/drop') req.socket.destroy();
    else if (req.url === '/fail') res.writeHead(500, { 'content-type': 'application/json' }).end('{"usage":{"input_tokens":9,"output_tokens":9}}');
    else if (req.url === '/anthropic') {
      // split in the middle of a line, as the network may
      const text = `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { model: 'claude-sonnet-x-20260101', usage: { input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 1 } } })}\n\nevent: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 50 } })}\n\n`;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(text.slice(0, 90));
      setTimeout(() => res.end(text.slice(90)), 20);
    } else if (req.url === '/openai') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(`data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: ${JSON.stringify({ model: 'x/other-model', choices: [], usage: { prompt_tokens: 1000, completion_tokens: 500 } })}\n\ndata: [DONE]\n\n`);
    } else if (req.url === '/openai-cost') {
      // OpenRouter's usage accounting: its own charge rides in usage.cost
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(`data: ${JSON.stringify({ model: 'x/approved', choices: [], usage: { prompt_tokens: 1000, completion_tokens: 500, cost: 0.0123, cost_details: { upstream_inference_cost: null } } })}\n\ndata: [DONE]\n\n`);
    } else if (req.url === '/anthropic-cost') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ model: 'claude-sonnet-x', usage: { input_tokens: 100, output_tokens: 50, cost: 99 } }));
    } else if (req.url!.startsWith('/stream/')) {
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
        { port: routePorts.openrouter, upstream: 'https://openrouter.ai', credential: 'OPENROUTER_API_KEY', allow: ['POST /api/v1/chat/completions', 'POST /openai', 'POST /openai-cost'], models: ['x/approved', 'x/cheap', 'x/dear'], prices: { ids: { 'x/approved': { in: 1, out: 2 }, 'x/cheap': { in: 0, out: 0 }, 'x/dear': { in: 10, out: 20 } } } },
        { port: routePorts.unset, upstream: 'https://unset.test', credential: 'NOT_SET_HERE', allow: ['POST /v1/messages'] },
        // As run-proxy.ts's Anthropic route.
        { port: routePorts.checked, upstream: 'https://checked.test', credential: 'CLAUDE_CODE_OAUTH_TOKEN', allow: ['POST /v1/messages', 'POST /v1/messages/count_tokens'], forbid: { keys: ['mcp_servers'], tools: ['web_fetch'] }, prices: { ids: { m: { in: 1, out: 2 } } } },
        // As run-proxy.ts's Anthropic route (CLAUDE_PRICES), here priced by family only.
        { port: routePorts.claude, upstream: 'https://claude.test', credential: 'CLAUDE_CODE_OAUTH_TOKEN', allow: ['POST /anthropic', 'POST /hold', 'POST /drop', 'POST /fail', 'POST /anthropic-cost'], prices: { families: [['claude-sonnet', { in: 3, out: 15 }], ['claude-hold', { in: 1, out: 1 }]] } },
        // A route that checks bodies but does not meter: nothing in run-proxy.ts makes one, so its body goes on as the box sent it.
        { port: routePorts.forbidOnly, upstream: 'https://forbid.test', credential: 'CLAUDE_CODE_OAUTH_TOKEN', allow: ['POST /v1/messages'], forbid: { keys: ['mcp_servers'], tools: [] } },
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
  proxy.key(KEY);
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

test('a tunnel that closes logs its host and the bytes it carried each way; a refused one logs no tunnel', NET, async () => {
  // the bytes tell this tunnel from an earlier test's, which may close meanwhile
  const bytes = Buffer.concat([hello('allowed.test'), Buffer.from('more')]);
  const mine = () => events.filter((e) => e.kind === 'tunnel' && e.sent === bytes.length);
  const { s } = await open('allowed.test:443');
  s.write(bytes);
  await read(s, bytes.length); // the echo sends each byte back
  s.destroy();
  await until(() => mine().length === 1);
  assert.deepEqual(mine()[0], { kind: 'tunnel', host: 'allowed.test', sent: bytes.length, received: bytes.length });
  const refused = await open('evil.test:443');
  refused.s.destroy();
  assert.ok(!events.some((e) => e.kind === 'tunnel' && e.host === 'evil.test'));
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

test('disallow() takes an allow back from the next CONNECT on; of a host allowed twice, only the last entry goes', NET, async () => {
  const reply = async (target: string) => {
    const { s, reply } = await open(target);
    s.destroy();
    return reply;
  };
  proxy.allow(['later2.test']);
  assert.equal(await reply('later2.test:443'), 'HTTP/1.1 200 Connection Established\r\n\r\n');
  proxy.disallow(['later2.test']);
  assert.match(await reply('later2.test:443'), /^HTTP\/1\.1 403 .*\r\n\r\nlamproom: not on the egress list$/s);
  proxy.allow(['later2.test']);
  proxy.allow(['later2.test']);
  proxy.disallow(['later2.test']);
  assert.equal(await reply('later2.test:443'), 'HTTP/1.1 200 Connection Established\r\n\r\n', 'one entry is left');
  proxy.disallow(['later2.test']);
  assert.match(await reply('later2.test:443'), /^HTTP\/1\.1 403 /);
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

/** A tagged path as a box of step run `run` sends it, to a priced route. */
const KEY = 'k'.repeat(64);
const tagged = (run = 1) => `/s/${run}-${tagOf(KEY, run)}`;
const pcall = (port: number, method: string, path: string, headers: http.OutgoingHttpHeaders = {}, body?: string | Buffer) => call(port, method, tagged() + path, headers, body);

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

test('a route with models refuses another model and sends an approved body on as parsed', NET, async () => {
  const body = '{"model":"x/approved",  "messages":[{"role":"user","content":"hi ünï"}]}';
  const ok = await pcall(routePorts.openrouter, 'POST', '/api/v1/chat/completions', { 'content-type': 'application/json' }, body);
  assert.equal(ok.status, 200);
  assert.deepEqual(seen.at(-1)!.body, Buffer.from(JSON.stringify(JSON.parse(body)))); // a priced route sends the parsed body on
  assert.equal(seen.at(-1)!.headers.authorization, 'Bearer REAL-OR');
  assert.equal(calls().at(-1)?.['gen_ai.request.model'], 'x/approved');
  const before = seen.length;
  const other = await pcall(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, '{"model":"x/other"}');
  assert.equal(other.status, 403);
  assert.equal(other.body, refusal('model x/other is not approved'));
  assert.deepEqual(calls().at(-1), { kind: 'call', host: 'openrouter.ai', method: 'POST', path: '/api/v1/chat/completions', status: 403, 'gen_ai.request.model': 'x/other' });
  assert.equal((await pcall(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, 'not json')).status, 403);
  assert.equal((await pcall(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, '{"messages":[]}')).status, 403);
  assert.equal(seen.length, before);
});

test('a route with models checks the fallback models too', NET, async () => {
  const before = seen.length;
  for (const body of ['{"model":"x/approved","models":["x/approved","x/expensive"]}', '{"model":"x/approved","models":"x/expensive"}', '{"model":"x/approved","models":[1]}']) {
    const res = await pcall(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, body);
    assert.equal(res.status, 403, body);
  }
  assert.equal((await pcall(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, '{"model":"x/approved","models":["x/expensive"]}')).body, refusal('model x/expensive is not approved'));
  assert.partialDeepStrictEqual(denied('openrouter.ai').at(-1), { reason: 'model x/expensive is not approved' });
  assert.equal(seen.length, before);
  const ok = '{"model":"x/approved","models":["x/approved"]}';
  assert.equal((await pcall(routePorts.openrouter, 'POST', '/api/v1/chat/completions', {}, ok)).status, 200);
  assert.deepEqual(seen.at(-1)!.body, Buffer.from(ok));
});

test('a route with forbid refuses mcp_servers and web_fetch tools, on count_tokens too, and sends the rest on as parsed', NET, async () => {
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
      const res = await pcall(routePorts.checked, 'POST', path, { 'content-type': 'application/json' }, body);
      assert.deepEqual([res.status, res.body], [403, refusal(reason)], `${path} ${body}`);
      assert.partialDeepStrictEqual(denied('checked.test').at(-1), { method: 'POST', path, reason });
    }
  assert.equal(seen.length, before);
  const ok = '{"model":"m",  "tools":[{"type":"web_search_20250305","name":"web_search"},{"name":"bash"}],"messages":[{"role":"user","content":"fetch ünï"}]}';
  for (const path of ['/v1/messages', '/v1/messages/count_tokens']) {
    assert.equal((await pcall(routePorts.checked, 'POST', path, { 'content-type': 'application/json' }, ok)).status, 200, path);
    const sent = JSON.stringify(JSON.parse(ok));
    assert.deepEqual(seen.at(-1)!.body, Buffer.from(sent));
    assert.equal(seen.at(-1)!.headers['content-length'], String(Buffer.byteLength(sent)));
  }
});

// --- a priced route: the model must have a price, and each answer's usage becomes a spend event.

const spends = (model: string) => events.filter((e): e is Extract<ProxyEvent, { kind: 'spend' }> => e.kind === 'spend' && e['gen_ai.request.model'] === model);
const until = async (ok: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 100; i++) {
    if (await ok()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail('it never happened');
};
const JSON_HEADERS = { 'content-type': 'application/json' };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} is not ${b}`);

test('a priced route counts an Anthropic stream, read across a split line, priced by the answer\'s model', NET, async () => {
  const res = await pcall(routePorts.claude, 'POST', '/anthropic', JSON_HEADERS, '{"model":"claude-sonnet-x","stream":true}');
  assert.equal(res.status, 200);
  assert.ok(res.body.endsWith('"output_tokens":50}}\n\n'), 'the box got every byte');
  await until(() => spends('claude-sonnet-x').length === 1);
  const [e] = spends('claude-sonnet-x');
  assert.partialDeepStrictEqual(e, { kind: 'spend', host: 'claude.test', path: '/anthropic', 'gen_ai.usage.input_tokens': 100, 'gen_ai.usage.output_tokens': 50, cacheRead: 1000, cacheWrite: 0 });
  assert.equal(e.cut, undefined);
  near(e.usd, ((100 + 1000 * 0.1) * 3 + 50 * 15) / 1e6);
  assert.equal(seen.at(-1)!.headers['accept-encoding'], 'identity');
});

test('a priced route reads an OpenRouter stream, asks for its usage, and prices the model that answered when the table has it', NET, async () => {
  const body = JSON.stringify({ model: 'x/approved', stream: true, stream_options: { include_usage: false, other: 1 }, messages: [] });
  const had = spends('x/approved').length;
  const res = await pcall(routePorts.openrouter, 'POST', '/openai', { ...JSON_HEADERS, 'accept-encoding': 'gzip' }, body);
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(seen.at(-1)!.body.toString()), { model: 'x/approved', stream: true, stream_options: { include_usage: true, other: 1 }, messages: [] });
  assert.equal(seen.at(-1)!.headers['accept-encoding'], 'identity');
  await until(() => spends('x/approved').length === had + 1);
  // the answering model has no price here, so the request's is used: 1000 in at 1, 500 out at 2
  near(spends('x/approved')[had].usd, (1000 * 1 + 500 * 2) / 1e6);
  await pcall(routePorts.openrouter, 'POST', '/api/v1/chat/completions', JSON_HEADERS, '{"model":"x/approved","messages":[]}');
  assert.equal(JSON.parse(seen.at(-1)!.body.toString()).stream_options, undefined, 'only a stream is asked for usage');
});

test('a priced route prices an answer from an unpriced model at the dearest model the body named, fallbacks included', NET, async () => {
  const had = spends('x/cheap').length;
  const body = JSON.stringify({ model: 'x/cheap', models: ['x/approved', 'x/dear'], stream: true, messages: [] });
  assert.equal((await pcall(routePorts.openrouter, 'POST', '/openai', JSON_HEADERS, body)).status, 200);
  await until(() => spends('x/cheap').length === had + 1);
  // the answer names x/other-model, which has no price: 1000 in and 500 out at the dearest, x/dear
  near(spends('x/cheap')[had].usd, (1000 * 10 + 500 * 20) / 1e6);
  // no fallbacks: the request's own price, as before
  await pcall(routePorts.openrouter, 'POST', '/openai', JSON_HEADERS, JSON.stringify({ model: 'x/cheap', stream: true }));
  await until(() => spends('x/cheap').length === had + 2);
  assert.equal(spends('x/cheap')[had + 1].usd, 0);
});

test("an OpenRouter answer that says what it billed (usage.cost) books that, not the table's price; an Anthropic answer is priced by the table", NET, async () => {
  const had = spends('x/approved').length;
  assert.equal((await pcall(routePorts.openrouter, 'POST', '/openai-cost', JSON_HEADERS, JSON.stringify({ model: 'x/approved', stream: true }))).status, 200);
  await until(() => spends('x/approved').length === had + 1);
  // the table would say (1000 * 1 + 500 * 2) / 1e6 = 0.002
  assert.partialDeepStrictEqual(spends('x/approved')[had], { usd: 0.0123, 'gen_ai.usage.input_tokens': 1000, 'gen_ai.usage.output_tokens': 500 });
  const before = spends('claude-sonnet-x').length;
  assert.equal((await pcall(routePorts.claude, 'POST', '/anthropic-cost', JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 200);
  await until(() => spends('claude-sonnet-x').length === before + 1);
  near(spends('claude-sonnet-x')[before].usd, (100 * 3 + 50 * 15) / 1e6);
});

test("OpenRouter's fallback models: more than 64 names are refused and call nothing; repeats within the cap are priced once each", NET, async () => {
  const before = seen.length;
  const many = await pcall(routePorts.openrouter, 'POST', '/openai', JSON_HEADERS, JSON.stringify({ model: 'x/cheap', models: Array(65).fill('x/approved'), stream: true }));
  assert.deepEqual([many.status, many.body], [403, refusal("the body's models lists more than 64 names")]);
  assert.equal(seen.length, before);
  const had = spends('x/cheap').length;
  assert.equal((await pcall(routePorts.openrouter, 'POST', '/openai', JSON_HEADERS, JSON.stringify({ model: 'x/cheap', models: [...Array(63).fill('x/approved'), 'x/dear'], stream: true }))).status, 200);
  await until(() => spends('x/cheap').length === had + 1);
  near(spends('x/cheap')[had].usd, (1000 * 10 + 500 * 20) / 1e6);
});

test('a route that checks bodies but does not meter sends the body on byte for byte', NET, async () => {
  const body = '{ "model" : "m",\n "messages": [] }';
  assert.equal((await call(routePorts.forbidOnly, 'POST', '/v1/messages', JSON_HEADERS, body)).status, 200);
  assert.equal(seen.at(-1)!.body.toString(), body);
  assert.equal((await call(routePorts.forbidOnly, 'POST', '/v1/messages', JSON_HEADERS, '{"mcp_servers":[]}')).status, 403);
});

test('a route that reads the body refuses a compressed one with 415, gzip or br, and calls nothing; identity is a plain body', NET, async () => {
  const before = seen.length;
  const json = '{"model":"claude-sonnet-x"}';
  // A real gzip body, which the JSON check would call "not JSON", and a plain one that only claims br, which would go on with a false header.
  for (const [encoding, body] of [['gzip', gzipSync(json)], ['br', json]] as const) {
    for (const [port, path] of [[routePorts.claude, `${tagged()}/anthropic`], [routePorts.openrouter, `${tagged()}/api/v1/chat/completions`], [routePorts.checked, `${tagged()}/v1/messages`]] as const) {
      const res = await call(port, 'POST', path, { ...JSON_HEADERS, 'content-encoding': encoding }, body);
      assert.deepEqual([res.status, res.headers['accept-encoding'], res.body], [415, 'identity', refusal(`the body is ${encoding}-encoded; send it uncompressed`)], `${encoding} to ${path}`);
    }
  }
  assert.equal(seen.length, before, 'upstream was never called');
  assert.equal((await pcall(routePorts.claude, 'POST', '/anthropic', { ...JSON_HEADERS, 'content-encoding': 'identity' }, json)).status, 200);
});

test('a priced route refuses a stream that is not true or false, and calls nothing', NET, async () => {
  const before = seen.length;
  for (const stream of ['1', '"true"', 'null', '{}']) {
    const res = await pcall(routePorts.openrouter, 'POST', '/openai', JSON_HEADERS, `{"model":"x/approved","stream":${stream}}`);
    assert.deepEqual([res.status, res.body], [403, refusal("the body's stream is not true or false")], stream);
  }
  assert.equal(seen.length, before);
  for (const stream of ['true', 'false']) assert.equal((await pcall(routePorts.openrouter, 'POST', '/openai', JSON_HEADERS, `{"model":"x/approved","stream":${stream}}`)).status, 200, stream);
});

test('a priced route refuses a model with no price, and calls nothing', NET, async () => {
  const before = seen.length;
  for (const [port, path] of [[routePorts.claude, '/anthropic'], [routePorts.checked, '/v1/messages'], [routePorts.checked, '/v1/messages/count_tokens']] as const) {
    const res = await pcall(port, 'POST', path, JSON_HEADERS, '{"model":"gpt-9"}');
    assert.deepEqual([res.status, res.body], [403, refusal('model gpt-9 has no price')], path);
  }
  assert.partialDeepStrictEqual(denied('claude.test').at(-1), { reason: 'model gpt-9 has no price' });
  // Names that are no model, and an inherited property name that must not read as an id.
  for (const body of ['{}', '{"model":3}', '{"model":null}', '{"model":"constructor"}']) assert.equal((await pcall(routePorts.checked, 'POST', '/v1/messages', JSON_HEADERS, body)).status, 403, body);
  // A long name is cut where it is logged and sent back.
  const long = (await pcall(routePorts.checked, 'POST', '/v1/messages', JSON_HEADERS, JSON.stringify({ model: 'x'.repeat(5000) }))).body;
  assert.ok(long.length < 400, `${long.length}`);
  assert.equal(seen.length, before);
});

test('a priced route sends the parsed body on, so a duplicate key cannot show the check one model and the API another', NET, async () => {
  assert.equal((await pcall(routePorts.checked, 'POST', '/v1/messages', JSON_HEADERS, '{"model":"x","model":"m"}')).status, 200);
  assert.equal(seen.at(-1)!.body.toString(), '{"model":"m"}');
  assert.equal((await pcall(routePorts.checked, 'POST', '/v1/messages', JSON_HEADERS, '{"model":"m","model":"x"}')).status, 403);
});

test('a priced route books nothing for an answer that is not 2xx, and books 0 for one with no usage', NET, async () => {
  assert.equal((await pcall(routePorts.claude, 'POST', '/fail', JSON_HEADERS, '{"model":"claude-sonnet-fail"}')).status, 500);
  const had = spends('m').length;
  assert.equal((await pcall(routePorts.checked, 'POST', '/v1/messages', JSON_HEADERS, '{"model":"m"}')).status, 200);
  await until(() => spends('m').length === had + 1);
  assert.deepEqual(spends('claude-sonnet-fail'), []);
  assert.partialDeepStrictEqual(spends('m')[had], { 'gen_ai.usage.input_tokens': 0, 'gen_ai.usage.output_tokens': 0, usd: 0 });
});

// --- tags: a priced route serves only a call whose path carries a tag of a step run, and a spent proxy refuses them all.

const NO_TAG = refusal('the call carries no tag of this run');

test('a priced route refuses a call with no tag, a forged tag, or a malformed one, and calls nothing', NET, async () => {
  const before = seen.length;
  const good = tagged(3);
  const forged = [
    '', // no prefix
    '/s/3-00000000', // a made-up tag
    `/s/4-${good.slice(-8)}`, // the tag of run 3 on run 4
    `/s/3-${good.slice(-8).toUpperCase()}`,
    `/s/03-${good.slice(-8)}`,
    `/s/3-${good.slice(-8)}0`,
    good.slice(0, -1), // a tag one character short
    `${good}x`, // not a whole segment
  ];
  for (const prefix of forged) {
    const res = await call(routePorts.claude, 'POST', `${prefix}/anthropic`, JSON_HEADERS, '{"model":"claude-sonnet-x"}');
    assert.deepEqual([res.status, res.body], [403, NO_TAG], prefix);
  }
  assert.partialDeepStrictEqual(denied('claude.test').at(-1), { reason: 'the call carries no tag of this run' });
  assert.equal(seen.length, before);
});

test('an untagged or forged call takes no slot: 16 calls still fit after 20 of them', NET, async () => {
  for (let i = 0; i < 20; i++) assert.equal((await call(routePorts.claude, 'POST', '/hold', JSON_HEADERS, '{"model":"claude-hold"}')).status, 403);
  const reqs = await Promise.all(Array.from({ length: 16 }, () => hold()));
  assert.equal((await pcall(routePorts.claude, 'POST', '/anthropic', JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 429);
  for (const r of reqs) r.destroy();
  await until(() => held.length === 16);
  for (const h of held.splice(0)) h.destroy();
  await until(async () => (await pcall(routePorts.claude, 'POST', '/anthropic', JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status === 200);
});

test('a tagged call is metered against its step run, and the tag is gone before upstream and the allow list see the path', NET, async () => {
  const body = '{"model":"claude-sonnet-x","stream":true}';
  const had = spends('claude-sonnet-x').length;
  assert.equal((await call(routePorts.claude, 'POST', `${tagged(3)}/anthropic?beta=true`, JSON_HEADERS, body)).status, 200);
  assert.equal(seen.at(-1)!.url, '/anthropic?beta=true');
  await until(() => spends('claude-sonnet-x').length === had + 1);
  assert.partialDeepStrictEqual(spends('claude-sonnet-x')[had], { run: 3, path: '/anthropic' });
  assert.equal((await call(routePorts.claude, 'POST', `${tagged(12)}/anthropic`, JSON_HEADERS, body)).status, 200);
  await until(() => spends('claude-sonnet-x').length === had + 2);
  assert.equal(spends('claude-sonnet-x')[had + 1].run, 12);
});

test('a tag does not open a way round the allow list: a climb, an encoded climb, a doubled prefix and a slash stay refused', NET, async () => {
  const before = seen.length;
  const t = tagged(3);
  for (const path of [`${t}/../anthropic`, `${t}/%2e%2e/anthropic`, `${t}/.%2e/anthropic`, `${t}/hold/../anthropic`, `${t}//anthropic`, `${t}/%2fanthropic`, `${t}${t}/anthropic`, `${t}/v1/messages`, `/x${t}/anthropic`, `/s//3-${t.slice(-8)}/anthropic`])
    assert.equal((await call(routePorts.claude, 'POST', path, JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 403, path);
  assert.equal(seen.length, before);
  // the route keeps its own list for a tagged call
  assert.equal((await call(routePorts.claude, 'POST', `${t}/anthropic`, JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 200);
});

test('an unpriced route ignores tags: a tagged path is just a path that is not on its list', NET, async () => {
  const before = seen.length;
  assert.equal((await call(routePorts.anthropic, 'POST', `${tagged()}/v1/messages`, {}, '{}')).status, 403);
  assert.equal(seen.length, before);
});

/** A proxy with one priced route to the test's upstream, on its own ports, so a test may spend or leave it keyless. */
async function ownProxy(events: ProxyEvent[], deps: Partial<ProxyDeps> = {}, egress: string[] = []) {
  const port = await freePort();
  const connectPort = await freePort();
  const p = await startProxy(
    { connectPort, inboundPort: await freePort(), boxPrefix: 'lr-box-s-', egress, routes: [{ port, upstream: 'https://claude.test', credential: 'CLAUDE_CODE_OAUTH_TOKEN', allow: ['POST /anthropic', 'POST /hold'], prices: { families: [['claude-sonnet', { in: 3, out: 15 }], ['claude-hold', { in: 1, out: 1 }]] } }], forwardHost: '127.0.0.1', forwards: [] },
    ENV,
    (e) => events.push(e),
    { request: ((o: http.RequestOptions, cb?: (res: http.IncomingMessage) => void) => http.request({ ...o, hostname: '127.0.0.1', port: upstreamPort }, cb)) as unknown as typeof https.request, ...deps },
  );
  return { port, connectPort, p };
}

test('after spent(), a priced call gets 402 with x-should-retry false, its body unread, and upstream never called', NET, async () => {
  const mine: ProxyEvent[] = [];
  const { port, p } = await ownProxy(mine);
  try {
    p.key(KEY);
    const before = seen.length;
    assert.equal((await call(port, 'POST', `${tagged(2)}/anthropic`, JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 200);
    p.spent();
    for (let i = 0; i < 20; i++) {
      const res = await call(port, 'POST', `${tagged(2)}/anthropic`, JSON_HEADERS, '{"model":"claude-sonnet-x"}');
      assert.deepEqual([res.status, res.headers['x-should-retry'], res.body], [402, 'false', refusal("this run's budget is spent")], `call ${i}`);
    }
    // a body that is not JSON is never read: a spent run gets 402, not the body's own refusal
    assert.equal((await call(port, 'POST', `${tagged(2)}/anthropic`, JSON_HEADERS, 'not json')).status, 402);
    assert.equal(seen.length, before + 1, 'upstream was never called after spent()');
    // the tag check comes first: a forged call is a 403, not a 402
    assert.equal((await call(port, 'POST', '/anthropic', JSON_HEADERS, '{}')).status, 403);
    assert.deepEqual(mine.filter((e) => e.kind === 'call').at(-2), { kind: 'call', host: 'claude.test', method: 'POST', path: '/anthropic', status: 402 });
  } finally {
    await p.close();
  }
});

test('a call still sending its body when spent() comes gets 402, and upstream is never called', NET, async () => {
  const mine: ProxyEvent[] = [];
  const { port, p } = await ownProxy(mine);
  try {
    p.key(KEY);
    const before = seen.length;
    const res = await new Promise<{ status: number; retry: unknown; body: string }>((resolve, reject) => {
      // `100-continue`: the proxy says so once its handler is past the first check and waits for the body.
      const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: `${tagged(2)}/anthropic`, headers: { ...JSON_HEADERS, expect: '100-continue' } }, (r) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => resolve({ status: r.statusCode!, retry: r.headers['x-should-retry'], body: Buffer.concat(chunks).toString() }));
      });
      req.on('continue', () => {
        p.spent();
        req.end('{"model":"claude-sonnet-x"}');
      });
      req.on('error', reject);
      req.flushHeaders();
    });
    assert.deepEqual(res, { status: 402, retry: 'false', body: refusal("this run's budget is spent") });
    assert.equal(seen.length, before, 'upstream was never called');
    assert.deepEqual(mine.filter((e) => e.kind === 'call').at(-1), { kind: 'call', host: 'claude.test', method: 'POST', path: '/anthropic', status: 402, 'gen_ai.request.model': 'claude-sonnet-x' });
  } finally {
    await p.close();
  }
});

test('spent() is checked before the slot cap: with all 16 slots held, a call gets 402, not 429', NET, async () => {
  const { port, p } = await ownProxy([]);
  const reqs: http.ClientRequest[] = [];
  try {
    p.key(KEY);
    reqs.push(...(await Promise.all(Array.from({ length: 16 }, () => hold(port)))));
    assert.equal((await call(port, 'POST', `${tagged()}/anthropic`, JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 429, 'the cap is on');
    p.spent();
    const res = await call(port, 'POST', `${tagged()}/anthropic`, JSON_HEADERS, '{"model":"claude-sonnet-x"}');
    assert.deepEqual([res.status, res.headers['x-should-retry']], [402, 'false']);
  } finally {
    for (const r of reqs) r.destroy();
    await p.close();
    for (const h of held.splice(0)) h.destroy();
  }
});

test("after end(3), run 3's tag is refused and upstream is not called, run 4's still works, and a call already in carries on and books", NET, async () => {
  const mine: ProxyEvent[] = [];
  const { port, p } = await ownProxy(mine);
  try {
    p.key(KEY);
    const inFlight = await hold(port, 3); // past the tag check
    const before = seen.length;
    p.end(3);
    const res = await call(port, 'POST', `${tagged(3)}/anthropic`, JSON_HEADERS, '{"model":"claude-sonnet-x"}');
    assert.deepEqual([res.status, res.body], [403, NO_TAG]);
    assert.equal(seen.length, before, 'upstream was not called');
    assert.equal((await call(port, 'POST', `${tagged(4)}/anthropic`, JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 200);
    // the call that was already in finishes and books under run 3
    held.pop()!.end();
    await until(() => mine.some((e) => e.kind === 'spend' && e.run === 3));
    inFlight.destroy();
  } finally {
    await p.close();
    for (const h of held.splice(0)) h.destroy();
  }
});

test('a proxy that has no key yet refuses every priced call', NET, async () => {
  const { port, p } = await ownProxy([]);
  try {
    assert.equal((await call(port, 'POST', `${tagged(2)}/anthropic`, JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 403);
  } finally {
    await p.close();
  }
});

/** Starts a /hold call and resolves once the first bytes of the answer are in, so the proxy holds its slot. */
function hold(port = routePorts.claude, run = 1): Promise<http.ClientRequest> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: `${tagged(run)}/hold`, headers: JSON_HEADERS }, (res) => {
      res.resume();
      res.once('data', () => resolve(req));
    });
    req.on('error', () => {}); // the test ends some itself
    req.end('{"model":"claude-hold"}');
    setTimeout(() => reject(new Error('no answer')), 3000);
  });
}

test('a model answer that stalls past the idle timeout is cut: the box sees it end, and what was seen is booked as cut', NET, async () => {
  const mine: ProxyEvent[] = [];
  const { port, p } = await ownProxy(mine, { idleMs: 300 });
  try {
    p.key(KEY);
    const started = Date.now();
    const req = await hold(port, 2); // the answer's first event, then nothing
    await new Promise((r) => req.once('close', r));
    assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
    await until(() => mine.some((e) => e.kind === 'spend' && e.cut));
  } finally {
    await p.close();
    for (const h of held.splice(0)) h.destroy();
  }
});

test('a tunnel that goes quiet both ways past the idle timeout is closed and logged; so is a CONNECT that never sends its hello', NET, async () => {
  const mine: ProxyEvent[] = [];
  const quiet = net.createServer((s) => s.on('error', () => {})); // takes the hello and never answers
  const quietPort = await listen(quiet);
  const { connectPort, p } = await ownProxy(mine, { idleMs: 300, lookup: async () => '93.184.215.14', connect: () => net.connect(quietPort, '127.0.0.1') }, ['allowed.test']);
  const closed = (s: net.Socket) => new Promise((r) => (s.on('error', () => {}), s.resume(), s.once('close', r)));
  const connect = () => {
    const s = net.connect(connectPort, '127.0.0.1');
    s.write('CONNECT allowed.test:443 HTTP/1.1\r\nHost: allowed.test:443\r\n\r\n');
    return s;
  };
  try {
    const tunnel = connect();
    tunnel.write(hello('allowed.test'));
    await closed(tunnel);
    await until(() => mine.some((e) => e.kind === 'tunnel'));
    assert.deepEqual(mine.find((e) => e.kind === 'tunnel'), { kind: 'tunnel', host: 'allowed.test', sent: hello('allowed.test').length, received: 0 });
    await closed(connect()); // no hello
  } finally {
    await p.close();
    quiet.close();
  }
});

test('a dial out that does not connect in time is given up: the tunnel closes, and no tunnel line is written', NET, async () => {
  const mine: ProxyEvent[] = [];
  // A socket that stays connecting: it is never told to connect.
  const stuck = () => Object.defineProperty(new net.Socket(), 'connecting', { value: true });
  const { connectPort, p } = await ownProxy(mine, { connectMs: 200, lookup: async () => '93.184.215.14', connect: stuck }, ['allowed.test']);
  try {
    const s = net.connect(connectPort, '127.0.0.1');
    s.on('error', () => {});
    s.write(`CONNECT allowed.test:443 HTTP/1.1\r\nHost: allowed.test:443\r\n\r\n`);
    s.write(hello('allowed.test'));
    s.resume();
    await new Promise((r) => s.once('close', r));
    assert.deepEqual(mine.filter((e) => e.kind === 'tunnel'), [], 'a host never reached is no tunnel');
  } finally {
    await p.close();
  }
});

test('a route handler that throws gives its metered slot back', NET, async () => {
  let boom = true;
  const mine: ProxyEvent[] = [];
  const { port, p } = await ownProxy(mine, {
    request: ((o: http.RequestOptions, cb?: (res: http.IncomingMessage) => void) => {
      if (boom) throw new Error('boom');
      return http.request({ ...o, hostname: '127.0.0.1', port: upstreamPort }, cb);
    }) as unknown as typeof https.request,
  });
  try {
    p.key(KEY);
    for (let i = 0; i < 20; i++) await assert.rejects(call(port, 'POST', `${tagged(2)}/anthropic`, JSON_HEADERS, '{"model":"claude-sonnet-x"}'), `call ${i}`);
    boom = false;
    assert.equal((await call(port, 'POST', `${tagged(2)}/anthropic`, JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 200);
  } finally {
    await p.close();
  }
});

test('a priced route meters 16 calls at once; the 17th gets 429 with retry-after and calls nothing', NET, async () => {
  const cutBefore = spends('claude-hold').filter((e) => e.cut).length; // earlier tests may have left some
  const reqs = await Promise.all(Array.from({ length: 16 }, () => hold()));
  const before = seen.length;
  const res = await pcall(routePorts.claude, 'POST', '/anthropic', JSON_HEADERS, '{"model":"claude-sonnet-x"}');
  assert.deepEqual([res.status, res.headers['retry-after'], res.body], [429, '1', refusal('too many model calls at once')]);
  assert.equal(seen.length, before);
  // A route that does not meter is not bound by it.
  assert.equal((await call(routePorts.anthropic, 'POST', '/v1/messages', {}, '{}')).status, 200);
  // The box hanging up mid-stream gives its slot back, and the call books what was seen.
  reqs[0].destroy();
  await until(() => spends('claude-hold').filter((e) => e.cut).length > cutBefore);
  assert.deepEqual(spends('claude-hold').filter((e) => e.cut).slice(cutBefore).map((e) => [e['gen_ai.usage.input_tokens'], e['gen_ai.usage.output_tokens']]), [[7, 1]]);
  await until(() => held.length === 16);
  assert.equal((await pcall(routePorts.claude, 'POST', '/anthropic', JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 200);
  // An answer that ends gives its slot back too, and the 17th waits for it: 15 held + this call = 16, so a further one is refused.
  const spare = await hold();
  assert.equal((await pcall(routePorts.claude, 'POST', '/anthropic', JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 429);
  held.pop()!.end();
  await until(async () => (await pcall(routePorts.claude, 'POST', '/anthropic', JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status === 200);
  for (const r of [...reqs, spare]) r.destroy();
  for (const h of held.splice(0)) h.destroy();
});

test('a call whose upstream fails, or whose body is refused, gives its slot back', NET, async () => {
  for (let i = 0; i < 20; i++) {
    assert.equal((await pcall(routePorts.claude, 'POST', '/drop', JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 502, `drop ${i}`);
    assert.equal((await pcall(routePorts.claude, 'POST', '/anthropic', JSON_HEADERS, 'not json')).status, 403, `refused ${i}`);
  }
  assert.equal((await pcall(routePorts.claude, 'POST', '/anthropic', JSON_HEADERS, '{"model":"claude-sonnet-x"}')).status, 200);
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

test('a forward read right after an unforward of its port waits for that close, so it listens; an unforward still closes what it closes', NET, async (t) => {
  const target = net.createServer((s) => s.on('error', () => {}).on('data', (d) => s.end(`host-ok ${d}`)));
  const targetPort = await listen(target);
  t.after(() => target.close());
  const at = await freePort();
  const outcome = (all: PromiseSettledResult<void>[]) => all.map((s) => (s.status === 'rejected' ? (s.reason as Error).message : s.status));
  // A proxy that was silent reads these back to back: a late forward, the unforward that undoes it, and a step's new forward.
  const opened = await Promise.allSettled([proxy.forward(targetPort, at), proxy.unforward(targetPort), proxy.forward(targetPort, at)]);
  assert.deepEqual(outcome(opened), ['fulfilled', 'fulfilled', 'fulfilled']);
  assert.equal(await roundTrip(at, 'hi'), 'host-ok hi');
  // The same with an unforward last: whatever was waiting for a close is closed too.
  const closed = await Promise.allSettled([proxy.unforward(targetPort), proxy.forward(targetPort, at), proxy.unforward(targetPort)]);
  assert.deepEqual(outcome(closed), ['fulfilled', 'fulfilled', 'fulfilled']);
  await assert.rejects(roundTrip(at, 'hi'), { code: 'ECONNREFUSED' });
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
  // a wrong or missing token is logged; a wrong box with the right token is not
  assert.deepEqual(events.filter((e) => e.kind === 'inbound'), [{ kind: 'inbound', reason: 'the inbound token is wrong' }, { kind: 'inbound', reason: 'the inbound token is wrong' }]);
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
