/**
 * The repo analyst's proposal (`internal/repo-analyst/SKILL.md` §3): its stack, its toolchains, its check command and
 * the network hosts its sandbox must reach. The agent read an untrusted repo, so its file is read as untrusted input: only the
 * skill's shape, one-line commands, plain host names, and short lists. No Node imports: the pages use this;
 * `analysis-run.ts` reads it from a run.
 */
import { z } from 'zod';
import type { ProjectView } from './projects.ts';
import { LANGUAGES, PLAIN_VERSION, type Language } from './box-image.ts';

export type Level = 'high' | 'medium' | 'low';
export interface ProposedHost { host: string; evidence: string[]; custom: boolean }
/** A language the project builds with, the version it pins (null: none, or not a plain one) and the files that show it. */
export interface Toolchain { language: Language; version: string | null; evidence: string[] }
/** A null value: the analyst found nothing to go on, and says why in `notes`. */
export interface Proposal {
  stack: string[] | null;
  checkCommand: string | null;
  /** What starts the app on `$PORT`; null when there is none, and for an analysis from before it was asked. */
  appCommand: string | null;
  networkHosts: ProposedHost[] | null;
  /** In order of importance; `[]` when the file has none. */
  toolchains: Toolchain[];
  evidence: { stack: string[]; checkCommand: string[]; appCommand: string[] };
  confidence: { stack?: Level; checkCommand?: Level; appCommand?: Level; networkHosts?: Level };
  notes: string;
}

/**
 * An analysis as the pages show it: `running` while its run goes; `done` with the proposal; `failed` or `paused`
 * with why. `spentUsd`: what the run has cost.
 */
export interface AnalysisView { run: string; status: 'running' | 'done' | 'failed' | 'paused'; spentUsd: number; error?: string; proposal?: Proposal }

/** A DNS name: letters, digits and hyphens in dotted labels; no scheme, path or port. */
export const HOST = /^(?=.{1,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/i;
export const MAX_HOSTS = 20;

/**
 * The public registries of the skill's table (SKILL.md §2). Any other host is custom: it widens the sandbox, so the
 * page marks it, whatever the agent said, as a hostile repo can steer what the agent says.
 */
export const REGISTRY_HOSTS = new Set([
  'registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org', 'index.crates.io', 'static.crates.io', 'proxy.golang.org', 'sum.golang.org',
  'repo.maven.apache.org', 'plugins.gradle.org', 'rubygems.org', 'api.nuget.org', 'repo.packagist.org',
]);

/** Text a person reads before approving it: no control, format (bidi, zero-width) or line/paragraph separator characters. */
export const VISIBLE = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
const INVISIBLE = 'only characters a person can see: no control, bidi or zero-width characters, and one line';

const level = z.enum(['high', 'medium', 'low']).optional();
const evidence = z.array(z.string().max(300)).max(20).default([]);
const Shape = z.object({
  stack: z.object({
    value: z.array(z.string().trim().min(1).max(40).regex(VISIBLE, { error: INVISIBLE })).transform((l) => [...new Set(l)]).refine((l) => l.length <= 12, { error: 'at most 12 entries' }).nullable(),
    evidence,
    confidence: level,
  }),
  check_command: z.object({
    value: z.string().trim().min(1).max(500).regex(VISIBLE, { error: INVISIBLE }).nullable(),
    evidence,
    confidence: level,
  }),
  // absent in an analysis from before the app command was asked: none
  app_command: z
    .object({ value: z.string().trim().min(1).max(500).regex(VISIBLE, { error: INVISIBLE }).nullable(), evidence, confidence: level })
    .default({ value: null, evidence: [] }),
  network_hosts: z.object({
    value: z
      .array(z.object({ host: z.string().regex(HOST, { error: 'a host name, with no scheme, path or port' }).transform((h) => h.toLowerCase()), evidence, custom: z.boolean().default(false) }))
      // each host once (the first kept), before the limit, so repeats don't use it up
      .transform((l) => l.filter((h, i) => l.findIndex((x) => x.host === h.host) === i))
      .refine((l) => l.length <= MAX_HOSTS, { error: `at most ${MAX_HOSTS} hosts` })
      .nullable(),
    confidence: level,
  }),
  // per entry, never refusing the proposal: an unknown language drops its entry, a version that is not plain becomes null
  toolchains: z
    .unknown()
    .optional()
    // not an array: none; more than 12: the first 12
    .transform((v): Toolchain[] =>
      (Array.isArray(v) ? v.slice(0, 12) : []).flatMap((e: unknown) => {
        const t = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
        const language = typeof t.language === 'string' ? t.language.toLowerCase() : '';
        if (!(LANGUAGES as readonly string[]).includes(language)) return [];
        const version = typeof t.version === 'string' && PLAIN_VERSION.test(t.version) ? t.version : null;
        const ev = evidence.safeParse(t.evidence);
        return [{ language: language as Language, version, evidence: ev.success ? ev.data : [] }];
      }),
    ),
  notes: z.string().default(''),
});

const WRONG = 'the proposal is not in the shape the analyst writes: ';

/** The analyst's file, read: its JSON object (a ```json fence around it is allowed), or why it is refused. */
export function parseProposal(text: string): { ok: true; proposal: Proposal } | { ok: false; error: string } {
  const body = text.trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, '$1');
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return { ok: false, error: `${WRONG}not JSON` };
  }
  const r = Shape.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0];
    return { ok: false, error: `${WRONG}${i.path.join('.') || 'the file'}: ${i.message}` };
  }
  const p = r.data;
  return {
    ok: true,
    proposal: {
      stack: p.stack.value,
      checkCommand: p.check_command.value,
      appCommand: p.app_command.value,
      networkHosts: p.network_hosts.value?.map((h) => ({ ...h, custom: h.custom || !REGISTRY_HOSTS.has(h.host) })) ?? null,
      toolchains: p.toolchains,
      evidence: { stack: p.stack.evidence, checkCommand: p.check_command.evidence, appCommand: p.app_command.evidence },
      confidence: { stack: p.stack.confidence, checkCommand: p.check_command.confidence, appCommand: p.app_command.confidence, networkHosts: p.network_hosts.confidence },
      notes: p.notes.slice(0, 1000),
    },
  };
}

/**
 * What a finished analysis proposes that the project does not hold yet: its check command and app command, when they differ, and the
 * hosts not in the project's list. The warnings point here, as the proposal is accepted on the Overview only.
 */
export function analysisPending(p: Pick<ProjectView, 'checkCommand' | 'appCommand' | 'networkHosts' | 'analysed'>): { checkCommand?: string; appCommand?: string; hosts: string[] } {
  const proposal = p.analysed?.status === 'done' ? p.analysed.proposal : undefined;
  const have = new Set((p.networkHosts ?? []).map((h) => h.toLowerCase()));
  const hosts = (proposal?.networkHosts ?? []).map((h) => h.host).filter((h) => !have.has(h.toLowerCase()));
  return {
    ...(proposal?.checkCommand && proposal.checkCommand !== p.checkCommand && { checkCommand: proposal.checkCommand }),
    ...(proposal?.appCommand && proposal.appCommand !== p.appCommand && { appCommand: proposal.appCommand }),
    hosts,
  };
}

/** Each proposal the project already holds: its check and app commands equal, every proposed host in its list. */
export function analysisAccepted(p: Pick<ProjectView, 'checkCommand' | 'appCommand' | 'networkHosts' | 'analysed'>): { checkCommand: boolean; appCommand: boolean; networkHosts: boolean } {
  const proposal = p.analysed?.proposal;
  const hosts = new Set((p.networkHosts ?? []).map((h) => h.toLowerCase()));
  return {
    checkCommand: !!proposal?.checkCommand && proposal.checkCommand === p.checkCommand,
    appCommand: !!proposal?.appCommand && proposal.appCommand === p.appCommand,
    networkHosts: !!proposal?.networkHosts?.length && proposal.networkHosts.every((h) => hosts.has(h.host.toLowerCase())),
  };
}
