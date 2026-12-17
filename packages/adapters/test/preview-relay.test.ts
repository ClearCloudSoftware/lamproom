import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { openRelay } from '../src/exec/preview-relay.ts';

const listen = (s: http.Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));
const shut = (s: http.Server) => new Promise((r) => { s.close(r); s.closeAllConnections(); });

test('the relay adds the target headers, replacing the browser\'s own, and keeps the path and method', async () => {
  let seen: http.IncomingMessage | undefined;
  const up = http.createServer((req, res) => { seen = req; res.writeHead(201, { 'x-up': '1' }).end('hi'); });
  const port = await listen(up);
  const relay = await openRelay({ url: `http://127.0.0.1:${port}`, headers: { 'x-lamproom-token': 'tok', 'x-lamproom-box': 'box:3000' } });
  try {
    assert.match(relay.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const r = http.request(`${relay.url}/a/b?c=1`, { method: 'PUT', headers: { 'X-Lamproom-Token': 'browser', 'x-keep': 'k', connection: 'x-drop', 'x-drop': 'd' } }, resolve);
      r.on('error', reject).end('x');
    });
    let text = '';
    for await (const c of res) text += c;
    assert.equal(res.statusCode, 201);
    assert.equal(res.headers['x-up'], '1');
    assert.equal(text, 'hi');
    assert.equal(seen!.method, 'PUT');
    assert.equal(seen!.url, '/a/b?c=1');
    assert.equal(seen!.headers['x-lamproom-token'], 'tok'); // a string: one value, not "browser, tok"
    assert.equal(seen!.headers['x-lamproom-box'], 'box:3000');
    assert.equal(seen!.headers['x-keep'], 'k');
    assert.equal(seen!.headers['x-drop'], undefined);
  } finally {
    await relay.close();
    await shut(up);
  }
});

test('a 5 MB body streams up and a 5 MB body streams back intact', async () => {
  const big = Buffer.alloc(5 * 1024 * 1024, 'abcdefghij');
  const up = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c)).on('end', () => res.end(req.url === '/echo' ? Buffer.concat(chunks) : big));
  });
  const port = await listen(up);
  const relay = await openRelay({ url: `http://127.0.0.1:${port}`, headers: {} });
  try {
    const echoed = Buffer.from(await (await fetch(`${relay.url}/echo`, { method: 'POST', body: big })).arrayBuffer());
    assert.ok(echoed.equals(big));
    const got = Buffer.from(await (await fetch(`${relay.url}/big`)).arrayBuffer());
    assert.ok(got.equals(big));
  } finally {
    await relay.close();
    await shut(up);
  }
});

test('an upstream that is down answers 502', async () => {
  const probe = http.createServer();
  const dead = await listen(probe);
  await shut(probe);
  const relay = await openRelay({ url: `http://127.0.0.1:${dead}`, headers: {} });
  try {
    const res = await fetch(`${relay.url}/`);
    assert.equal(res.status, 502);
    assert.equal(await res.text(), 'the preview did not answer');
  } finally {
    await relay.close();
  }
});

test('an upstream that dies after its headers cuts the response off', async () => {
  const up = http.createServer((_req, res) => { res.writeHead(200, { 'content-length': '100' }); res.write('part', () => setTimeout(() => res.destroy(), 20)); });
  const port = await listen(up);
  const relay = await openRelay({ url: `http://127.0.0.1:${port}`, headers: {} });
  try {
    await assert.rejects(async () => (await fetch(`${relay.url}/`)).text());
  } finally {
    await relay.close();
    await shut(up);
  }
});

test('the relay listens on 127.0.0.1 only, on the port asked for, and refuses a websocket upgrade with 501', async () => {
  let upgraded = false;
  const up = http.createServer();
  up.on('upgrade', () => { upgraded = true; });
  const port = await listen(up);
  const probe = http.createServer();
  const want = await listen(probe);
  await shut(probe);
  const relay = await openRelay({ url: `http://127.0.0.1:${port}`, headers: {} }, want);
  try {
    assert.equal(relay.url, `http://127.0.0.1:${want}`);
    const status = await new Promise<string>((resolve, reject) => {
      const s = net.connect(want, '127.0.0.1', () => s.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${want}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`));
      let buf = '';
      s.on('data', (d) => (buf += d)).on('end', () => resolve(buf.split('\r\n')[0])).on('error', reject);
    });
    assert.match(status, /501/);
    assert.equal(upgraded, false);
  } finally {
    await relay.close();
    await shut(up);
  }
});

test('a request whose Host is not the relay\'s own address gets 403 and never reaches the upstream; headers are optional', async () => {
  let hits = 0;
  const up = http.createServer((_req, res) => { hits++; res.end('ok'); });
  const port = await listen(up);
  const relay = await openRelay({ url: `http://127.0.0.1:${port}` });
  const own = new URL(relay.url).port;
  const get = (host: string) =>
    new Promise<number>((resolve, reject) => {
      const r = http.request(relay.url, { headers: { host } }, (res) => { res.resume(); resolve(res.statusCode!); });
      r.on('error', reject).end();
    });
  try {
    assert.equal(await get(`evil.example:${own}`), 403);
    assert.equal(await get('127.0.0.1'), 403);
    assert.equal(hits, 0);
    assert.equal(await get(`localhost:${own}`), 200);
    assert.equal(await get(`127.0.0.1:${own}`), 200);
    assert.equal(hits, 2);
    const status = await new Promise<string>((resolve, reject) => {
      const s = net.connect(Number(own), '127.0.0.1', () => s.write('GET / HTTP/1.1\r\nHost: evil.example\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'));
      let buf = '';
      s.on('data', (d) => (buf += d)).on('end', () => resolve(buf.split('\r\n')[0])).on('error', reject);
    });
    assert.match(status, /403/);
  } finally {
    await relay.close();
    await shut(up);
  }
});
