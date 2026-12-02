/**
 * Runs once as the Next server starts: this install's API key, made if missing, and the link that hands it to a
 * browser (`app/api/flows/key.ts`, `proxy.ts`); the knowledge assets' scheduler, which rebuilds a project's maps when its base
 * branch moves or once a day (`knowledge-run.ts`), and escalation, which keeps Slack connected and posts questions
 * that waited too long (`escalation.ts`); and each agent CLI's model list, saved in the background (`agent-models.ts`). Node only; not while `next build` prerenders.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.NEXT_PHASE === 'phase-production-build') return;
  const { apiKey } = await import('./app/api/flows/key.ts');
  console.log(`Lamproom: open http://localhost:${process.env.PORT ?? 3000}/?key=${apiKey()}`);
  const { startScheduler } = await import('./packages/cli/src/knowledge-run.ts');
  const { dataDir, runsDir } = await import('./app/api/flows/local.ts');
  startScheduler(dataDir(), runsDir());
  const { startEscalation } = await import('./packages/cli/src/escalation.ts');
  startEscalation(dataDir(), runsDir());
  const { listAllAgentModels } = await import('./packages/cli/src/agent-models.ts');
  void listAllAgentModels(dataDir()); // in the background: a CLI that is slow to answer must not delay the start
}
