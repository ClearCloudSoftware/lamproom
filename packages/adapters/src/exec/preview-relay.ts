import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { pipeline } from 'node:stream';

const HOP = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'];

/**
 * A server on 127.0.0.1 for the browser: each request goes on to `target.url` with `target.headers` added (they win over the
 * browser's own, by name). The browser's Host stays, so the app builds links and redirects to the relay, not the run proxy.
 * Bodies stream both ways. A websocket upgrade is refused with 501.
 */
export async function openRelay(
  target: { url: string; headers?: Record<string, string> },
  port = 0,
): Promise<{ url: string; close(): Promise<void> }> {
  const base = new URL(target.url);
  const basePath = base.pathname.replace(/\/$/, '');
  let own = 0;
  // A page in the browser can point its own name at 127.0.0.1 (DNS rebinding); the target's token would let it read the app.
  const hostOk = (req: http.IncomingMessage) => req.headers.host === `127.0.0.1:${own}` || req.headers.host === `localhost:${own}`;
  const server = http.createServer((req, res) => {
    if (!hostOk(req)) return void res.writeHead(403, { 'content-type': 'text/plain' }).end('not the preview\'s address');
    const named = String(req.headers.connection ?? '').split(',').map((s) => s.trim().toLowerCase());
    const headers: http.OutgoingHttpHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP.includes(k) && !named.includes(k)) headers[k] = v;
    for (const [k, v] of Object.entries(target.headers ?? {})) headers[k.toLowerCase()] = v;
    const out = http.request({ protocol: base.protocol, hostname: base.hostname, port: base.port, method: req.method, path: basePath + req.url, headers, agent: false });
    out.on('response', (up) => {
      const drop = String(up.headers.connection ?? '').split(',').map((s) => s.trim().toLowerCase());
      for (const k of [...HOP, ...drop]) delete up.headers[k];
      res.writeHead(up.statusCode ?? 502, up.headers);
      pipeline(up, res, () => {});
    });
    out.on('error', () => {
      if (res.headersSent) return void res.destroy(); // too late for a 502
      res.writeHead(502, { 'content-type': 'text/plain' }).end('the preview did not answer');
    });
    res.on('close', () => out.destroy()); // the browser went away (a no-op once the answer is done)
    pipeline(req, out, () => {});
  });
  server.on('upgrade', (req, socket) => void socket.end(hostOk(req) ? 'HTTP/1.1 501 Not Implemented\r\nConnection: close\r\nContent-Length: 0\r\n\r\n' : 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'));
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  own = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${own}`,
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
