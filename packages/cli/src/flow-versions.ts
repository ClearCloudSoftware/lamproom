/**
 * Every saved text of a recipe, in the data folder's `lamproom.db` (`flow_versions`), numbered 1, 2, 3… per recipe path.
 * The YAML file stays the copy `lr-run-flow` reads; this is its history. A text that comes back after a change (a
 * restore) is a new version, so the numbers only go up. A recipe is known by its file's real path, so a flows folder
 * reached through a link shares its versions; a renamed file starts again at 1.
 */
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { and, desc, eq } from 'drizzle-orm';
import { openDb } from './db.ts';
import { flowVersionsTable as V } from './schema.ts';

export interface FlowVersion { version: number; hash: string; savedAt: string; by: 'designer' | 'disk' }

/** A short name for a text: what a save checks to see that the file did not change under it. */
export const versionOf = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 12);

/** The file's real path; for one not on disk yet, its folder's; else the path as given. */
const real = (path: string) => {
  for (const p of [() => realpathSync(path), () => join(realpathSync(dirname(path)), basename(path))]) {
    try {
      return p();
    } catch {
      // not there: the next way
    }
  }
  return path;
};
const open = (dataDir: string) => openDb(join(dataDir, 'lamproom.db'));
const meta = { version: V.version, hash: V.hash, savedAt: V.savedAt, by: V.by };

/** A new version for `text`, unless it is already `path`'s latest; then that one. */
export function recordVersion(dataDir: string, file: string, text: string, by: FlowVersion['by'], now = new Date()): FlowVersion {
  const db = open(dataDir);
  const path = real(file);
  // Immediate: two hosts saving at once must not both take the same number.
  return db.transaction(
    (tx) => {
      const last = tx.select().from(V).where(eq(V.path, path)).orderBy(desc(V.version)).limit(1).get();
      if (last?.text === text) return { version: last.version, hash: last.hash, savedAt: last.savedAt, by: last.by };
      const row = { path, version: (last?.version ?? 0) + 1, hash: versionOf(text), text, savedAt: now.toISOString(), by };
      tx.insert(V).values(row).run();
      return { version: row.version, hash: row.hash, savedAt: row.savedAt, by };
    },
    { behavior: 'immediate' },
  );
}

/** The latest version, when `text` is its text; else null. */
export function currentVersion(dataDir: string, path: string, text: string): FlowVersion | null {
  const last = open(dataDir).select().from(V).where(eq(V.path, real(path))).orderBy(desc(V.version)).limit(1).get();
  return last?.text === text ? { version: last.version, hash: last.hash, savedAt: last.savedAt, by: last.by } : null;
}

/** Newest first. */
export function listVersions(dataDir: string, path: string): FlowVersion[] {
  return open(dataDir).select(meta).from(V).where(eq(V.path, real(path))).orderBy(desc(V.version)).all();
}

export function readVersion(dataDir: string, path: string, version: number): (FlowVersion & { text: string }) | undefined {
  return open(dataDir).select({ ...meta, text: V.text }).from(V).where(and(eq(V.path, real(path)), eq(V.version, version))).get();
}
