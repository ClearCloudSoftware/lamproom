// Lamproom's desktop shell: starts the Next server with the system `node` and opens a window onto it.
// The server keeps the system node so `flow-start`'s `spawn(process.execPath, …)` still runs lr-run-flow with it.
import { app, BrowserWindow, dialog, powerMonitor, session, shell } from 'electron';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fullPath } from './path.js';
import { describeRuns, liveRuns } from './quit.js';

// Before anything spawns: the server, and every run it starts, inherit this PATH.
process.env.PATH = fullPath();
// Runs the app starts carry this pid, and stop as the page's Stop would once the app is gone.
process.env.LAMPROOM_APP_PID = String(process.pid);

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv.includes('--dev') ? 'dev' : 'start';
const HOST = '127.0.0.1'; // in the flows API's localhost set, and off the network

// A fixed port keeps the origin, and so the pages' localStorage, the same from one launch to the next.
const listenOn = (port) =>
  new Promise((resolve) => {
    const s = createServer()
      .once('error', () => resolve(undefined))
      .listen(port, HOST, () => {
        const got = s.address().port;
        s.close(() => resolve(got));
      });
  });
const PORT = String(process.env.LAMPROOM_PORT ?? 5267);
// `listen` throws on a value that is not a port, which would leave the app with no window and no word: checked before it starts.
const badPort = !/^\d+$/.test(PORT) || Number(PORT) < 1 || Number(PORT) > 65535;
const pickPort = async () => (await listenOn(Number(PORT))) ?? (await listenOn(0));

const fail = (message) => {
  dialog.showErrorBox('Lamproom could not start', message);
  app.exit(1);
};

let server;

async function serve(port) {
  const next = join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
  server = spawn('node', [next, mode, '-H', HOST, '-p', String(port)], { cwd: root, stdio: 'inherit', windowsHide: true });
  server.once('error', (e) => fail(`Could not run node: ${e.message}. Lamproom needs node on PATH.`));
  server.once('exit', (code) => {
    server = undefined;
    fail(`The Next server stopped (exit ${code}).${mode === 'start' ? ' Run `pnpm build` first.' : ''}`);
  });
  const url = `http://${HOST}:${port}`;
  // ponytail: polls instead of reading Next's "Ready" line; a dev compile can take a while, hence the long wait.
  for (const end = Date.now() + 120_000; Date.now() < end && server; ) {
    if (await fetch(url, { method: 'HEAD' }).then(() => true, () => false)) return url;
    await new Promise((r) => setTimeout(r, 300));
  }
  if (server) fail(`The Next server did not answer at ${url} within two minutes.`);
}

let appUrl; // the one origin a window may show; set before the first window opens
// Only these schemes go to the system; the docs page links Obsidian, so it is here.
const EXTERNAL = new Set(['https:', 'http:', 'mailto:', 'obsidian:']);
const ours = (to) => {
  try {
    return new URL(to).origin === appUrl;
  } catch {
    return false;
  }
};
const handOver = (to) => {
  try {
    if (EXTERNAL.has(new URL(to).protocol)) shell.openExternal(to);
  } catch {} // not a URL: dropped
};

let mainWin; // the window `open` made; the dialog hangs off it
function open(url) {
  const win = (mainWin = new BrowserWindow({
    width: 1440,
    height: 900,
    title: 'Lamproom',
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }, // no preload script, so the sandbox costs nothing
  }));
  win.once('ready-to-show', () => win.show());
  win.on('session-end', () => (quitOk = true)); // Windows log-off or shut-down must never wait on the dialog
  // Closing the main window is a quit like Cmd+Q: it asks first, and Cancel leaves the window as it was. Popups close freely.
  win.on('close', (e) => {
    if (quitOk) return;
    e.preventDefault();
    app.quit();
  });
  win.loadURL(url);
}

// Quitting stops the runs the app started (`will-quit`, below), so with any of them going it asks first. Runs started
// from a terminal or by another server don't watch this app and keep going: the dialog only counts them.
let quitOk = false; // the person agreed, or none of the app's runs was going: let the quit through
let asking = false; // a dialog is open: a second Cmd+Q does not stack another
async function askBeforeQuit() {
  const runs = await liveRuns(appUrl);
  try {
    const words = describeRuns(runs, process.pid); // undefined when no run would stop: nothing to ask
    if (words) {
      // A sheet needs a window that is on screen; a hidden or minimized parent could keep it from ever showing.
      const win = mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized() ? mainWin : undefined;
      const options = { type: 'warning', title: 'Lamproom', ...words, buttons: ['Stop them and quit', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true };
      const { response } = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
      if (response !== 0) return;
    }
  } catch {} // a dialog that fails (its window went away), or a list that can't be described, must not leave Cmd+Q dead: quit
  quitOk = true;
  app.quit();
}
app.on('before-quit', (e) => {
  if (quitOk || !appUrl) return; // before the window opens there is nothing to ask about
  e.preventDefault();
  if (asking) return;
  asking = true;
  askBeforeQuit().finally(() => (asking = false));
});

// Guards every web contents, not just the first window. Links to other sites open in the default browser, never inside the app.
app.on('web-contents-created', (_e, contents) => {
  contents.setWindowOpenHandler(({ url: to }) => {
    if (ours(to)) return { action: 'allow' };
    handOver(to);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e, to) => {
    if (ours(to)) return;
    e.preventDefault();
    handOver(to);
  });
  // An own page that redirects out (the Jira sign-in's start) goes to the browser too; preventing it stops the navigation.
  contents.on('will-redirect', (e, to) => {
    if (ours(to)) return;
    e.preventDefault();
    if (e.isMainFrame) handOver(to);
  });
  contents.on('will-attach-webview', (e) => e.preventDefault()); // the app has no <webview>; none may be made
});

app.on('window-all-closed', () => app.quit()); // ponytail: quits on macOS too; the server dies with the window, and the app's runs notice within a second and stop within a few (`watchStop`)
app.on('will-quit', () => {
  if (!server) return;
  server.removeAllListeners('exit');
  if (process.platform !== 'win32') return server.kill();
  // Windows: a kill ends `next` alone, so its whole tree goes, the runs it started too (D-15 (a): `--resume` continues them).
  spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { windowsHide: true });
});

// The API refuses writes without this install's key. The server makes `<data>/api-key` before it answers, so it is
// there once `serve` returns; the window gets it as the cookie the printed link would set.
async function handKey(url) {
  const data = process.env.LAMPROOM_DATA_DIR ? resolve(root, process.env.LAMPROOM_DATA_DIR) : join(root, 'data');
  const file = join(data, 'api-key');
  let value;
  try {
    value = readFileSync(file, 'utf8').trim();
  } catch (e) {
    return fail(`Could not read Lamproom's key at ${file}: ${e.message}`);
  }
  await session.defaultSession.cookies.set({ url, name: 'lamproom_key', value, httpOnly: true, sameSite: 'strict', path: '/' });
  return true;
}

// One instance: a second launch would start a second server, scheduler and Slack escalation on the same data folder.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return; // still starting
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(async () => {
    // Clipboard writes (Copy buttons) only, and only for the app's own pages: `requestingUrl` is the asking frame's page.
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) => cb(permission === 'clipboard-sanitized-write' && ours(details.requestingUrl)));
    // The checks pages run without asking (navigator.permissions, a few APIs) get the same answer.
    session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => permission === 'clipboard-sanitized-write' && ours(origin));
    powerMonitor.on('shutdown', () => (quitOk = true)); // a system shutdown must never wait on the dialog
    if (badPort) return fail(`LAMPROOM_PORT is ${JSON.stringify(PORT)}, which is not a port. Set it to a whole number from 1 to 65535, or remove it to use Lamproom's usual port.`);
    const url = await serve(await pickPort());
    if (url && (await handKey(url))) {
      appUrl = new URL(url).origin; // as `ours` compares: port 80 drops out of an origin
      open(url);
    }
  });
}
