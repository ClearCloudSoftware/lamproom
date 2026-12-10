import type { WorkspaceRow } from '../workspaces/api.ts';

/** One choice in New run's "Builds on" select: a task workspace the new one could start from. `disabled` is the reason it can't be picked. */
export interface BuildsOnOption {
  id: string;
  label: string;
  disabled?: string;
}

/** Why a workspace can't be built on yet; undefined when it can. The new branch starts at the tip of the committed work, so it must be idle and whole. */
const why = (r: WorkspaceRow): string | undefined =>
  r.state === 'running' ? 'a run is working in it' : r.state === 'dirty' ? 'it has uncommitted changes' : r.state === 'broken' ? 'its workspace is broken' : undefined;

/**
 * The workspaces New run can build on: ones that have commits and have not landed (a landed task is already in the
 * base), and not the task being typed. Running, dirty and broken ones are listed but disabled, with the reason.
 */
export function buildsOnOptions(rows: WorkspaceRow[], typed: string): BuildsOnOption[] {
  return rows
    .filter((r) => r.ahead > 0 && !r.landed && r.id !== typed)
    .map((r) => {
      const disabled = why(r);
      return { id: r.id, label: `${r.id} · ${r.ahead} commit${r.ahead === 1 ? '' : 's'}`, ...(disabled && { disabled }) };
    });
}

/** The select's whole state: the options, why it is locked (the typed task's workspace exists and keeps its own start), and the id a Start would send (none when locked or not pickable). */
export function buildsOn(rows: WorkspaceRow[], typed: string, picked: string): { options: BuildsOnOption[]; locked?: string; from: string } {
  const options = buildsOnOptions(rows, typed);
  if (rows.some((r) => r.id === typed)) return { options, locked: 'the workspace exists; it keeps its own start', from: '' };
  return { options, from: options.some((o) => o.id === picked && !o.disabled) ? picked : '' };
}
