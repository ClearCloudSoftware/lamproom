/**
 * A run's `flow.json` is signed as it is written, so `--resume` can tell it from one an agent or another process
 * wrote since: the signature is an HMAC of the text under `<data>/run-key`, a folder no box sees.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** How long a refused rename waits before each try again: a virus scan or an indexer lets go within a second. */
const RETRY_MS = [20, 50, 100, 200, 400];

/**
 * `rename(from, to)`, tried again when Windows refuses it for a moment (EPERM, EBUSY, EACCES: a handle another process
 * opened without share-delete, as a scan does). Blocks while it waits, up to 0.8 s; then the last refusal is thrown.
 */
export function replaceFile(from: string, to: string, rename: (from: string, to: string) => void = renameSync): void {
  for (let i = 0; ; i++) {
    try {
      return rename(from, to);
    } catch (e) {
      if (i >= RETRY_MS.length || !['EPERM', 'EBUSY', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RETRY_MS[i]);
    }
  }
}

/**
 * Writes `text` to `path` whole, through a temp file: linked, so only if `path` is free (EEXIST otherwise), or
 * renamed over it. Readable only by you (Windows ignores the mode).
 */
export function publish(path: string, text: string, replace: boolean, link: typeof linkSync = linkSync): void {
  const tmp = `${path}.${process.pid}.tmp`;
  rmSync(tmp, { force: true }); // one a crash left may still be linked to `path`: never written through
  writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
  try {
    if (replace) replaceFile(tmp, path);
    else link(tmp, path);
  } catch (e) {
    // ponytail: a disk without hard links (FAT, some network mounts) gets a plain exclusive create; a reader that
    // catches it half-written refuses, as for any unreadable lock, rather than taking the folder.
    if (replace || !['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
    writeFileSync(path, text, { flag: 'wx', mode: 0o600 });
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** The key: 32 random bytes, hex, in `<data>/run-key`. Made once; two first runs keep one key (`publish`). */
function runKey(dataDir: string): string {
  const file = join(dataDir, 'run-key');
  const read = () => readFileSync(file, 'utf8').trim();
  let key: string;
  try {
    key = read();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    mkdirSync(dataDir, { recursive: true });
    try {
      publish(file, randomBytes(32).toString('hex'), false);
    } catch (e2) {
      if ((e2 as NodeJS.ErrnoException).code !== 'EEXIST') throw e2; // a concurrent first run's
    }
    key = read();
  }
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error(`${file} is not a Lamproom key: delete it and start the flow again`);
  return key;
}

const sign = (dataDir: string, text: string) => createHmac('sha256', runKey(dataDir)).update(text).digest('hex');

/** Writes the run's `flow.json`, then `flow.json.sig`, each whole. Signs first, so a key that fails leaves the old pair. */
export function writePin(dataDir: string, runDir: string, text: string): void {
  const sig = sign(dataDir, text);
  // ponytail: a crash between the two renames still leaves a pair that does not match, which --resume refuses; keep
  // both in one file if that is ever seen.
  publish(join(runDir, 'flow.json'), text, true);
  publish(join(runDir, 'flow.json.sig'), sig, true);
}

/** Whether `text` is what `writePin` last signed here. A missing or unreadable signature is no. */
export function pinIntact(dataDir: string, runDir: string, text: string): boolean {
  let given: Buffer;
  try {
    given = Buffer.from(readFileSync(join(runDir, 'flow.json.sig'), 'utf8').trim());
  } catch {
    return false;
  }
  const want = Buffer.from(sign(dataDir, text));
  return given.length === want.length && timingSafeEqual(given, want);
}
