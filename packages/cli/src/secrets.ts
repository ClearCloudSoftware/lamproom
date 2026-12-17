/**
 * The credentials Lamproom keeps: `secrets.json` in its data folder, apart from `settings.json` so no page ever reads
 * it, owner-only where the OS has file modes. One key per credential; setting or removing one keeps the others.
 * Under `projects` each project keeps its own environment variables for a workspace preview's app: `{ [projectId]: { [NAME]: value } }`.
 */
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { HOME_ENV, KIT_ENV } from '@lamproom/adapters';
import { isFile, writeJsonFile } from './config.ts';

/** An environment variable name that holds a credential: shell steps run without these (`flow-exec.ts`). */
export const SECRET_NAME = /_(KEY|TOKEN|SECRET|PASSWORD)$/i;
/**
 * Text that looks like it holds a credential: a name like SECRET_NAME's, a word like password followed by `:` or `=`,
 * a known token's prefix (OpenAI and OpenRouter, Slack, GitHub, AWS, Google), or a private key's armour.
 */
// ponytail: a few known shapes, not entropy scanning; a secret of another shape still gets through
const SECRET_TEXT = new RegExp(
  [
    `\\w${SECRET_NAME.source.replace('$', '\\b')}`,
    '\\b(password|passwd|passphrase|token|secret|api[ _-]?key)\\s*[:=]',
    '\\b(sk-[\\w-]{16,}|xox[abpr]-\\S+|xapp-\\S+|gh[pousr]_\\w{20,}|github_pat_\\w+|AKIA[0-9A-Z]{16}|AIza[\\w-]{30,})',
    '-----BEGIN [A-Z ]*PRIVATE KEY',
  ].join('|'),
  'i',
);
export const looksSecret = (text: string) => SECRET_TEXT.test(text);

/** `openrouter`: OpenCode's key; `claudeToken`: Claude's `claude setup-token` token; `slackBot` (`xoxb-`) and `slackApp` (`xapp-`, Socket Mode): Slack escalation's. */
export type SecretName = 'openrouter' | 'claudeToken' | 'slackBot' | 'slackApp';

const fileOf = (dataDir: string) => join(dataDir, 'secrets.json');
const readAll = (dataDir: string): Record<string, unknown> => {
  try {
    const s = isFile(fileOf(dataDir)) ? JSON.parse(readFileSync(fileOf(dataDir), 'utf8')) : {};
    return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
  } catch {
    return {}; // ponytail: a file that does not parse counts as empty; only this module writes it
  }
};

export function readSecret(dataDir: string, name: SecretName): string | undefined {
  const v = readAll(dataDir)[name];
  return typeof v === 'string' ? v : undefined;
}

/** Sets `name`, or deletes it for null; the file goes once nothing is left in it. */
export function setSecret(dataDir: string, name: SecretName, value: string | null): void {
  const all = readAll(dataDir);
  if (value === null) delete all[name];
  else all[name] = value;
  save(dataDir, all);
}

const PROJECT_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** Names the preview's own environment owns: the box's fixed variables, the kit's and home's, the proxy's in any case. */
const RESERVED = new Set(['PATH', 'HOME', 'PORT', 'SHELL', 'CLAUDE_CONFIG_DIR', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', ...Object.keys(KIT_ENV), ...Object.keys(HOME_ENV)]);

/** Undefined when `name` can be a project secret, else one line saying why not. */
export function secretNameProblem(name: string): string | undefined {
  if (!PROJECT_NAME.test(name)) return `${JSON.stringify(name)} is not a variable name: letters, digits and _, not starting with a digit, at most 64 characters`;
  const up = name.toUpperCase();
  if (RESERVED.has(up) || up.startsWith('LAMPROOM_')) return `${name} is set by Lamproom or the box; pick another name`;
  // DOCKER_HOST and the like would point the docker client that carries the secrets into the box somewhere else
  if (up.startsWith('DOCKER_')) return `${name} would steer Docker, which starts the box; pick another name`;
  if (name === '__proto__') return `${name} cannot be stored; pick another name`;
}

const projectsOf = (all: Record<string, unknown>): Record<string, Record<string, string>> => {
  const p = all.projects;
  return p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, Record<string, string>>) : {};
};
const save = (dataDir: string, all: Record<string, unknown>) => {
  if (Object.keys(all).length) writeJsonFile(fileOf(dataDir), all, 0o600);
  else rmSync(fileOf(dataDir), { force: true });
};

/** The project's secrets, name to value; none for a project that has none. */
export function projectSecrets(dataDir: string, projectId: string): Record<string, string> {
  const mine = projectsOf(readAll(dataDir))[projectId];
  return mine && typeof mine === 'object' ? Object.fromEntries(Object.entries(mine).filter(([, v]) => typeof v === 'string')) : {};
}

/** Sets a project's secret, or deletes it for null (any name: nothing is stored under a refused one). 1 to 8192 characters, no NUL. */
export function setProjectSecret(dataDir: string, projectId: string, name: string, value: string | null): { ok: true } | { ok: false; error: string } {
  if (value !== null) {
    const bad = secretNameProblem(name);
    if (bad) return { ok: false, error: bad };
    if (!value.length || value.length > 8192 || value.includes('\0')) return { ok: false, error: 'a value is 1 to 8192 characters, with no NUL' };
  }
  const all = readAll(dataDir);
  const projects = projectsOf(all);
  const mine = { ...projects[projectId] };
  if (value === null) delete mine[name];
  else mine[name] = value;
  if (Object.keys(mine).length) projects[projectId] = mine;
  else delete projects[projectId];
  if (Object.keys(projects).length) all.projects = projects;
  else delete all.projects;
  save(dataDir, all);
  return { ok: true };
}

/** Forgets every secret of a project (the project was removed). */
export function dropProjectSecrets(dataDir: string, projectId: string): void {
  const all = readAll(dataDir);
  if (!projectsOf(all)[projectId]) return;
  const projects = projectsOf(all);
  delete projects[projectId];
  if (Object.keys(projects).length) all.projects = projects;
  else delete all.projects;
  save(dataDir, all);
}
