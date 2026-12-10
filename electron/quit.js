// What the desktop app tells you when you quit with runs going. No Electron import, so `node --test` can load it.
const MAX_LINES = 6;
const NOTE = 'Quitting stops the runs this app started. Resume them later from the runs page; they continue where they stopped.';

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
const base = (folder) => clean(text(folder).split(/[\\/]/).filter(Boolean).pop());

/**
 * The dialog's words for the live `runs`, or undefined when quitting stops none of them. Only a run whose `appPid` is
 * this app's pid watches the app and stops when it goes; one with none (a terminal's, another server's, or a host.json
 * from before `appPid`) keeps going, and is only counted.
 */
export function describeRuns(runs, appPid) {
  const stopping = runs.filter((r) => r?.appPid !== undefined && r.appPid === appPid);
  if (!stopping.length) return undefined;
  const lines = stopping.slice(0, MAX_LINES).map((r) => `${clean(r.flow)} in ${base(r.folder)} (${r.status === 'waiting' ? 'waiting for you' : clean(r.status)})`);
  if (stopping.length > MAX_LINES) lines.push(`and ${stopping.length - MAX_LINES} more`);
  const others = runs.length - stopping.length;
  const going = others === 1 ? '1 other run keeps going after you quit: it was' : `${others} other runs keep going after you quit: they were`;
  return {
    message: stopping.length === 1 ? '1 run started in this app is still going' : `${stopping.length} runs started in this app are still going`,
    detail: [lines.join('\n'), ...(others ? [`${going} started outside this app, from a terminal or another Lamproom server.`] : []), NOTE].join('\n\n'),
  };
}
