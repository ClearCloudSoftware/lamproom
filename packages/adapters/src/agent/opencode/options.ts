/**
 * RunSpec -> what one `opencode serve` run needs: the server's env (with the
 * run's whole config injected), the session's permission rules, and the
 * prompt. Pure: the provider supplies paths and secrets in `base`.
 */
import { pathToFileURL } from 'node:url';
import { effortsFrom, renderPrompt } from '@lamproom/core';
import type { Effort, ProviderModel, RunSpec } from '@lamproom/core';
import type { Config, PermissionRule, Provider } from '@opencode-ai/sdk/v2';
import { NO_TIME_LIMIT_MS } from '../claude/options.ts';
import { rulesToConfig, toPermissionRules } from './permissions.ts';

export interface LaunchBase {
  env: NodeJS.ProcessEnv;
  /** A fresh scratch dir: the server's XDG_CONFIG_HOME, so the owner's ~/.config/opencode stays out. */
  configHome: string;
  password: string;
  /** Absolute path of guard-plugin.ts. */
  guardPlugin: string;
}

/** OpenCode's own credentials: the only OPENCODE_* variables a run inherits. */
const OPENCODE_CREDENTIALS = ['OPENCODE_API_KEY', 'OPENCODE_AUTH_CONTENT'];
const ANTHROPIC_KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];

export interface OpencodePrompt {
  model: { providerID: string; modelID: string };
  system?: string;
  parts: [{ type: 'text'; text: string }];
}

/** "providerID/modelID", split on the first slash: OpenRouter model ids contain slashes. */
export function splitModel(id: string): { providerID: string; modelID: string } {
  const slash = id.indexOf('/');
  if (slash < 1) throw new Error(`OpenCode model id must be "providerID/modelID", got '${id}'`);
  return { providerID: id.slice(0, slash), modelID: id.slice(slash + 1) };
}

/** The variant names a model offers; none when the provider or model is not in the list. */
export function variantsOf(providers: Provider[], providerID: string, modelID: string): string[] {
  return Object.keys(providers.find((p) => p.id === providerID)?.models[modelID]?.variants ?? {});
}

/** Every model of every provider, as "providerID/modelID"; its variants that are efforts are its efforts. */
export function modelsFromProviders(providers: Provider[]): ProviderModel[] {
  return providers.flatMap((p) =>
    Object.values(p.models).map((m) => ({ id: `${p.id}/${m.id}`, name: m.name, efforts: effortsFrom(Object.keys(m.variants ?? {})) })),
  );
}

/** Effort maps onto a model variant only when the model offers one of that name. */
export function pickVariant(effort: Effort | undefined, variants: string[]): string | undefined {
  return effort && variants.includes(effort) ? effort : undefined;
}

/**
 * The env of every `opencode serve` Lamproom starts: the owner's OPENCODE_* settings (extra config, OPENCODE_PERMISSION,
 * sharing, experiments) would change what the run may do, so only OpenCode's credentials pass. An inherited Anthropic
 * key would silently bill the API for an anthropic/... model, so it stays out as on the Claude adapter.
 */
export function serverEnv(inheritedEnv: NodeJS.ProcessEnv, configHome: string): NodeJS.ProcessEnv {
  const keep = (k: string) => (k.startsWith('OPENCODE_') ? OPENCODE_CREDENTIALS.includes(k) : !ANTHROPIC_KEYS.includes(k));
  const inherited = Object.fromEntries(Object.entries(inheritedEnv).filter(([k]) => keep(k)));
  return {
    ...(inherited as NodeJS.ProcessEnv), // a cast for the web app's typecheck: Next's types require NODE_ENV of ProcessEnv
    XDG_CONFIG_HOME: configHome,
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    // ~/.agents/skills would load beside the step's, and one of the same name could stand in for its skill.
    OPENCODE_DISABLE_EXTERNAL_SKILLS: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
  };
}

/** `spec.model` must already be resolved to "providerID/modelID". */
export function buildLaunch(
  spec: RunSpec,
  base: LaunchBase,
): { env: NodeJS.ProcessEnv; config: Config; permission: PermissionRule[]; prompt: OpencodePrompt } {
  const packs = spec.capabilities ?? [];
  const tools = spec.tools ?? [];
  // OpenCode finds every SKILL.md below a path, except in hidden folders, which a plugin's own skill paths can name.
  const skills = packs.flatMap(({ mount: m }) => (m.kind === 'plugin_dir' ? (m.skills ?? ['skills']).map((s) => `${m.path}/${s}`) : []));

  const permission = toPermissionRules(spec);
  // Native packs go first: the keys set below replace theirs, so no pack can drop the permission rules,
  // the guard plugin, ask_user or the step limits.
  const config: Config = Object.assign({}, ...packs.flatMap((p) => (p.mount.kind === 'native' ? [p.mount.config] : [])), {
    permission: rulesToConfig(permission),
    // A rejected permission ends the turn by default; keep the agent going so it can take another route.
    // A tool call may wait on a human (ask_user) for as long as they take.
    experimental: { continue_loop_on_deny: true, mcp_timeout: NO_TIME_LIMIT_MS },
    // Titles and summaries too: every call a step makes is on its own approved model, which the egress proxy allows.
    small_model: spec.model,
  });
  if (tools.length) {
    config.mcp = Object.fromEntries(
      tools.map((t) => [
        t.name,
        {
          type: 'local' as const,
          command: [t.command, ...(t.args ?? [])],
          ...(t.env && { environment: t.env }),
          enabled: true,
          timeout: NO_TIME_LIMIT_MS,
        },
      ]),
    );
  }
  if (skills.length) config.skills = { paths: skills };
  if (spec.limits?.maxTurns) {
    // Every agent, so subagents (general, explore) cannot loop past the run's limit.
    const steps = spec.limits.maxTurns;
    config.agent = { build: { steps }, plan: { steps }, general: { steps }, explore: { steps } };
  }
  if (spec.guards) config.plugin = [pathToFileURL(base.guardPlugin).href];

  // OpenCode has no Claude plugin namespace: a "/plugin:slug" invocation becomes an instruction to use the skill.
  const { invocation, ...parts } = spec.prompt;
  const slug = invocation?.replace(/^\//, '').split(':').pop();
  const text = renderPrompt({ ...parts, invocation: slug && `Use the "${slug}" skill.` });

  const system = [spec.systemPrompt, ...packs.map((p) => (p.mount.kind === 'system_prompt' ? p.mount.text : undefined))]
    .filter(Boolean)
    .join('\n\n');

  const env: NodeJS.ProcessEnv = {
    ...serverEnv(base.env, base.configHome),
    OPENCODE_SERVER_PASSWORD: base.password,
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
  };
  if (spec.guards) env.LAMPROOM_GUARDS = JSON.stringify(spec.guards);

  return {
    env,
    config,
    permission,
    prompt: { model: splitModel(spec.model), ...(system && { system }), parts: [{ type: 'text', text }] },
  };
}
