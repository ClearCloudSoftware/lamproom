/** The data folder and this install's API key. Apart from `local.ts`, so `proxy.ts` loads only this and not the flow engine. */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** `LAMPROOM_DATA_DIR`, else `data/` in the app's folder: the project list, and the seeded scratch repo. */
export const dataDir = () => (process.env.LAMPROOM_DATA_DIR ? resolve(process.env.LAMPROOM_DATA_DIR) : join(process.cwd(), 'data'));

/**
 * This install's key: 32 random bytes, hex, in `<data>/api-key`, readable only by you. The server makes it as it
 * starts (`instrumentation.ts`); a missing file is made here too. `wx` keeps the first one written.
 */
export function apiKey(): string {
  const file = join(dataDir(), 'api-key');
  try {
    mkdirSync(dataDir(), { recursive: true });
    writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  const key = readFileSync(file, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error(`${file} is not a Lamproom key: delete it and restart Lamproom`);
  return key;
}

/** Whether `given` is this install's key, compared in constant time. */
export function isKey(given: string | undefined): boolean {
  const want = Buffer.from(apiKey());
  const got = Buffer.from(given ?? '');
  return got.length === want.length && timingSafeEqual(got, want);
}
