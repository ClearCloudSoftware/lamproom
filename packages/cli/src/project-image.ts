/**
 * A run's project image: which one its boxes use (`chooseImage`), and whether Docker here can run it with Lamproom's
 * kit mounted (`prepareImage`). A project image that cannot be used refuses the run: it never falls back to `lamproom:cli`.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AGENT_STATE, KIT_IMAGE } from '@lamproom/adapters';
import type { Toolchain } from './analysis.ts';
import { imageFor, LANGUAGE_LABEL } from './box-image.ts';

/**
 * The image a run's boxes use, and why (the run log's words); null keeps `lamproom:cli`: the flow named its own image,
 * or neither the project's `.lamproom.yaml` nor its analysis names one.
 */
export function chooseImage(o: { flowImage: boolean; override?: string; toolchains: Toolchain[] }): { image: string; why: string } | null {
  if (o.flowImage) return null;
  if (o.override) return { image: o.override, why: `from .lamproom.yaml` };
  const found = imageFor(o.toolchains);
  if (!found) return null;
  const { language, version, evidence } = found.from;
  return { image: found.image, why: `for ${LANGUAGE_LABEL[language]}${version ? ` ${version}` : ''}${evidence.length ? `, from ${evidence[0]}` : ''}` };
}

/** What `prepareImage` asks Docker: its server's version, an image's architecture and PATH, and a pull (its error, or undefined). */
export interface DockerProbe {
  version(): string | undefined;
  inspect(image: string): { arch: string; path?: string } | undefined;
  pull(image: string): string | undefined;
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
  // ponytail: a pull can take minutes and blocks the start meanwhile; the caller says so first
  pull: (image) => {
    const r = docker(['pull', '--quiet', image], 30 * 60_000);
    if (r.status === 0) return undefined;
    return r.stderr?.trim().split('\n').at(-1) || r.error?.message || `docker pull exited with ${r.status}`;
  },
};

/** Docker's own PATH, for an image that sets none (`FROM scratch`, some distroless). */
const DEFAULT_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/**
 * Whether `image` can be a box here with Lamproom's kit mounted: the kit for it (the image's PATH, which the box keeps),
 * or why not. An image not here yet is pulled. `trust`: the run's tier.
 */
export function prepareImage(image: string, trust: 'gvisor' | 'container', probe: DockerProbe): { kit: { path: string } } | { refused: string } {
  if (trust === 'gvisor') return { refused: `a project image (${image}) can't run Untrusted yet: gVisor with image mounts is untested; set the project to Normal, or clear the image in Settings → Sandbox` };
  const v = probe.version();
  if (!v || !(Number(v.split('.')[0]) >= 28)) return { refused: `a project image needs Docker 28 or later (image mounts); this Docker is ${v ?? 'of an unknown version'}` };
  const kit = probe.inspect(KIT_IMAGE);
  if (!kit) return { refused: `${KIT_IMAGE} is missing: build it with docker build -f docker/kit.Dockerfile -t ${KIT_IMAGE} .` };
  let got = probe.inspect(image);
  if (!got) {
    const err = probe.pull(image);
    if (err) return { refused: `could not pull ${image}: ${err}` };
    got = probe.inspect(image);
    if (!got) return { refused: `could not pull ${image}: Docker does not have it after the pull` };
  }
  // The kit is built here, so it is this machine's architecture: an image of another would fail mid-run with "exec format error".
  if (got.arch !== kit.arch) return { refused: `${image} is built for ${got.arch}, and this machine's boxes are ${kit.arch}; pick an image for ${kit.arch}` };
  return { kit: { path: got.path ?? DEFAULT_PATH } };
}

/** The project's home folder, mounted as HOME in each of its boxes. */
export const homeOf = (dataDir: string, projectId: string) => join(dataDir, 'homes', projectId);

/**
 * Makes the project's home: writable by anyone (a box's user is uid 1000, maybe not this one), under a `homes/` folder
 * only this user can enter. The agents' state folders are made too, so they are not mount points Docker makes, root-owned.
 */
export function ensureHome(dir: string): void {
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  chmodSync(dirname(dir), 0o700);
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o777); // chmod, not mkdir's mode: the umask takes bits from that
  for (const d of AGENT_STATE) {
    mkdirSync(join(dir, d), { recursive: true });
    const parts = d.split('/');
    parts.forEach((_, i) => chmodSync(join(dir, ...parts.slice(0, i + 1)), 0o777));
  }
}
