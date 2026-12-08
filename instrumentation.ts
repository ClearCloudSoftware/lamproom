/**
 * Next calls register() in every runtime. The startup is Node only, in its own file so the Edge build never sees its
 * Node modules (Next's instrumentation guide), and is skipped while `next build` prerenders.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    await (await import('./instrumentation-node.ts')).start();
  }
}
