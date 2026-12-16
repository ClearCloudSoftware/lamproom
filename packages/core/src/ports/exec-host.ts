/**
 * ExecHost — WHERE a process runs, decoupled from WHICH agent runs it.
 *
 * An AgentProvider builds an argv; the ExecHost decides where it executes: a
 * plain host child_process, a hardened container, or a microVM. This keeps
 * sandboxing orthogonal to the provider — any provider × any isolation tier,
 * for free (2×N, not N×M). A flow's `sandbox` picks the runner's ExecHost;
 * the provider adapter spawns through it instead of importing child_process
 * directly.
 *
 * See docs/Lamproom/Agent Providers/Providers And Sandboxing.md.
 */

import type { ChildProcessWithoutNullStreams } from 'node:child_process';

export type IsolationTier = 'host' | 'container' | 'gvisor' | 'microvm';

/** The security knobs a container/microVM ExecHost applies. Provider-independent — it wraps the process. */
export interface SandboxProfile {
  tier: IsolationTier;
  /** Base image for container/microVM tiers. */
  image?: string;
  /** Domains reachable from inside; default-deny everything else. `[]` = offline; a list = only these hosts, through the run's egress proxy. */
  egressAllow: string[];
  /** Physical backstop to the logical max_turns / max_budget_usd caps. */
  limits?: { memoryMb?: number; cpus?: number; pids?: number; wallClockMs?: number };
  /** Extra mounts beyond the task worktree. Never mount host secrets or the Docker socket. */
  mounts?: Array<{ source: string; target: string; readOnly?: boolean }>;
  /** Host folders the process must never see, such as Lamproom's data folder: one inside the cwd or a mount is covered by an empty tmpfs. */
  hide?: string[];
  /** Names of this machine's environment variables the process gets, passed by name; never values, never baked into the image. */
  env?: string[];
  /** Default true; `bypassPermissions` requires this. */
  nonRoot?: boolean;
  /**
   * Present: mount `lamproom:kit` (Lamproom's own node, git, claude, ... under /opt/lrkit) into any Linux image and put its bin last on PATH.
   * `path` is the image's own PATH, which the box then keeps. Lamproom's `node` runs from the kit; every other program is found on PATH.
   */
  kit?: { path: string };
  /** A host folder mounted at /home/lamproom and used as HOME, so a project's caches survive between boxes. Agent state inside it (.claude, ...) is a fresh tmpfs per box. Ignored when `nonRoot` is false. */
  home?: string;
}

export interface ExecHost {
  readonly id: IsolationTier;
  /** Absent for the `host` tier; present for sandboxed tiers. */
  readonly profile?: SandboxProfile;
  /** A host folder the process sees at the same path: where a provider puts files the process must read. Absent: the host's temp folder. */
  readonly tmpDir?: string;
  /** The name the process reaches this machine by, for a server here such as Ollama. Absent: the process runs here, and uses the server's own address. */
  readonly hostName?: string;
  /** Where the process reaches a model API through a proxy that adds its credential, by API host. */
  readonly routes?: Readonly<Record<string, string>>;
  /**
   * Every tier spawns a local process (the CLI itself, or `docker exec -i …`),
   * so a Node child process with piped stdio is the handle. Providers need
   * stdin: the Claude Agent SDK speaks to the CLI over stdio.
   */
  spawn(
    command: string,
    args: string[],
    /** `ports`: the process listens on these, and this machine must reach them on 127.0.0.1 at the same numbers. */
    opts: { cwd: string; env?: NodeJS.ProcessEnv; ports?: number[] },
  ): ChildProcessWithoutNullStreams;
  /** Where a file of Lamproom's own code is inside the box; absent: the same path. */
  mapPath?(hostPath: string): string;
  /** Whether a file exists inside the box; absent: the box shares this disk. */
  exists?(path: string): Promise<boolean>;
  /** How this machine reaches a port the process listens on; absent: 127.0.0.1 (published, for docker). */
  endpoint?(port: number): Promise<{ url: string; headers?: Record<string, string> }>;
  /** Makes this machine's `port` reachable from the process at `hostName`:`port` until the returned function runs. Absent: the process reaches it directly. */
  expose?(port: number): Promise<() => Promise<void>>;
  /**
   * For a sandbox that cannot dial this machine: connections to `boxSocket` inside it reach `hostSocket` here.
   * Absent where the box can reach this machine itself.
   */
  tunnel?(boxSocket: string, hostSocket: string): Promise<{ close(): void }>;
}
