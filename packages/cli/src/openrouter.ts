/**
 * OpenRouter, for OpenCode's steps: the API key Lamproom keeps, OpenRouter's list of models and their prices, and
 * the rules the approved list (`AppSettings.opencodeModels`) makes of them.
 *
 * The key is kept in `secrets.json` (`secrets.ts`) beside Slack's tokens. An exported OPENROUTER_API_KEY wins over it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isFile, writeJsonFile } from './config.ts';
import { readSecret, setSecret } from './secrets.ts';
import type { Catalogue, CatalogueModel } from './settings.ts';

export const KEY_VAR = 'OPENROUTER_API_KEY';
const API = 'https://openrouter.ai/api/v1';
/** How old a saved list may be before a page or a run fetches it again. */
export const CATALOGUE_MAX_AGE_MS = 60 * 60_000;

const catalogueOf = (dataDir: string) => join(dataDir, 'openrouter-models.json');
const readJson = (file: string): unknown => {
  try {
    return isFile(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
  } catch {
    return undefined; // ponytail: a file that does not parse counts as absent; only this module writes it
  }
};

// --- the key ---------------------------------------------------------------------------------------------------

/** The saved key, or undefined. */
export const savedKey = (dataDir: string): string | undefined => readSecret(dataDir, 'openrouter');

/** An OpenRouter key: `sk-or-` and no spaces. Checked before it is saved; OpenRouter says whether it works. */
export const KEY_RE = /^sk-or-\S{8,300}$/;

export function saveKey(dataDir: string, key: string, env: NodeJS.ProcessEnv = process.env): { ok: true } | { ok: false; error: string } {
  const k = key.trim();
  if (!KEY_RE.test(k)) return { ok: false, error: 'not an OpenRouter key: they start with sk-or-' };
  setSecret(dataDir, 'openrouter', k);
  replaceCopy(env, KEY_VAR, k);
  return { ok: true };
}

export function removeKey(dataDir: string, env: NodeJS.ProcessEnv = process.env) {
  setSecret(dataDir, 'openrouter', null);
  replaceCopy(env, KEY_VAR, undefined);
}

/** Which key runs would use, never the key itself: `source` env when exported, saved when only saved. */
export interface KeyView { source: 'env' | 'saved' | null; last4: string | null }
/** An exported value equal to the saved one is the saved one, copied in by `applySavedKey`: it can still be removed. */
const viewOf = (exported: string | undefined, saved: string | undefined): KeyView => {
  const value = exported || saved;
  return { source: exported && exported !== saved ? 'env' : value ? 'saved' : null, last4: value ? value.slice(-4) : null };
};
export function keyView(dataDir: string, env: NodeJS.ProcessEnv = process.env): KeyView {
  return viewOf(env[KEY_VAR], savedKey(dataDir));
}

/** The saved Claude token, or undefined. */
export const savedClaudeToken = (dataDir: string): string | undefined => readSecret(dataDir, 'claudeToken');

export const TOKEN_VAR = 'CLAUDE_CODE_OAUTH_TOKEN';
/** What `claude setup-token` makes: `sk-ant-oat01-` and no spaces. Claude says whether it works, when a run uses it. */
export const TOKEN_RE = /^sk-ant-oat01-\S+$/;

export function saveClaudeToken(dataDir: string, token: string, env: NodeJS.ProcessEnv = process.env): { ok: true } | { ok: false; error: string } {
  const t = token.trim();
  if (!TOKEN_RE.test(t)) return { ok: false, error: 'not a Claude token: claude setup-token makes one that starts with sk-ant-oat01-' };
  setSecret(dataDir, 'claudeToken', t);
  replaceCopy(env, TOKEN_VAR, t);
  return { ok: true };
}

export function removeClaudeToken(dataDir: string, env: NodeJS.ProcessEnv = process.env) {
  setSecret(dataDir, 'claudeToken', null);
  replaceCopy(env, TOKEN_VAR, undefined);
}

/** Which token runs would use, never the token itself: the same shape as `keyView`. */
export function claudeTokenView(dataDir: string, env: NodeJS.ProcessEnv = process.env): KeyView {
  return viewOf(env[TOKEN_VAR], savedClaudeToken(dataDir));
}

/**
 * What `applySavedKey` copied into each `env`, by variable. On `globalThis` so a dev-server module reload keeps it:
 * only a value Lamproom copied is ever replaced or deleted, never one somebody exported.
 */
const copies = ((globalThis as { __lrKeyCopies?: WeakMap<NodeJS.ProcessEnv, Map<string, string>> }).__lrKeyCopies ??= new WeakMap());
const copiesOf = (env: NodeJS.ProcessEnv) => copies.get(env) ?? copies.set(env, new Map()).get(env)!;

/** Saving or removing a secret: a variable still holding the copy takes the new value, or goes; any other value stays. */
function replaceCopy(env: NodeJS.ProcessEnv, variable: string, next: string | undefined) {
  const copied = copiesOf(env);
  if (copied.has(variable) && env[variable] === copied.get(variable)) {
    if (next === undefined) {
      delete env[variable];
      copied.delete(variable);
    } else {
      env[variable] = next;
      copied.set(variable, next);
    }
  }
}

/** Puts each saved secret in `env` for OpenCode, Claude and the sandboxes to pick up, unless the variable is exported already. */
export function applySavedKey(dataDir: string, env: NodeJS.ProcessEnv = process.env) {
  for (const [name, variable] of [['openrouter', KEY_VAR], ['claudeToken', TOKEN_VAR]] as const) {
    const value = readSecret(dataDir, name);
    if (value && !env[variable]) copiesOf(env).set(variable, (env[variable] = value));
  }
}

/** What OpenRouter says of the key: its name, credit limit (null for none) and what it has spent, in dollars. */
export type KeyTest = { ok: true; label: string; limitUsd: number | null; usageUsd: number; remainingUsd: number | null } | { ok: false; error: string };
export async function testKey(key: string, fetchFn: typeof fetch = fetch): Promise<KeyTest> {
  try {
    const res = await fetchFn(`${API}/key`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
    const body = (await res.json().catch(() => ({}))) as { data?: Record<string, unknown>; error?: { message?: string } };
    if (!res.ok || !body.data) return { ok: false, error: res.status === 401 ? 'OpenRouter does not know this key' : (body.error?.message ?? `OpenRouter answered ${res.status}`) };
    const n = (v: unknown) => (typeof v === 'number' ? v : null);
    const d = body.data;
    return { ok: true, label: typeof d.label === 'string' ? d.label : '', limitUsd: n(d.limit), usageUsd: n(d.usage) ?? 0, remainingUsd: n(d.limit_remaining) };
  } catch (e) {
    return { ok: false, error: `OpenRouter did not answer: ${(e as Error).message}` };
  }
}

// --- the models ------------------------------------------------------------------------------------------------

/** OpenRouter's `/models` answer as a catalogue: prices per token become dollars per million; ids get `openrouter/`. */
export function toCatalogue(json: unknown, now = new Date()): Catalogue {
  const data = (json as { data?: unknown }).data;
  if (!Array.isArray(data)) throw new Error('OpenRouter sent no model list');
  const models: CatalogueModel[] = [];
  for (const m of data as { id?: unknown; name?: unknown; context_length?: unknown; pricing?: { prompt?: unknown; completion?: unknown } }[]) {
    const pin = Number(m.pricing?.prompt);
    const pout = Number(m.pricing?.completion);
    // A negative or missing price (OpenRouter's own router models) is no price at all: leave the model out.
    if (typeof m.id !== 'string' || !(pin >= 0) || !(pout >= 0)) continue;
    const price = { in: Number((pin * 1e6).toFixed(6)), out: Number((pout * 1e6).toFixed(6)) };
    models.push({ id: `openrouter/${m.id}`, name: typeof m.name === 'string' ? m.name : m.id, free: pin === 0 && pout === 0, price, context: typeof m.context_length === 'number' ? m.context_length : null });
  }
  return { fetchedAt: now.toISOString(), models: models.sort((a, b) => a.id.localeCompare(b.id)) };
}

/** The list as last fetched, or null before the first fetch. */
export function readCatalogue(dataDir: string): Catalogue | null {
  const c = readJson(catalogueOf(dataDir)) as Catalogue | undefined;
  return c && Array.isArray(c.models) && typeof c.fetchedAt === 'string' ? c : null;
}

/**
 * The list, fetched again when the saved one is older than `maxAgeMs` (0: always). A failed fetch keeps the saved
 * list and says why. The list is public, so no key is sent.
 */
export async function refreshCatalogue(dataDir: string, maxAgeMs = CATALOGUE_MAX_AGE_MS, fetchFn: typeof fetch = fetch, now = new Date()): Promise<{ catalogue: Catalogue | null; error?: string }> {
  const saved = readCatalogue(dataDir);
  if (saved && maxAgeMs > 0 && now.getTime() - Date.parse(saved.fetchedAt) < maxAgeMs) return { catalogue: saved };
  try {
    const res = await fetchFn(`${API}/models`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`OpenRouter answered ${res.status}`);
    const fresh = toCatalogue(await res.json(), now);
    writeJsonFile(catalogueOf(dataDir), fresh);
    return { catalogue: fresh };
  } catch (e) {
    return { catalogue: saved, error: `could not fetch OpenRouter's models: ${(e as Error).message}` };
  }
}
