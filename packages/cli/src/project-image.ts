/**
 * A run's project image: which one its boxes use (`chooseImage`), and whether Docker here can run it with Lamproom's
 * kit mounted (`prepareImage`). A project image that cannot be used refuses the run: it never falls back to `lamproom:cli`.
 */
import { execFile, spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { AGENT_STATE, KIT_IMAGE } from '@lamproom/adapters';
import type { Toolchain } from './analysis.ts';
import { analysisView } from './analysis-run.ts';
import { imageFor, LANGUAGE_LABEL } from './box-image.ts';
import { boxImage } from './isolation.ts';
import type { ProjectSettings } from './project.ts';
import type { Project } from './projects.ts';

/**
 * The image a run's boxes use, why (the run log's words) and whether the analysis picked it; null keeps `lamproom:cli`:
 * the flow named its own image, `.lamproom.yaml` names Lamproom's, or neither it nor the analysis names one.
 */
export function chooseImage(o: { flowImage: boolean; override?: string; toolchains: Toolchain[] }): { image: string; why: string; analysis: boolean } | null {
  if (o.flowImage) return null;
  if (o.override && [boxImage(), 'lamproom:cli'].includes(o.override)) return null;
  if (o.override) return { image: o.override, why: `from .lamproom.yaml`, analysis: false };
  const found = imageFor(o.toolchains);
  if (!found) return null;
  const { language, version, evidence } = found.from;
  return { image: found.image, why: `for ${LANGUAGE_LABEL[language]}${version ? ` ${version}` : ''}${evidence.length ? `, from ${evidence[0]}` : ''}`, analysis: true };
}

/** What `prepareImage` asks Docker: its server's version, an image's architecture and PATH, and a pull (its error, or undefined). */
export interface DockerProbe {
  version(): string | undefined;
  inspect(image: string): { arch: string; path?: string } | undefined;
  pull(image: string): Promise<string | undefined>;
}

const docker = (args: string[], timeout = 10_000) => spawnSync('docker', args, { encoding: 'utf8', timeout, windowsHide: true });

export const dockerProbe: DockerProbe = {
  version: () => {
    const r = docker(['version', '--format', '{{.Server.Version}}']);
    return (r.status === 0 && r.stdout.trim()) || undefined;
  },
  inspect: (image) => {
    const r = docker(['image', 'inspect', '--format', '{{json .}}', image]);
    if (r.status !== 0) return undefined;
    try {
      const j = JSON.parse(r.stdout) as { Architecture?: string; Config?: { Env?: string[] | null } };
      const path = j.Config?.Env?.find((e) => e.startsWith('PATH='))?.slice('PATH='.length);
      return { arch: j.Architecture ?? 'unknown', ...(path && { path }) };
    } catch {
      return undefined;
    }
  },
  // Not spawnSync: a pull can take minutes, and the start says it is still pulling meanwhile (`pullSaying`).
  pull: async (image) => {
    try {
      await promisify(execFile)('docker', ['pull', '--quiet', image], { timeout: 30 * 60_000, windowsHide: true });
      return undefined;
    } catch (e) {
      const x = e as { stderr?: string; message: string };
      return x.stderr?.trim().split('\n').at(-1) || x.message;
    }
  },
};

/**
 * `pull(image)`, said first and every `everyMs` while it lasts: a start from the app is given up after 60 s with no new
 * output (flow-start.ts), and a big image's pull is silent for minutes.
 */
export async function pullSaying(pull: DockerProbe['pull'], image: string, say: (line: string) => void, everyMs = 15_000): Promise<string | undefined> {
  say(`-- pulling ${image}`);
  const from = performance.now();
  const tick = setInterval(() => say(`-- still pulling ${image} (${Math.round((performance.now() - from) / 1000)}s)`), everyMs);
  try {
    return await pull(image);
  } finally {
    clearInterval(tick);
  }
}

/** Docker's own PATH, for an image that sets none (`FROM scratch`, some distroless). */
const DEFAULT_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/**
 * Whether `image` can be a box here with Lamproom's kit mounted: the kit for it (the image's PATH, which the box keeps),
 * or why not. An image not here yet is pulled. `trust`: the run's tier; `analysis`: the analysis picked the image.
 */
export async function prepareImage(image: string, trust: 'gvisor' | 'container', probe: DockerProbe, analysis = false): Promise<{ kit: { path: string } } | { refused: string }> {
  if (trust === 'gvisor') {
    return analysis
      ? { refused: `a project image (${image}, picked by the analysis) can't run Untrusted yet: gVisor with image mounts is untested; set the project to Normal, or set the image to lamproom:cli in Settings → Sandbox` }
      : { refused: `a project image (${image}) can't run Untrusted yet: gVisor with image mounts is untested; set the project to Normal, or clear the image in Settings → Sandbox` };
  }
  const v = probe.version();
  if (!v || !(Number(v.split('.')[0]) >= 28)) return { refused: `a project image needs Docker 28 or later (image mounts); this Docker is ${v ?? 'of an unknown version'}` };
  const kit = probe.inspect(KIT_IMAGE);
  if (!kit) return { refused: `${KIT_IMAGE} is missing: build it with docker build -f docker/kit.Dockerfile -t ${KIT_IMAGE} .` };
  let got = probe.inspect(image);
  if (!got) {
    const err = await probe.pull(image);
    if (err) return { refused: `could not pull ${image}: ${err}` };
    got = probe.inspect(image);
    if (!got) return { refused: `could not pull ${image}: Docker does not have it after the pull` };
  }
  // The kit is built here, so it is this machine's architecture: an image of another would fail mid-run with "exec format error".
  if (got.arch !== kit.arch) return { refused: `${image} is built for ${got.arch}, and this machine's boxes are ${kit.arch}; pick an image for ${kit.arch}` };
  return { kit: { path: got.path ?? DEFAULT_PATH } };
}

/**
 * What a project's boxes run in, as a run and a preview choose it: the image (`.lamproom.yaml`'s `settings`, else the
 * project's latest analysis) with its kit and the run log's line, or none for `lamproom:cli`; and the project's home,
 * which every box of the project gets (made later, by `ensureHome`). `gvisor`: the boxes run Untrusted; `flowImage`: the
 * flow names its own image. A pull is said through `print`; an image that cannot be used refuses.
 */
export async function projectBox(
  dataDir: string,
  runsDir: string,
  project: Project,
  settings: ProjectSettings,
  gvisor: boolean,
  o: { print: (line: string) => void; flowImage?: boolean; probe?: DockerProbe },
): Promise<{ home: string; image?: string; kit?: { path: string }; line?: string } | { refused: string }> {
  let toolchains: Toolchain[] = [];
  try {
    toolchains = (project.analysis && analysisView(runsDir, project.analysis.run).proposal?.toolchains) || [];
  } catch (e) {
    o.print(`-- warning: the analysis run could not be read (${(e as Error).message}); using no toolchains`);
  }
  const home = homeOf(dataDir, project.id);
  const chosen = chooseImage({ flowImage: !!o.flowImage, override: settings.image, toolchains });
  if (!chosen) return { home };
  const probe = o.probe ?? dockerProbe;
  const pull = (image: string) => pullSaying(probe.pull, image, o.print);
  const ready = await prepareImage(chosen.image, gvisor ? 'gvisor' : 'container', { ...probe, pull }, chosen.analysis);
  if ('refused' in ready) return ready;
  return { home, image: chosen.image, kit: ready.kit, line: `-- box image: ${chosen.image} (${chosen.why})` };
}

/** The project's home folder, mounted as HOME in each of its boxes. */
export const homeOf = (dataDir: string, projectId: string) => join(dataDir, 'homes', projectId);

/**
 * Makes the project's home: writable by anyone (a box's user is uid 1000, maybe not this one), under a `homes/` folder
 * only this user can enter. The agents' state folders are made too, so they are not mount points Docker makes, root-owned.
 * A box writes in the home: a link or a file it left where a folder goes is removed, never followed, and a folder is only
 * ever given its mode as it is made, never chmodded after, so nothing outside the home is made or opened up. Undefined
 * when the home is ready, else why not (a box left a folder this user cannot write in, say).
 */
export function ensureHome(dir: string): string | undefined {
  const homes = dirname(dir);
  try {
    mkdirSync(dirname(homes), { recursive: true }); // the data folder: this machine's, no box writes there
    realDir(homes, 0o700);
    realDir(dir, 0o777);
    for (const d of AGENT_STATE) {
      let at = dir;
      for (const part of d.split('/')) realDir((at = join(at, part)), 0o777);
    }
  } catch (e) {
    return `the project's home ${dir} could not be prepared (${(e as Error).message}); remove it to start afresh`;
  }
}

/**
 * `path` as a real folder: anything else there (a link, a file) is removed, the link itself, not what it names; one made
 * gets `mode`. Another run of the project starting at once may make it first: a folder is fine, anything else refuses.
 */
function realDir(path: string, mode: number): void {
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (st?.isDirectory()) return; // as an earlier call made it: never chmodded, which a link swapped in meanwhile would redirect
  if (st) unlinkSync(path); // unlink, not rmSync: rmSync looks through a link to a folder and refuses
  const umask = process.umask(0); // else the umask takes bits from `mode`; sync, so nothing else runs meanwhile
  try {
    mkdirSync(path, { mode });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || !lstatSync(path).isDirectory()) throw e;
  } finally {
    process.umask(umask);
  }
}
