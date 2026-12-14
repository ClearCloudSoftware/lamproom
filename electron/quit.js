// What the desktop app tells you when you quit with runs going. No Electron import, so `node --test` can load it.
const MAX_LINES = 6;
const NOTE = 'Quitting stops the runs this app started. Resume them later from the runs page; they continue where they stopped.';

/**
 * The runs still going on the server at `url`; undefined when the list can't be read (no answer within `ms`, an error,
 * something that isn't a list), so the dialog asks anyway and says so. A hung server never traps you: it gives up.
 */
export async function liveRuns(url, fetchFn = fetch, ms = 3000) {
  try {
    const res = await fetchFn(`${url}/api/runs?live=1`, { signal: AbortSignal.timeout(ms) });
    if (res.status !== 200) return undefined;
    const runs = await res.json();
    return Array.isArray(runs) ? runs : undefined;
  } catch {
    return undefined;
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
 * from before `appPid`) keeps going, and is only counted. `runs` undefined: the list couldn't be read, so it asks anyway.
 */
export function describeRuns(runs, appPid) {
  if (runs === undefined)
    return { message: "Lamproom couldn't read which runs are going", detail: [`Its server didn't send the list of runs, so runs started in this app may still be going.`, NOTE].join('\n\n') };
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
