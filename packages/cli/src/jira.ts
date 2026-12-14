/**
 * Jira settings + credentials storage.
 *
 * `jira.json` in the data dir, written with mode 0600. Shape:
 *
 *   {
 *     "credential": { "kind": "atlassian_oauth", ... } | { "kind": "atlassian_api_token", ... },
 *     "defaultJql": "project = KAN ORDER BY updated DESC",
 *     "oauthClientSecret": "ATOA..."
 *   }
 *
 * Separate from `secrets.json` because the credential is more than a single
 * string — OAuth carries five fields (access/refresh/expiresAt/cloudId/
 * siteName), API token carries three (baseUrl/email/token).
 *
 * `oauthClientSecret` is the Atlassian OAuth 2.1 app's confidential-client
 * secret — distinct from the per-user tokens in `credential`. Having it in
 * jira.json (instead of `.env.local`) means rotating it from the UI with
 * no dev-server restart, and Electron builds don't need a bundled env file.
 *
 * This module is the ONLY place the file is read or written. API routes under
 * app/api/jira/ call these helpers; the JiraTaskSource adapter never reads
 * the file directly.
 */

import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { SourceCredentials } from '@lamproom/core';
import { z } from 'zod';
import { isFile, writeJsonFile } from './config.ts';
import type { Result } from './projects.ts';

/** The credential kinds this module understands. */
export type JiraCredential =
  | Extract<SourceCredentials, { kind: 'atlassian_oauth' }>
  | Extract<SourceCredentials, { kind: 'atlassian_api_token' }>;

export interface JiraSettings {
  credential?: JiraCredential;
  defaultJql?: string;
  /** Atlassian OAuth 2.1 confidential-client secret. Optional: when absent,
   * the refresh helpers fall back to `process.env.ATLASSIAN_CLIENT_SECRET`. */
  oauthClientSecret?: string;
}

const fileOf = (dataDir: string) => join(dataDir, 'jira.json');

export function readJira(dataDir: string): JiraSettings {
  try {
    const path = fileOf(dataDir);
    if (!isFile(path)) return {};
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as JiraSettings;
  } catch {
    return {};
  }
}

export function writeJira(dataDir: string, settings: JiraSettings): void {
  const clean: JiraSettings = {};
  if (settings.credential !== undefined) clean.credential = settings.credential;
  if (settings.defaultJql !== undefined && settings.defaultJql.trim() !== '') {
    clean.defaultJql = settings.defaultJql.trim();
  }
  if (settings.oauthClientSecret !== undefined && settings.oauthClientSecret.trim() !== '') {
    clean.oauthClientSecret = settings.oauthClientSecret.trim();
  }
  if (Object.keys(clean).length === 0) {
    rmSync(fileOf(dataDir), { force: true });
    return;
  }
  writeJsonFile(fileOf(dataDir), clean, 0o600);
}

export function clearJiraCredential(dataDir: string): void {
  const current = readJira(dataDir);
  if (current.credential === undefined) return;
  const next: JiraSettings = {};
  if (current.defaultJql !== undefined) next.defaultJql = current.defaultJql;
  writeJira(dataDir, next);
}

/**
 * Status summary for the UI. Never returns the token itself; shows only the
 * fields the page can safely display.
 */
export interface JiraStatus {
  connected: boolean;
  kind?: 'atlassian_oauth' | 'atlassian_api_token';
  siteName?: string;
  baseUrl?: string;
  email?: string;
  expiresAt?: string;
  defaultJql?: string;
  /** True when an OAuth client secret is stored (via UI or env). Never carries the secret itself. */
  oauthSecretSaved: boolean;
}

export function jiraStatus(dataDir: string): JiraStatus {
  const s = readJira(dataDir);
  const out: JiraStatus = {
    connected: s.credential !== undefined,
    oauthSecretSaved:
      (s.oauthClientSecret !== undefined && s.oauthClientSecret.trim() !== '') ||
      (process.env['ATLASSIAN_CLIENT_SECRET'] !== undefined &&
        process.env['ATLASSIAN_CLIENT_SECRET'].trim() !== ''),
  };
  if (s.defaultJql !== undefined) out.defaultJql = s.defaultJql;
  if (s.credential === undefined) return out;
  out.kind = s.credential.kind;
  if (s.credential.kind === 'atlassian_oauth') {
    out.siteName = s.credential.siteName;
    out.expiresAt = s.credential.expiresAt;
  } else {
    out.baseUrl = s.credential.baseUrl;
    out.email = s.credential.email;
  }
  return out;
}

const SITE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?\.atlassian\.net$/;

/**
 * `https://<site>.atlassian.net` for an address that is exactly that (a trailing slash is fine), else undefined. An API
 * token goes in the Authorization header of every request to this address, so nothing else may pass: not `http:`, not
 * another host (the REST transport builds `https://<rest>`, so `https://evil.example\@acme.atlassian.net`, which reads as
 * host evil.example, would have sent the token there), not a user part (`https://x@evil.example`), not a path, port,
 * query or `x.atlassian.net.` with a trailing dot.
 */
export function jiraSiteUrl(raw: string): string | undefined {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  const plain = u.protocol === 'https:' && !u.username && !u.password && !u.port && !u.search && !u.hash && u.pathname === '/';
  return plain && SITE.test(u.hostname) ? u.origin : undefined;
}

// The messages are fixed texts: a zod issue never carries the value, so no token reaches an error.
const ApiTokenInput = z.object({
  baseUrl: z
    .string()
    .trim()
    .refine((s) => jiraSiteUrl(s) !== undefined, 'baseUrl must be https://<site>.atlassian.net'),
  email: z.string().trim().email(),
  token: z.string().trim().min(1, 'token is required'),
  defaultJql: z.string().trim().optional(),
});

/** Saves the API-token credential (the route and `lr-import jira-login` both call this), keeping what else is in jira.json. */
export function saveApiToken(dataDir: string, input: unknown): Result<JiraStatus> {
  const parsed = ApiTokenInput.safeParse(input);
  if (!parsed.success) return { ok: false, status: 400, error: parsed.error.issues.map((i) => i.message).join('; ') };
  const { baseUrl, email, token, defaultJql } = parsed.data;
  writeJira(dataDir, {
    ...readJira(dataDir),
    credential: { kind: 'atlassian_api_token', baseUrl: jiraSiteUrl(baseUrl)!, email, token },
    ...(defaultJql ? { defaultJql } : {}),
  });
  return { ok: true, value: jiraStatus(dataDir) };
}
