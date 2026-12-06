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

/** What a box needs of its run's egress proxy. */
export type BoxProxy = Pick<RunProxy, 'network' | 'hostName' | 'boxPrefix' | 'env' | 'routes' | 'inbound' | 'forward'>;

/**
 * `docker run` arguments for one process in a throwaway container: `cwd` is mounted at the same path, so paths
 * mean the same inside and out; env is passed by name (`-e K`), so values never show in the process list.
 * `box`: the run's proxy network and this box's name; the box then publishes nothing (its inbound goes through the proxy).
 */
export function dockerArgs(profile: SandboxProfile, command: string, args: string[], cwd: string, envNames: string[], ports: number[] = [], box?: { network: string; name: string }): string[] {
  if (!profile.image) throw new Error('sandbox: no image');
  // ponytail: ['*'] stays open until Task 7 removes it; any other list needs the run's proxy
  const open = !box && profile.egressAllow.length === 1 && profile.egressAllow[0] === '*';
  if (!box && profile.egressAllow.length && !open) throw new Error("sandbox: egressAllow needs the run's egress proxy");
  const l = profile.limits ?? {};
  return [
    'run', '--rm', '-i', '--init', '--label', box ? 'lamproom=proxy' : 'lamproom=sandbox',
    // ponytail: Docker Desktop groups containers by compose project, so every box sits under one "lamproom" entry
    '--label', `${COMPOSE_PROJECT_LABEL}=lamproom`,
    ...(box ? ['--network', box.network, '--name', box.name] : open ? [] : ['--network', 'none']),
    ...(box ? [] : ports).flatMap((p) => ['-p', `127.0.0.1:${p}:${p}`]),
    ...(profile.tier === 'gvisor' ? ['--runtime', 'runsc'] : []),
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--read-only', '--tmpfs', '/tmp',
    ...(profile.nonRoot === false ? [] : ['--user', SANDBOX_USER, '-e', 'HOME=/tmp']),
    '--pids-limit', String(l.pids ?? 512),
    ...(l.memoryMb ? ['--memory', `${l.memoryMb}m`] : []),
    ...(l.cpus ? ['--cpus', String(l.cpus)] : []),
    '-v', `${cwd}:${cwd}`, '-w', cwd,
    ...(profile.mounts ?? []).flatMap((m) => ['-v', `${m.source}:${m.target}${m.readOnly ? ':ro' : ''}`]),
    ...hidden(profile, cwd).flatMap((p) => ['--tmpfs', p]), // Docker mounts a deeper path over a shallower one, whatever the order
    ...envNames.flatMap((k) => ['-e', k]),
    '--entrypoint', command, // the image's own entrypoint would take `command` as its arguments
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
 */
export function dockerExecHost(profile: SandboxProfile, opts: { tmpDir?: string; docker?: string; proxy?: BoxProxy } = {}): ExecHost {
  const { tmpDir, docker = 'docker', proxy } = opts;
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
      const box = proxy && { network: proxy.network, name: `${proxy.boxPrefix}${randomBytes(3).toString('hex')}` };
      if (box) lastBox = box.name;
      return spawn(docker, dockerArgs(withTmp, command, args, cwd, envNames, ports, box), {
        env: { ...process.env, ...extra, ...proxy?.env },
        stdio: 'pipe',
      });
    },
  };
}
