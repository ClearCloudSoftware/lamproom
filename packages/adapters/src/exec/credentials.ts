/** Credentials a box knows by name: the host that gets the real value, and a fake of the shape the CLIs accept. */
export const CREDENTIALS: Record<string, { host: string; fake: string }> = {
  CLAUDE_CODE_OAUTH_TOKEN: { host: 'api.anthropic.com', fake: `sk-ant-oat01-${'0'.repeat(86)}` },
  OPENROUTER_API_KEY: { host: 'openrouter.ai', fake: `sk-or-v1-${'0'.repeat(64)}` },
};
