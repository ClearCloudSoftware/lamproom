/** What the flows routes share: where the recipes are, and who may reach them. */
import { join, resolve } from 'node:path';
import { defaultRunsDir } from '../../../packages/cli/src/app-settings.ts';
import { FLOW_NAME } from '../../../packages/cli/src/flow-files.ts';
import { isKey } from './key.ts';

export { dataDir } from './key.ts';

/** `LAMPROOM_FLOWS_DIR`, else `flows/` in the app's folder. */
export const flowsDir = () => (process.env.LAMPROOM_FLOWS_DIR ? resolve(process.env.LAMPROOM_FLOWS_DIR) : join(process.cwd(), 'flows'));

/** The folder the commands read too: `LAMPROOM_RUNS_DIR`, else `runs/` in Lamproom's own folder, wherever the server starts. */
export const runsDir = () => defaultRunsDir(process.cwd());

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * These routes read and write files on this machine, so they answer only requests addressed to it by name: a page
 * elsewhere that points its own name at 127.0.0.1 (DNS rebinding) is refused. A client that isn't a browser can send
 * any Host, which is why the servers listen on 127.0.0.1 and a write needs the key. Every request, read or write, must
 * also come from Lamproom's own pages: a browser sends a site's plain-text POST, or an `<img>` GET, to localhost without
 * asking first, so one with another `Origin`, or that the browser marks as from another site, is refused (CSRF). A typed
 * URL (`Sec-Fetch-Site: none`) and curl (neither header) still read. And a write must carry this install's key in the
 * `lamproom_key` cookie: a sandboxed step reaches this machine through `host.docker.internal` and can send any `Host`,
 * but no box sees `<data>/api-key`. A Docker box gets an empty tmpfs over the data folder (`sandboxFor` in flow-run.ts),
 * and an OpenSandbox box gets only the repo's committed files. A Trusted project's steps run on this machine and could
 * read it, as they could anything else of yours. Reads need no key, so a page can still load and show the refusal.
 */
export function refused(request: Request): Response | undefined {
  const h = request.headers;
  const host = h.get('host') ?? '';
  if (!LOCAL.has(host.replace(/:\d+$/, ''))) return Response.json({ error: 'the flows API answers only on localhost' }, { status: 403 });
  const site = h.get('sec-fetch-site');
  const origin = h.get('origin');
  const foreign = (site !== null && site !== 'same-origin' && site !== 'none') || (origin !== null && origin !== `http://${host}` && origin !== `https://${host}`);
  if (foreign) return Response.json({ error: 'only Lamproom’s own pages may use this API' }, { status: 403 });
  if (request.method === 'GET' || request.method === 'HEAD') return undefined;
  const given = h.get('cookie')?.match(/(?:^|;\s*)lamproom_key=([^;]*)/)?.[1];
  return isKey(given) ? undefined : Response.json({ error: "this request lacks Lamproom's key: open the link Lamproom printed when it started" }, { status: 403 });
}

export const badName = (name: string) =>
  FLOW_NAME.test(name) ? undefined : Response.json({ error: `"${name}": a flow name may only use lowercase letters, digits, - and _` }, { status: 400 });

/** The JSON body, or undefined when it is not JSON. */
export const body = (request: Request): Promise<unknown> => request.json().catch(() => undefined);

/**
 * `handler`, with an error it throws answered as `{ error: <its message> }` and 500, where Next would send a 500 with
 * no body and the page could only guess why. The stack still goes to the server's log.
 */
export const withReason =
  <A extends unknown[]>(handler: (...args: A) => Promise<Response>) =>
  async (...args: A): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (e) {
      console.error(e);
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  };
