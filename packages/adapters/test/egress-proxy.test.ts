import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import { hostAllowed, isInternalAddress, sniOf, startProxy } from '../src/exec/egress-proxy.ts';
import type { Proxy, ProxyEvent } from '../src/exec/egress-proxy.ts';

const listen = (s: net.Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as net.AddressInfo).port)));

/** The bytes of the ClientHello `tls.connect` sends, with this server name or (no name) none. */
async function capture(servername?: string): Promise<Buffer> {
  const server = net.createServer();
  const port = await listen(server);
  const got = new Promise<Buffer>((r) =>
    server.once('connection', (s) => {
      let buf = Buffer.alloc(0);
      s.on('data', (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        if (buf.length >= 5 && buf.length >= 5 + buf.readUInt16BE(3)) r(buf), s.destroy();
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

/** A captured hello with an encrypted_client_hello extension (0xfe0d) appended, its three lengths raised to match. */
function withEch(h: Buffer): Buffer {
  const ext = Buffer.from([0xfe, 0x0d, 0x00, 0x04, 0, 0, 0, 0]);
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
const ADDRESSES: Record<string, string> = { 'allowed.test': '93.184.215.14', 'inside.test': '169.254.169.254', 'later.test': '93.184.215.15', 'evil.test': '93.184.215.16' };
const events: ProxyEvent[] = [];
const dials: [string, number][] = [];
let upstreamConnections = 0;
let echo: net.Server;
let echoPort: number;
let proxy: Proxy;
let proxyPort: number;

before(async () => {
  echo = net.createServer((s) => {
    upstreamConnections++;
    s.pipe(s);
  });
  echoPort = await listen(echo);
  const probe = net.createServer();
  proxyPort = await listen(probe);
  await new Promise((r) => probe.close(r));
  proxy = await startProxy(
    { connectPort: proxyPort, inboundPort: 0, boxPrefix: 'lr-box-test', egress: ['allowed.test', 'inside.test'], routes: [], forwardHost: '127.0.0.1', forwards: [] },
    {},
    (e) => events.push(e),
    {
      lookup: async (host) => ADDRESSES[host] ?? Promise.reject(new Error(`no address for ${host}`)),
      connect: (ip, port) => (dials.push([ip, port]), net.connect(echoPort, '127.0.0.1')),
    },
  );
});

after(async () => {
  await proxy.close();
  echo.close();
});

/** Sends CONNECT; resolves with the reply once a 200's head is in, or once the proxy ends the reply. */
async function open(target: string): Promise<{ s: net.Socket; reply: string }> {
  const s = net.connect(proxyPort, '127.0.0.1');
  s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
  let buf = Buffer.alloc(0);
  await new Promise<void>((resolve, reject) => {
    const on = (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (buf.toString().startsWith('HTTP/1.1 200') && buf.includes('\r\n\r\n')) s.off('data', on), resolve();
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
