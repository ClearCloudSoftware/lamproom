/**
 * Runs once as the Next server starts: this install's API key, made if missing, and the link that hands it to a
 * browser (`app/api/flows/key.ts`, `proxy.ts`); the knowledge assets' scheduler, which rebuilds a project's maps when its base
 * branch moves or once a day (`knowledge-run.ts`), and escalation, which keeps Slack connected and posts questions
 * that waited too long (`escalation.ts`); imports a restart cut off, ended as failed (`failRunningImports`); and each agent CLI's model list, saved in the background (`agent-models.ts`).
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
  // A clone runs in a process group of its own, so the server's end doesn't reach it. Next's server handles SIGINT and
  // SIGTERM itself and leaves through process.exit (start-server.js), so 'exit' covers both; it is synchronous, as
  // stopClones is. Once only: start() runs again when the dev server reloads.
  await step('clones stop with the server', async () => {
    const g = globalThis as { __lrCloneExit?: boolean };
    if (g.__lrCloneExit) return;
    g.__lrCloneExit = true;
    const { stopClones } = await import('./packages/cli/src/clone.ts');
    process.on('exit', stopClones);
  });
  await step("Lamproom's API key", async () => {
    const { apiKey } = await import('./app/api/flows/key.ts');
    console.log(`Lamproom: open http://127.0.0.1:${process.env.PORT ?? 3000}/?key=${apiKey()}`);
  });
  const { join } = await import('node:path');
  const { dataDir, runsDir } = await import('./app/api/flows/local.ts');
  await step('imports a restart cut off', async () => {
    const { failRunningImports, openDb } = await import('./packages/cli/src/storage.ts');
    failRunningImports(openDb(join(dataDir(), 'lamproom.db')), 'Lamproom restarted during the import; import again');
  });
  const { startScheduler } = await import('./packages/cli/src/knowledge-run.ts');
  startScheduler(dataDir(), runsDir());
  const { startEscalation } = await import('./packages/cli/src/escalation.ts');
  startEscalation(dataDir(), runsDir());
  const { listAllAgentModels } = await import('./packages/cli/src/agent-models.ts');
  void listAllAgentModels(dataDir()); // in the background: a CLI that is slow to answer must not delay the start
}
