// What the desktop app tells you when you quit with runs going. No Electron import, so `node --test` can load it.
const MAX_LINES = 6;
const NOTE = 'Quitting stops the runs Lamproom started. Resume them later from the runs page; they continue where they stopped.';

/** The runs still going on the server at `url`; nothing when it does not answer, so a hung server never traps you in the app. */
export async function liveRuns(url, fetchFn = fetch) {
  try {
    const res = await fetchFn(`${url}/api/runs?live=1`, { signal: AbortSignal.timeout(3000) });
    if (res.status !== 200) return [];
    const runs = await res.json();
    return Array.isArray(runs) ? runs : [];
  } catch {
    return [];
  }
}

// A run folder's flow.json can be written by an agent, and a folder name can hold a newline: one line, no control characters, bounded.
const text = (x) => {
  try {
    return String(x ?? '');
  } catch {
    return ''; // an object whose toString throws
  }
};
const clean = (x) => text(x).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').slice(0, 80);
// The folder's last part, whichever way the OS writes the path.
const base = (folder) => clean(String(folder ?? '').split(/[\\/]/).filter(Boolean).pop());

/** The dialog's words for these runs. */
export function describeRuns(runs) {
  const lines = runs.slice(0, MAX_LINES).map((r) => `${clean(r.flow)} in ${base(r.folder)} (${r.status === 'waiting' ? 'waiting for you' : clean(r.status)})`);
  if (runs.length > MAX_LINES) lines.push(`and ${runs.length - MAX_LINES} more`);
  return { message: runs.length === 1 ? '1 run is still going' : `${runs.length} runs are still going`, detail: `${lines.join('\n')}\n\n${NOTE}` };
}
