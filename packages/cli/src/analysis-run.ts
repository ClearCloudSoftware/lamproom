/**
 * The repo analyst as a run of its project: read from its run folder when a page asks, so nothing lives in the
 * server's memory and a restart loses nothing. `analysis.ts` holds the proposal's shape.
 */
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AnalysisView, parseProposal, type Proposal } from './analysis.ts';
import { readAppSettings } from './app-settings.ts';
import { readPlain } from './config.ts';
import { ARTIFACT_MAX_BYTES, readRun, type RunSummary } from './flow-logs.ts';
import { startRun } from './flow-start.ts';
import { internalFlowText } from './internal-steps.ts';
import { type Project, setAnalysisRun } from './projects.ts';
import { freeAnalystModel } from './settings.ts';

/** A proposal larger than this is not one the skill writes. */
const MAX_BYTES = 64 * 1024;

/**
 * The analysis whose run is `run` in `runsDir`, as it stands now. With the run's `summary` (from `listRuns`), its status
 * and spend come from that and the run is read in full only for a finished one's proposal.
 */
/** The project's latest analysis's proposal, when it finished; undefined when there is none or its run can't be read. */
export function proposalOf(runsDir: string, project: Pick<Project, 'analysis'>): Proposal | undefined {
  if (!project.analysis) return undefined;
  try {
    const v = analysisView(runsDir, project.analysis.run);
    return v.status === 'done' ? v.proposal : undefined;
  } catch {
    return undefined; // a run folder that can't be read: as if there were no analysis
  }
}

export function analysisView(runsDir: string, run: string, summary?: RunSummary): AnalysisView {
  const s = summary ?? readRun(runsDir, run);
  if (!s) return { run, status: 'failed', spentUsd: 0, error: 'the run is gone' };
  const r = summary && s.status === 'done' ? readRun(runsDir, run) : s;
  if (!r) return { run, status: 'failed', spentUsd: 0, error: 'the run is gone' };
  const base = { run, spentUsd: r.spentUsd };
  if (r.status === 'starting' || r.status === 'running' || r.status === 'queued' || r.status === 'waiting') return { ...base, status: 'running' };
  if (r.status === 'paused') return { ...base, status: 'paused', error: 'the run paused; see its page' };
  if (r.status === 'failed') return { ...base, status: 'failed', error: 'the run failed' };
  const file = 'artifacts' in r ? r.artifacts.find((a) => a.type === 'proposal') : undefined;
  if (!file) return { ...base, status: 'failed', error: 'the analyst wrote no proposal' };
  if (statSync(file.file).size > MAX_BYTES) return { ...base, status: 'failed', error: `the proposal is larger than ${MAX_BYTES / 1024} KB` };
  const p = parseProposal(readPlain(file.file, ARTIFACT_MAX_BYTES) ?? '');
  return p.ok ? { ...base, status: 'done', proposal: p.proposal } : { ...base, status: 'failed', error: p.error };
}

/** The task the analyst runs on: its skill says the rest. */
export const ANALYST_TASK = 'Analyse this repository: propose its stack, its check command and the network hosts its sandbox must reach.';

/**
 * Starts the repo analyst on `project`: a run of the project like any other (its isolation, its monthly cap, the
 * folder lock), on the internal flow with the app's settings for it, and keeps the run's name on the record. It edits
 * nothing, so uncommitted changes do not stop it. A refusal keeps nothing and says lr-run-flow's words.
 */
export async function startAnalysis(dataDir: string, runsDir: string, project: Project, start = startRun): Promise<{ ok: true; run: string } | { ok: false; error: string }> {
  const dir = join(dataDir, 'internal');
  mkdirSync(dir, { recursive: true });
  const app = readAppSettings(dataDir);
  const cfg = app.internal['repo-analyst'];
  // A free or local model only replaces the default Claude setting; a refused free run stays refused (never falls back to a paid model).
  const free = cfg.adapter === 'claude-code' ? freeAnalystModel(app.opencodeModels) : null;
  writeFileSync(join(dir, 'repo-analyst.yaml'), internalFlowText('repo-analyst', cfg, free?.id));
  const r = await start(runsDir, dir, { flow: 'repo-analyst', folder: project.repoPath, task: ANALYST_TASK, allowDirty: true }, dataDir);
  if (!r.ok) return { ok: false, error: r.error };
  setAnalysisRun(dataDir, project.id, r.name);
  return { ok: true, run: r.name };
}
