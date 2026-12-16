/**
 * What this setup needs from the machine, before anything is probed: the trust of each project (and the one a new
 * project gets), and what the flows' agents and sandboxes use, the way `isolationFor` and `agentNeeds` see them. The
 * doctor (`doctor.ts`) turns each need into how a broken check counts: `yes` fails, `new` and `no` only warn.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { analysisView } from './analysis-run.ts';
import type { Toolchain } from './analysis.ts';
import { appSettingsProblem, defaultRunsDir, readAppSettings } from './app-settings.ts';
import { KIT_IMAGE } from '@lamproom/adapters';
import { isDir, type ModelRules } from './config.ts';
import { agentNeeds, loadFlow, NEEDS, type Sandbox } from './flow-config.ts';
import { installedDir } from './library.ts';
import { boxImage } from './isolation.ts';
import { projectSettings } from './project.ts';
import { chooseImage } from './project-image.ts';
import { readProjects } from './projects.ts';
import { type AppSettings, isLocal, type Knowledge, platformOverrides, resolveCell, resolveSettings, TRUST, type Trust } from './settings.ts';

/** `new`: only the tier a new project gets needs it, so a broken one warns and never fails. */
export type Need = 'yes' | 'new' | 'no';
export type FlowNeed = keyof typeof NEEDS;

export interface Setup {
  /** `image`: the repo's `.lamproom.yaml` names this box image; `toolchains`: its latest analysis found these. Only a Normal project's are read. */
  projects: { id: string; name: string; trust: Trust; knowledge: Knowledge; draft: boolean; image?: string; toolchains?: Toolchain[] }[];
  newProject: { trust: Trust; knowledge: Knowledge };
  /** `hasAi`: the flow has an AI step, whatever model it reaches; missing counts as `needs.length > 0`. */
  flows: { name: string; needs: FlowNeed[]; hasAi?: boolean; sandbox?: Sandbox }[];
  unreadableFlows: string[];
  localModelApproved: boolean;
  agents: AppSettings['agents'];
  dataDir: string;
  flowsDir: string;
  /** settings.json or projects.json did not parse: the defaults and no projects are used instead. */
  dataError?: string;
}

export interface Needs {
  container: Need;
  gvisor: Need;
  tokenClaude: Need;
  claude: Need;
  opencode: Need;
  uv: Need;
  openrouter: Need;
  ollama: Need;
  opensandbox: Need;
  /** Docker images to check, each once, Lamproom's own first, then the kit and the project images when a project uses one. */
  images: string[];
  /** Those of `images` that are project images: the first run pulls one not here yet, so its absence is no failure. */
  pullable: string[];
  /** Some Normal project's boxes run a project image, which needs Docker 28 for its image mounts. */
  dockerVersion: Need;
  opensandboxImages: string[];
  /** Some run puts an OpenRouter step in a container, which gets only the key, never OpenCode's own login. */
  openrouterInBox: boolean;
  /** Check id → why it is needed, as shown beside it. */
  why: Record<string, string>;
}

const FLOW_NEEDS = Object.entries(NEEDS) as [FlowNeed, (typeof NEEDS)[FlowNeed]][];

export function readSetup(dataDir: string, flowsDir: string, os: string = process.platform, runsDir: string = defaultRunsDir(process.cwd())): Setup {
  let dataError: string | undefined;
  const read = <T>(file: string, fn: () => T, fallback: T): T => {
    try {
      return fn();
    } catch (e) {
      dataError ??= `${join(dataDir, file)} does not parse: ${(e as Error).message}`;
      return fallback;
    }
  };
  dataError = appSettingsProblem(dataDir);
  const app = readAppSettings(dataDir);
  const projects = read('projects.json', () => readProjects(dataDir), []).map((p) => {
    const r = resolveSettings(app, p.type, p.overrides);
    const img: { image?: string; toolchains?: Toolchain[] } = {};
    if (r.trust.value === 'normal') {
      try {
        const file = projectSettings(p.repoPath); // a file that does not pass means no override, as a run refuses it for its own reason
        if (file.ok && file.settings.image) img.image = file.settings.image;
      } catch {
        // a file that cannot be read (no permission, gone meanwhile) means no override
      }
      try {
        img.toolchains = (p.analysis && analysisView(runsDir, p.analysis.run).proposal?.toolchains) || [];
      } catch {
        img.toolchains = []; // an analysis that cannot be read means none
      }
    }
    return { id: p.id, name: p.name, trust: r.trust.value, knowledge: r.knowledge.value, draft: r.draft.value, ...img };
  });
  const fresh = resolveSettings(app, 'software', platformOverrides(os)); // the New Project wizard's default type, with what a new project sets on this OS
  const flows: Setup['flows'] = [];
  const unreadableFlows: string[] = [];
  const names = isDir(flowsDir) ? readdirSync(flowsDir).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -'.yaml'.length)).sort() : [];
  // Classes resolve through the saved table and nothing else: whether a cell's model may run is the run's check (`cellProblem`), not this one's, so a stale or unlisted cell still says what the flow reaches.
  const rules: ModelRules = {
    problem: () => undefined,
    warning: () => undefined,
    resolveClass: (cls, cli) => resolveCell(app.modelClasses, cls, cli, null, []), // offered null: no cell check
    // As a run checks it, so a step naming a plugin the library lacks is a flow that does not load.
    libraryPlugin: (name) => read('lamproom.db', () => installedDir(dataDir, name), undefined),
  };
  for (const name of names) {
    const r = loadFlow(`${name}.yaml`, flowsDir, undefined, undefined, rules);
    if (!r.ok) {
      unreadableFlows.push(name);
      continue;
    }
    const used = agentNeeds(r.config.steps);
    const needs = FLOW_NEEDS.filter(([, n]) => used.includes(n)).map(([k]) => k);
    flows.push({ name, needs, hasAi: Object.values(r.config.steps).some((st) => st.kind === 'ai'), ...(r.config.sandbox && { sandbox: r.config.sandbox }) });
  }
  // The steps Lamproom runs itself (repo analyst after every clone, backlog importer) run on the project's tier like any flow, whether or not a flows folder exists.
  for (const [id, cfg] of Object.entries(app.internal)) {
    const cell = cfg.adapter === 'opencode' ? rules.resolveClass!(cfg.class, 'opencode') : undefined;
    const need = cfg.adapter === 'claude-code' ? 'claude' : cell && 'model' in cell ? (cell.model.startsWith('openrouter/') ? 'openrouter' : isLocal(cell.model) ? 'ollama' : undefined) : undefined;
    flows.push({ name: id, needs: need ? [need] : [], hasAi: true }); // an AI step whatever its cell resolves to: draft mode moves it to the free router like any flow's
  }
  return {
    projects,
    newProject: { trust: fresh.trust.value, knowledge: fresh.knowledge.value },
    flows,
    unreadableFlows,
    localModelApproved: app.opencodeModels.some((m) => isLocal(m.id)),
    agents: app.agents,
    dataDir,
    flowsDir,
    ...(dataError && { dataError }),
  };
}

const label = (t: Trust) => TRUST[t].label;
const names = (ps: { name: string }[]) => ps.map((p) => p.name).join(', ');
const are = (ps: { name: string }[], what: string) => `${names(ps)} ${ps.length === 1 ? 'is' : 'are'} ${what}`;

/** Why the doctor asks for no box on Windows: `isolationFor` refuses every sandboxed run there (sandboxes need Linux paths). */
export const NO_SANDBOXES = "sandboxes aren't available on Windows";

export function doctorNeeds(s: Setup, image = boxImage(), platform: NodeJS.Platform = process.platform): Needs {
  const newT = s.newProject.trust;
  const forNew = `needed for new projects (${label(newT)})`;
  const trusted = s.projects.filter((p) => p.trust === 'trusted');
  const boxed = s.projects.filter((p) => p.trust !== 'trusted');
  const untrusted = s.projects.filter((p) => p.trust === 'untrusted');
  const dockerFlows = s.flows.filter((f) => f.sandbox?.runtime === 'docker');
  const osbFlows = s.flows.filter((f) => f.sandbox?.runtime === 'opensandbox');
  // Draft mode runs every AI step on OpenCode and OpenRouter's free router, so a draft project's flow with an AI step needs OpenRouter and nothing else, whatever its steps say.
  // Needs are told per project and flow; with no project yet, each flow stands alone.
  const pairs = (s.projects.length ? s.projects : [undefined]).flatMap((p) =>
    s.flows.map((f) => ({ p, f, needs: p?.draft && (f.hasAi ?? f.needs.length > 0) ? ['openrouter' as FlowNeed] : f.needs })),
  );
  const needing = (n: FlowNeed) => [...new Set(pairs.filter((x) => x.needs.includes(n)).map((x) => x.f))];
  const uses = (n: FlowNeed) => needing(n).length > 0;
  const by = (n: FlowNeed) => needing(n).map((f) => f.name).join(', ');
  const why: Record<string, string> = {};

  const container: Need = boxed.length || dockerFlows.length ? 'yes' : newT !== 'trusted' ? 'new' : 'no';
  why.docker = [
    ...(boxed.length ? [`${are(boxed, 'Normal or Untrusted')}: their steps run in containers`] : []),
    ...dockerFlows.map((f) => `flow ${f.name} runs in ${f.sandbox!.image}`),
  ].join('; ') || (container === 'new' ? forNew : 'no project runs in containers');
  // A Normal project's boxes run a project image when its repo or its analysis names one; Trusted runs on the host and Untrusted is refused with an image.
  const projectImages = s.projects.flatMap((p) => {
    const c = p.trust === 'normal' ? chooseImage({ flowImage: false, override: p.image, toolchains: p.toolchains ?? [] }) : null;
    return c ? [{ name: p.name, image: c.image }] : [];
  });
  const images = [...new Set([...(boxed.length || newT !== 'trusted' ? [image] : []), ...(projectImages.length ? [KIT_IMAGE, ...projectImages.map((x) => x.image)] : []), ...dockerFlows.map((f) => f.sandbox!.image)])];
  const pullable = projectImages.map((x) => x.image).filter((i) => i !== image && i !== KIT_IMAGE);
  const dockerVersion: Need = projectImages.length ? 'yes' : 'no';
  why['docker.version'] = projectImages.length ? `${projectImages.map((x) => `${x.name} runs in ${x.image}`).join('; ')}: image mounts need Docker 28` : 'no project runs in a project image';

  const gvisor: Need = untrusted.length ? 'yes' : newT === 'untrusted' ? 'new' : 'no';
  why['docker.gvisor'] = untrusted.length ? `${are(untrusted, 'Untrusted')}: their containers run under gVisor` : gvisor === 'new' ? forNew : 'no Untrusted project';

  // As `isolate` (flow-run.ts) asks: a credential is needed in a container when a step that uses it runs in one.
  const inBox = (n: FlowNeed) => pairs.some((x) => ((x.p && x.p.trust !== 'trusted') || x.f.sandbox?.runtime === 'docker') && x.needs.includes(n));
  const tokenClaude: Need = inBox('claude') ? 'yes' : uses('claude') && newT !== 'trusted' ? 'new' : 'no';
  why['token.claude'] = tokenClaude === 'no' ? (uses('claude') ? 'no claude step runs in a container' : 'no flow uses claude') : `containers can't use this machine's claude login (flows: ${by('claude')})`;

  const host: Need = trusted.length ? 'yes' : newT === 'trusted' ? 'new' : 'no';
  const hostWhy = trusted.length ? `${are(trusted, 'Trusted')}: their agents run on this machine` : host === 'new' ? forNew : 'no Trusted project';
  const claude: Need = uses('claude') ? host : 'no';
  why.claude = uses('claude') ? hostWhy : 'no flow uses claude';
  const opencode: Need = uses('openrouter') || uses('ollama') ? host : 'no';
  why.opencode = uses('openrouter') || uses('ollama') ? hostWhy : 'no flow uses OpenCode';

  const knowing = trusted.filter((p) => p.knowledge.graphify || p.knowledge.serena);
  const newKnows = s.newProject.knowledge.graphify || s.newProject.knowledge.serena;
  const uv: Need = knowing.length ? 'yes' : newT === 'trusted' && newKnows ? 'new' : 'no';
  why.uv = knowing.length ? `${are(knowing, 'Trusted')} with knowledge assets on: built here with uvx` : uv === 'new' ? forNew : 'no Trusted project builds knowledge assets';

  // With no project yet, nothing runs a flow: what flows use is only needed for new projects.
  const some: Need = s.projects.length ? 'yes' : 'new';
  const openrouter: Need = uses('openrouter') ? some : 'no';
  why.openrouter = openrouter === 'yes' ? `flows ${by('openrouter')} use OpenRouter models` : 'no flow uses OpenRouter';
  const ollama: Need = uses('ollama') || s.localModelApproved ? some : 'no';
  why.ollama = uses('ollama') ? `flows ${by('ollama')} use local models` : s.localModelApproved ? 'a local model is approved for OpenCode' : 'no flow uses a local model';

  const opensandbox: Need = osbFlows.length ? 'yes' : 'no';
  why.opensandbox = osbFlows.length ? `flows ${names(osbFlows)} use runtime: opensandbox` : 'no flow uses runtime: opensandbox';
  const opensandboxImages = [...new Set(osbFlows.map((f) => f.sandbox!.image))];

  const needs: Needs = { container, gvisor, tokenClaude, claude, opencode, uv, openrouter, ollama, opensandbox, images, pullable, dockerVersion, opensandboxImages, openrouterInBox: inBox('openrouter'), why };
  if (platform !== 'win32') return needs;
  // No box starts on Windows: Docker's row names what wants one, an OpenSandbox flow included, and says why it can't
  // run; the rest is never needed.
  const winContainer: Need = container === 'yes' || osbFlows.length ? 'yes' : container;
  why.docker = winContainer === 'no' ? NO_SANDBOXES : [why.docker, ...osbFlows.map((f) => `flow ${f.name} runs in its own sandbox`)].filter((w) => w && !w.startsWith('no ')).join('; ');
  for (const id of ['docker.gvisor', 'token.claude', 'opensandbox', 'docker.version']) why[id] = NO_SANDBOXES;
  return { ...needs, container: winContainer, dockerVersion: 'no', gvisor: 'no', tokenClaude: 'no', opensandbox: 'no', images: [], pullable: [], opensandboxImages: [], openrouterInBox: false };
}
