import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { isAbsolute, join, relative } from 'node:path';
import type { ExecHost, SandboxProfile } from '@lamproom/core';
import type { RunProxy } from './run-proxy.ts';

/** How a container reaches this machine: Docker Desktop forwards it to the host's loopback too, so a server there need not listen wider. */
export const DOCKER_HOST_NAME = 'host.docker.internal';
/** The label Docker Desktop groups containers by; Lamproom's boxes all carry `lamproom`. */
export const COMPOSE_PROJECT_LABEL = 'com.docker.compose.project';
/** The uid:gid a non-root container runs as. */
export const SANDBOX_USER = '1000:1000';

/** The image holding Lamproom's own programs, mounted into a box that has a `kit`. */
export const KIT_IMAGE = 'lamproom:kit';
export const KIT_DIR = '/opt/lrkit';
/** Where a project's persistent home is mounted, and what HOME is in a box that has one. */
export const BOX_HOME = '/home/lamproom';
/** What the kit's programs need to find their files; the same as /opt/lrkit/env in the kit. Not secrets, so passed as literals. */
export const KIT_ENV: Record<string, string> = {
  GIT_EXEC_PATH: `${KIT_DIR}/libexec/git-core`,
  SSL_CERT_FILE: `${KIT_DIR}/etc/ssl/certs/ca-certificates.crt`,
  GIT_SSL_CAINFO: `${KIT_DIR}/etc/ssl/certs/ca-certificates.crt`,
  GIT_TEMPLATE_DIR: `${KIT_DIR}/share/git-core/templates`,
  SHELL: `${KIT_DIR}/bin/bash`,
};
/**
 * Paths under HOME that hold an agent's own state: a fresh tmpfs in every box, never shared through the home folder. The
 * caches too: OpenCode installs provider and plugin packages into its own and loads them in-process, so a shared one
 * would let a step running the repo's code plant code for the next agent.
 */
export const AGENT_STATE = ['.claude', '.config/opencode', '.local/share/opencode', '.local/state/opencode', '.cache/opencode', '.cache/claude-cli-nodejs'];
/**
 * Set in a box with a home: the official rust and golang images keep Cargo's and Go's downloads under /usr/local/cargo
 * and /go, on the box's read-only root. Not secrets, so literals.
 */
export const HOME_ENV: Record<string, string> = { CARGO_HOME: `${BOX_HOME}/.cargo`, GOPATH: `${BOX_HOME}/go` };

/** What a box needs of its run's egress proxy. */
export type BoxProxy = Pick<RunProxy, 'network' | 'hostName' | 'boxPrefix' | 'env' | 'routes' | 'inbound' | 'forward'>;

/**
 * `docker run` arguments for one process in a throwaway container: `cwd` is mounted at the same path, so paths
 * mean the same inside and out; env is passed by name (`-e K`), so values never show in the process list.
 * `box`: the run's proxy network and this box's name; the box then publishes nothing (its inbound goes through the proxy).
 * Its `label` names what the box is for (`lamproom=<label>`): `proxy` by default, `preview` for a workspace preview's;
 * `labels`, more `key=value` labels (which preview it is, so one its process left behind can be found).
 */
export function dockerArgs(profile: SandboxProfile, command: string, args: string[], cwd: string, envNames: string[], ports: number[] = [], box?: { network: string; name: string; label?: string; labels?: string[] }): string[] {
  if (!profile.image) throw new Error('sandbox: no image');
  if (!box && profile.egressAllow.length) throw new Error("sandbox: egressAllow needs the run's egress proxy");
  const l = profile.limits ?? {};
  const { kit } = profile;
  const home = profile.home && profile.nonRoot !== false ? profile.home : undefined;
  // the box's own literals win: a caller's name for one of them would bring in this machine's value (Docker applies the last -e)
  const fixed = new Set([...(kit ? ['PATH', ...Object.keys(KIT_ENV)] : []), ...(home ? ['HOME', 'CLAUDE_CONFIG_DIR', ...Object.keys(HOME_ENV)] : [])]);
  const names = envNames.filter((k) => !fixed.has(k));
  return [
    'run', '--rm', '-i', '--init', '--label', box ? `lamproom=${box.label ?? 'proxy'}` : 'lamproom=sandbox',
    // ponytail: Docker Desktop groups containers by compose project, so every box sits under one "lamproom" entry
    '--label', `${COMPOSE_PROJECT_LABEL}=lamproom`,
    ...(box?.labels ?? []).flatMap((l) => ['--label', l]),
    ...(box ? ['--network', box.network, '--name', box.name] : ['--network', 'none']),
    ...(box ? [] : ports).flatMap((p) => ['-p', `127.0.0.1:${p}:${p}`]),
    ...(profile.tier === 'gvisor' ? ['--runtime', 'runsc'] : []),
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--read-only', '--tmpfs', '/tmp',
    ...(profile.nonRoot === false ? [] : ['--user', SANDBOX_USER, '-e', `HOME=${home ? BOX_HOME : '/tmp'}`]),
    // Claude Code keeps ~/.claude.json at HOME's root, which every box of the project would share: inside the per-box .claude it stays per box
    ...(home ? ['-e', `CLAUDE_CONFIG_DIR=${BOX_HOME}/.claude`, ...Object.entries(HOME_ENV).flatMap(([k, v]) => ['-e', `${k}=${v}`])] : []),
    ...(kit ? ['--mount', `type=image,source=${KIT_IMAGE},target=${KIT_DIR},readonly`, '-e', `PATH=${kit.path}:${KIT_DIR}/bin`, ...Object.entries(KIT_ENV).flatMap(([k, v]) => ['-e', `${k}=${v}`])] : []),
    '--pids-limit', String(l.pids ?? 512),
    ...(l.memoryMb ? ['--memory', `${l.memoryMb}m`] : []),
    ...(l.cpus ? ['--cpus', String(l.cpus)] : []),
    '-v', `${cwd}:${cwd}`, '-w', cwd,
    ...(home ? ['-v', `${home}:${BOX_HOME}`, ...AGENT_STATE.flatMap((d) => ['--tmpfs', `${BOX_HOME}/${d}:uid=1000,gid=1000`])] : []),
    ...(profile.mounts ?? []).flatMap((m) => ['-v', `${m.source}:${m.target}${m.readOnly ? ':ro' : ''}`]),
    ...hidden(profile, cwd).flatMap((p) => ['--tmpfs', p]), // Docker mounts a deeper path over a shallower one, whatever the order
    ...names.flatMap((k) => ['-e', k]),
    '--entrypoint', kit && command === 'node' ? `${KIT_DIR}/bin/node` : command, // the image's own entrypoint would take `command` as its arguments
    profile.image,
    ...args,
  ];
}

/** Where each of `profile.hide` shows in the box: every place the cwd or a mount brings it in. */
function hidden(profile: SandboxProfile, cwd: string): string[] {
  const shown = [{ source: cwd, target: cwd }, ...(profile.mounts ?? [])];
  const at = (profile.hide ?? []).flatMap((h) =>
    shown.flatMap((m) => {
      const r = relative(m.source, h);
      return r.startsWith('..') || isAbsolute(r) ? [] : [join(m.target, r)];
    }),
  );
  return [...new Set(at)];
}

/**
 * The `container` tier: each spawn is a `docker run --rm` that ends with the process. Stopping the `docker`
 * client stops the container, and everything the process started goes with it.
 * Only env the caller set on top of this process's env goes in (plus the variables `profile.env` names): the host's PATH and HOME
 * mean nothing inside the image. With `proxy`, boxes join its network and its env (the credential fakes) wins over every other source.
 * `label`, `labels`: a proxied box's labels (`dockerArgs`).
 */
export function dockerExecHost(profile: SandboxProfile, opts: { tmpDir?: string; docker?: string; proxy?: BoxProxy; label?: string; labels?: string[] } = {}): ExecHost {
  const { tmpDir, docker = 'docker', proxy, label, labels } = opts;
  // ponytail: assumes one ExecHost per step (sandboxFor builds a fresh host per call), so endpoint names that step's own box
  let lastBox: string | undefined;
  const withTmp = tmpDir ? { ...profile, mounts: [...(profile.mounts ?? []), { source: tmpDir, target: tmpDir }] } : profile;
  return {
    id: 'container',
    profile,
    hostName: proxy?.hostName ?? DOCKER_HOST_NAME,
    ...(tmpDir && { tmpDir }),
    ...(proxy && {
      routes: proxy.routes,
      expose: proxy.forward,
      async endpoint(port: number) {
        if (!lastBox) throw new Error('sandbox: no box has been started to reach');
        return { url: proxy.inbound.url, headers: { 'x-lamproom-token': proxy.inbound.token, 'x-lamproom-box': `${lastBox}:${port}` } };
      },
    }),
    spawn(command, args, { cwd, env = process.env, ports }) {
      const extra = Object.fromEntries(Object.entries(env).filter(([k, v]) => process.env[k] !== v));
      // the docker client's env holds the values; `-e NAME` reads them there
      const envNames = [...new Set([...Object.keys(extra), ...(profile.env ?? []).filter((k) => process.env[k] !== undefined), ...Object.keys(proxy?.env ?? {})])];
      const box = proxy && { network: proxy.network, name: `${proxy.boxPrefix}${randomBytes(3).toString('hex')}`, ...(label && { label }), ...(labels && { labels }) };
      if (box) lastBox = box.name;
      return spawn(docker, dockerArgs(withTmp, command, args, cwd, envNames, ports, box), {
        env: { ...process.env, ...extra, ...proxy?.env },
        stdio: 'pipe',
      });
    },
  };
}
