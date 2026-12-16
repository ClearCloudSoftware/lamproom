/**
 * Runs once as the Next server starts: this install's API key, made if missing, and the link that hands it to a
 * browser (`app/api/flows/key.ts`, `proxy.ts`); the knowledge assets' scheduler, which rebuilds a project's maps when its base
 * branch moves or once a day (`knowledge-run.ts`), and escalation, which keeps Slack connected and posts questions
 * that waited too long (`escalation.ts`); the scheduled Jira syncs of projects whose task source is automatic (`app/api/jira/sync.ts`); the dispatcher, which starts ready-for-agent cards (`app/api/runs/dispatch.ts`), after cards a restart left starting go back to backlog; imports a restart cut off, ended as failed (`failRunningImports`); and each agent CLI's model list, saved in the background (`agent-models.ts`).
 */
export async function start() {
  // A step that throws is said and skipped: Next stops the server when register() throws, and the rest must start.
  // Writes still need the key; `refused` makes it on the first one if it could not be made here.
  const step = async (what: string, f: () => unknown) => {
    try {
      await f();
    } catch (e) {
      console.error(`-- ${what}: ${(e as Error).message}`);
    }
  };
  // A clone and a model listing run in process groups of their own, so the server's end doesn't reach them. Next's server
  // exits through process.exit on SIGINT and SIGTERM (start-server.js), but `next dev` kills it 100 ms after the signal if
  // it is not out by then, which skips 'exit' hooks; so they end on the signal too (it re-raises it when ours is the only
  // listener). The 'exit' hook comes with `endWithProcess`. start() runs again when the dev server reloads: once only.
  await step('child processes end with the server', async () => {
    (await import('./packages/adapters/src/exec/terminate.ts')).endChildrenOnSignals();
  });
  await step("Lamproom's API key", async () => {
    const { apiKey } = await import('./app/api/flows/key.ts');
    const { APP_PORT } = await import('./packages/cli/src/settings.ts');
    console.log(`Lamproom: open http://127.0.0.1:${process.env.PORT ?? APP_PORT}/?key=${apiKey()}`);
  });
  const { join } = await import('node:path');
  const { dataDir, runsDir } = await import('./app/api/flows/local.ts');
  await step('imports a restart cut off', async () => {
    const { failRunningImports, openDb } = await import('./packages/cli/src/storage.ts');
    failRunningImports(openDb(join(dataDir(), 'lamproom.db')), 'Lamproom restarted during the import; import again');
  });
  await step('cards a restart left starting', async () => {
    const { openDb, releaseStarting } = await import('./packages/cli/src/storage.ts');
    releaseStarting(openDb(join(dataDir(), 'lamproom.db')));
  });
  const { startScheduler } = await import('./packages/cli/src/knowledge-run.ts');
  startScheduler(dataDir(), runsDir());
  const { startEscalation } = await import('./packages/cli/src/escalation.ts');
  startEscalation(dataDir(), runsDir());
  await step('scheduled Jira syncs', async () => {
    (await import('./app/api/jira/sync.ts')).startJiraSync(dataDir());
  });
  await step('the dispatcher', async () => {
    (await import('./app/api/runs/dispatch.ts')).startDispatcher();
  });
  const { listAllAgentModels } = await import('./packages/cli/src/agent-models.ts');
  void listAllAgentModels(dataDir()); // in the background: a CLI that is slow to answer must not delay the start
}
