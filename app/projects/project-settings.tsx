'use client';
/**
 * A project's settings, laid out as Lamproom's own (`app/settings/`): a section per page beside a sidebar listing
 * them. General is the project's own; each other section is one setting it inherits from its type and Lamproom, with
 * an override switch (`settings-pages.tsx`).
 */
import { useForm } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Brain, Coins, FlaskConical, Globe, KeyRound, ListTodo, type LucideIcon, MapIcon, Settings, Shield, Trash2, TriangleAlert, X } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Loader } from '@/components/loader';
import { libraryQuery } from '../flows/api.ts';
import { LIVE, runsQuery } from '../runs/api.ts';
import { moneyUsd } from '../../packages/cli/src/budget.ts';
import { imageFor } from '../../packages/cli/src/box-image.ts';
import { PROJECT_TYPES, resolveSettings, ruleText } from '../../packages/cli/src/settings.ts';
import { syncText } from '../../packages/cli/src/task-source-rules.ts';
import { type Section, SettingsNav } from '../settings/nav.tsx';
import { ErrorLine, Field, Head, ul } from '../settings/settings.tsx';
import { appSettingsQuery, importQuery, previewBacklog, projectMarkdownFilesQuery, projectsQuery, type ProjectView, removeProject, type Saved, saveTaskSource, updateProject, usd } from './api.ts';
import { FlowSelect } from './flow-select.tsx';
import { ProjectNotices } from './notices.tsx';
import { Problems } from './project.tsx';
import { type Draft, draftFrom, type PageId, problems, SETTING_PAGES, toImage, toLimits, toOverrides } from './settings-model.ts';
import { NotCommitted, SettingPage } from './settings-pages.tsx';
import { Secrets } from './secrets.tsx';
import { ago } from './wizard/repo-step.tsx';
import { type RepoFiles, TasksStep, useTasksFacts } from './wizard/tasks-step.tsx';
import { taskDraftOf, tasksProblem, toChoice } from './wizard/tasks-model.ts';

const ICON: Record<Exclude<PageId, 'overview'>, LucideIcon> = { sandbox: Shield, network: Globe, budget: Coins, escalation: BellRing, memory: Brain, knowledge: MapIcon, draft: FlaskConical };

/** The project the page's slug names. The slug is read in the browser. */
function useProject() {
  const { slug } = useParams<{ slug: string }>();
  const projects = useQuery(projectsQuery);
  return { slug, projects, p: projects.data?.find((x) => x.slug === slug) };
}

/** Under a command field left empty: what runs instead, the analysis's command or none. */
function InUse({ own, proposed }: { own: string; proposed: string | null }) {
  if (own.trim()) return null;
  return proposed ? (
    <small className="text-[11px] text-run">
      In use: <code className="font-mono">{proposed}</code>, from the analysis
    </small>
  ) : (
    <small className="text-[11px] text-muted-foreground">None in use: the analysis found none</small>
  );
}

/** `/p/<slug>/settings/*`: the title and the sections beside the one shown, as `app/settings/layout.tsx` has them. */
export function ProjectSettingsFrame({ children }: { children: ReactNode }) {
  const { slug, projects, p } = useProject();
  const base = `/p/${encodeURIComponent(slug)}/settings`;
  const sections: Section[] = [
    { href: base, title: 'General', icon: Settings },
    { href: `${base}/tasks`, title: 'Task source', icon: ListTodo },
    { href: `${base}/secrets`, title: 'Secrets', icon: KeyRound },
    ...SETTING_PAGES.flatMap((x) => (x.id === 'overview' ? [] : [{ href: `${base}/${x.id}`, title: x.title, icon: ICON[x.id] }])),
  ];
  return (
    <div className="flex min-h-dvh flex-col text-[13px]">
      <div className="mx-auto grid w-full max-w-6xl gap-x-10 gap-y-4 px-4 py-6 md:grid-cols-[200px_minmax(0,1fr)]">
        <div className="grid content-start gap-3">
          <div>
            <h1 className="m-0 font-sans text-lg font-semibold">Settings</h1>
            <p className="m-0 font-sans text-xs text-muted-foreground">
              {slug} only. Its defaults come from{' '}
              <Link href="/settings" className="text-run underline underline-offset-4">
                Lamproom&apos;s settings
              </Link>
              .
            </p>
          </div>
          <SettingsNav sections={sections} />
        </div>
        <main className="grid min-w-0 content-start gap-6">
          {projects.isPending && <Loader />}
          {projects.isError && (
            <p role="alert" className="m-0 text-fail">
              {projects.error.message}
            </p>
          )}
          {projects.data && !p && (
            <p className="m-0">
              No project has the slug <code>{slug}</code>.{' '}
              <Link href="/" className="text-run underline underline-offset-4">
                Back to projects
              </Link>
            </p>
          )}
          {/* Always rendered, so Next can check the page segment; each page shows nothing until its project loads. */}
          {children}
        </main>
      </div>
    </div>
  );
}

/** `/p/<slug>/settings`: what is the project's own: its name, its flows (the default and each task type's), its check command and base branch. */
export function ProjectGeneral() {
  const { p } = useProject();
  // Kept here: a save remounts the form below, which would lose it.
  const [notCommitted, setNotCommitted] = useState<string>();
  return p ? <General key={`${p.name}\n${p.defaultFlow}\n${p.typeFlows.task}\n${p.typeFlows.bug}\n${p.readyStart.auto}\n${p.readyStart.cap}\n${p.checkCommand}\n${p.appCommand}\n${p.baseBranch}`} p={p} notCommitted={notCommitted} onSaved={(s) => setNotCommitted(s.notCommitted)} /> : null;
}

function General({ p, notCommitted, onSaved }: { p: ProjectView; notCommitted?: string; onSaved: (saved: Saved) => void }) {
  const queryClient = useQueryClient();
  const library = useQuery(libraryQuery);
  const save = useMutation({
    mutationFn: (edit: Parameters<typeof updateProject>[1]) => updateProject(p.id, edit),
    onSuccess: (saved) => {
      onSaved(saved);
      return queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
  // The latest finished analysis's commands, shown greyed in the fields that override them.
  const proposed = p.analysed?.status === 'done' ? p.analysed.proposal : undefined;
  const initial = { name: p.name, defaultFlow: p.defaultFlow ?? '', taskFlow: p.typeFlows.task ?? '', bugFlow: p.typeFlows.bug ?? '', autoStart: p.readyStart.auto ? 'auto' : 'wait', cap: String(p.readyStart.cap), checkCommand: p.checkCommand ?? '', appCommand: p.appCommand ?? '', baseBranch: p.baseBranch ?? '' };
  const form = useForm({
    defaultValues: initial,
    // Only what changed is sent: the check command is a file in the repo, written only when it is edited.
    onSubmit: ({ value }) =>
      save.mutate({
        ...(value.name !== initial.name && { name: value.name }),
        ...(value.defaultFlow !== initial.defaultFlow && { defaultFlow: value.defaultFlow || null }),
        ...((value.taskFlow !== initial.taskFlow || value.bugFlow !== initial.bugFlow) && {
          typeFlows: {
            ...(value.taskFlow !== initial.taskFlow && { task: value.taskFlow || null }),
            ...(value.bugFlow !== initial.bugFlow && { bug: value.bugFlow || null }),
          },
        }),
        ...((value.autoStart !== initial.autoStart || value.cap !== initial.cap) && {
          readyStart: {
            ...(value.autoStart !== initial.autoStart && { auto: value.autoStart === 'auto' }),
            ...(value.cap !== initial.cap && { cap: Number(value.cap) }),
          },
        }),
        ...(value.checkCommand.trim() !== initial.checkCommand && { checkCommand: value.checkCommand.trim() || null }),
        ...(value.appCommand.trim() !== initial.appCommand && { appCommand: value.appCommand.trim() || null }),
        ...(value.baseBranch.trim() !== initial.baseBranch && { baseBranch: value.baseBranch.trim() || null }),
      }),
  });
  return (
    <>
      <Head title="General" />
      <Problems p={p} />
      <form
        className="grid gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="name" validators={{ onChange: ({ value }) => (value.trim() ? undefined : 'name the project') }}>
          {(f) => (
            <Field title="Name" htmlFor="ps-name" text={`How Lamproom shows the project. Its address, /p/${p.slug}, stays.`}>
              <Input id="ps-name" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} aria-invalid={f.state.meta.errors.length > 0 || undefined} className="max-w-md" />
              {f.state.meta.errors.length > 0 && <em className="text-[11px] text-fail not-italic">{String(f.state.meta.errors[0])}</em>}
            </Field>
          )}
        </form.Field>
        <form.Field name="defaultFlow">
          {(f) => (
            <Field title="Default flow" htmlFor="ps-flow" text="What a task type with no flow of its own runs.">
              <div className="max-w-md">
                <FlowSelect id="ps-flow" value={f.state.value} onChange={f.handleChange} flows={library.data?.flows} />
              </div>
            </Field>
          )}
        </form.Field>
        {/* Each task type's own flow. Stories and epics run none, so they have no field. */}
        <form.Subscribe selector={(s) => s.values.defaultFlow}>
          {(fallback) =>
            (['task', 'bug'] as const).map((type) => (
              <form.Field key={type} name={type === 'task' ? 'taskFlow' : 'bugFlow'}>
                {(f) => (
                  <Field
                    title={type === 'task' ? 'Flow for tasks' : 'Flow for bugs'}
                    htmlFor={`ps-${type}-flow`}
                    text={type === 'task' ? 'What Start runs for a task on the board.' : 'What Start runs for a bug on the board. Stories and epics run no flow.'}
                  >
                    <div className="max-w-md">
                      <FlowSelect id={`ps-${type}-flow`} value={f.state.value} onChange={f.handleChange} flows={library.data?.flows} noneLabel={`The default flow${fallback ? `: ${fallback}` : ', none set'}`} />
                    </div>
                  </Field>
                )}
              </form.Field>
            ))
          }
        </form.Subscribe>
        <form.Field name="autoStart">
          {(f) => (
            <Field title="When a card enters ready-for-agent" htmlFor="ps-auto" text="Started by itself, a card runs its flow as soon as fewer than the runs at once below are in progress. Start now on a card always starts it.">
              <Select value={f.state.value} onValueChange={f.handleChange}>
                <SelectTrigger id="ps-auto" className="max-w-md">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Start it by itself</SelectItem>
                  <SelectItem value="wait">Wait for me to press Start</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          )}
        </form.Field>
        <form.Field name="cap" validators={{ onChange: ({ value }) => (/^([1-9]|10)$/.test(value.trim()) ? undefined : 'a whole number from 1 to 10') }}>
          {(f) => (
            <Field title="Runs at once" htmlFor="ps-cap" text="How many of the project's cards may be in progress before the next one waits.">
              <Input id="ps-cap" type="number" min={1} max={10} value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} aria-invalid={f.state.meta.errors.length > 0 || undefined} className="w-24" />
              {f.state.meta.errors.length > 0 && <em className="text-[11px] text-fail not-italic">{String(f.state.meta.errors[0])}</em>}
            </Field>
          )}
        </form.Field>
        <form.Field name="checkCommand">
          {(f) => (
            <Field
              title="Check command"
              htmlFor="ps-check"
              text={
                <>
                  What a shell step with an empty <code>shell:</code> runs. Empty: the analysis&apos;s, shown greyed. A command here overrides it, kept in <code>.lamproom.yaml</code> in the repo, which Lamproom commits on the base branch.
                </>
              }
            >
              <Input id="ps-check" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} placeholder={proposed?.checkCommand ?? 'none set'} spellCheck={false} className="max-w-md font-mono" />
              <InUse own={f.state.value} proposed={proposed?.checkCommand ?? null} />
            </Field>
          )}
        </form.Field>
        <form.Field name="appCommand">
          {(f) => (
            <Field
              title="App command"
              htmlFor="ps-app"
              text={
                <>
                  What starts the app for a task&apos;s preview. It serves on the port in <code>$PORT</code>, such as <code>pnpm dev --port $PORT</code>. Empty: the analysis&apos;s, shown greyed. A command here overrides it, kept in <code>.lamproom.yaml</code> in the repo, which Lamproom commits on the base branch.
                </>
              }
            >
              <Input id="ps-app" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} placeholder={proposed?.appCommand ?? 'none set'} spellCheck={false} className="max-w-md font-mono" />
              <InUse own={f.state.value} proposed={proposed?.appCommand ?? null} />
            </Field>
          )}
        </form.Field>
        <form.Field name="baseBranch">
          {(f) => (
            <Field title="Base branch" htmlFor="ps-branch" text="The branch work starts from. The project's page warns when the repo has another one checked out.">
              <Input id="ps-branch" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} placeholder="none: HEAD was detached" spellCheck={false} className="max-w-md font-mono" />
            </Field>
          )}
        </form.Field>
        <ErrorLine error={save.error} />
        <NotCommitted reason={notCommitted} />
        {/* Once saved, the refetched project remounts the form on the new values: that is the confirmation. */}
        <form.Subscribe selector={(s) => [s.isDirty, s.canSubmit] as const}>
          {([dirty, ok]) => (
            <div className="flex items-center gap-3 border-t border-border pt-4">
              <Button type="submit" size="sm" disabled={!dirty || !ok || save.isPending}>
                {save.isPending ? 'Saving…' : 'Save'}
              </Button>
              {dirty && (
                <Button type="button" size="sm" variant="ghost" onClick={() => form.reset()}>
                  Discard
                </Button>
              )}
            </div>
          )}
        </form.Subscribe>
      </form>
      <dl className="m-0 grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">slug</dt>
        <dd className="m-0 break-all">{p.slug}</dd>
        <dt className="text-muted-foreground">repo</dt>
        <dd className="m-0 break-all">{p.repoPath}</dd>
        <dt className="text-muted-foreground">registered</dt>
        <dd className="m-0">{new Date(p.createdAt).toLocaleString()}</dd>
      </dl>
      <DangerZone p={p} />
    </>
  );
}

/** A list under a small heading in the Remove dialog. */
function Fate({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-1">
      <h3 className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">{title}</h3>
      <ul className="grid list-disc gap-0.5 pl-4 text-xs">{children}</ul>
    </div>
  );
}

/** Asks for the project's name before forgetting it; its runs and knowledge assets go too only when ticked. */
function Remove({ p, live, runs }: { p: ProjectView; live: number; runs: { spentUsd: number; claudeUsd?: number }[] }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState('');
  const [purge, setPurge] = useState(false);
  const remove = useMutation({
    mutationFn: () => removeProject(p.id, purge),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['runs'] });
      router.push('/');
    },
  });
  const named = typed.trim() === p.name;
  const spent = runs.reduce((n, r) => n + moneyUsd(r), 0); // the cost page counts money only
  const runsLine = `its ${runs.length} run${runs.length === 1 ? '' : 's'} (logs, artifacts, ${usd(spent)} of costs)`;
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (open) return;
        setTyped('');
        setPurge(false);
        remove.reset();
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" className="border-fail text-fail hover:bg-[var(--fail-soft)] hover:text-fail" disabled={live > 0} title={live ? 'A run of it is still going' : undefined}>
          <Trash2 aria-hidden /> Remove
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="font-sans">Remove {p.name}?</AlertDialogTitle>
          <AlertDialogDescription>Lamproom forgets this project. This cannot be undone.</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-3">
          <Fate title="Deleted">
            <li>its memory, imported tasks and import history</li>
            {purge && <li>{runsLine}, its knowledge assets and its box home</li>}
          </Fate>
          <Fate title="Kept">
            <li>
              the repo at <code className="break-all">{p.repoPath}</code> and its <code>.lamproom.yaml</code>
            </li>
            {!purge && <li>{runsLine}; adding the repo again brings them back</li>}
          </Fate>
          <Label className="flex items-start gap-2 text-xs font-normal">
            <Checkbox checked={purge} onCheckedChange={(v) => setPurge(v === true)} className="mt-0.5" />
            Also delete its runs and knowledge assets
          </Label>
          {purge && (
            <p role="alert" className="flex items-start gap-2 border-l-2 border-fail bg-[var(--fail-soft)] px-2 py-1 text-xs text-fail">
              <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              The usage reports lose this project&rsquo;s history: {usd(spent)} of spend disappears from the cost page, and its run logs are gone for good.
            </p>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="remove-name" className="text-xs font-normal">
              Type <b className="font-semibold">{p.name}</b> to confirm
            </Label>
            <Input id="remove-name" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
          </div>
        </div>
        {remove.error && (
          <p role="alert" className="text-xs text-fail">
            {remove.error.message}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={(e) => {
              e.preventDefault(); // stay open until the server says yes, so a refusal can be read
              remove.mutate();
            }}
            disabled={!named || remove.isPending}
          >
            {purge ? 'Remove project and runs' : 'Remove project'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The bottom of General: what cannot be undone, in red. */
function DangerZone({ p }: { p: ProjectView }) {
  const runs = useQuery(runsQuery);
  const mine = (runs.data ?? []).filter((r) => r.project === p.id);
  const live = mine.filter((r) => LIVE.has(r.status)).length;
  return (
    <section aria-labelledby="danger-h" className="grid gap-3 border border-fail p-4">
      <h3 id="danger-h" className="m-0 flex items-center gap-2 font-sans text-sm font-semibold text-fail">
        <TriangleAlert aria-hidden className="size-4" /> Danger zone
      </h3>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-0.5">
          <p className="m-0 font-sans text-sm font-semibold">Remove this project</p>
          <p className="m-0 font-sans text-xs text-[var(--ink-2)]">Lamproom forgets it. The repo stays; its runs stay unless you choose to delete them too.{live > 0 && ' Wait for its running runs to end first.'}</p>
        </div>
        <Remove p={p} live={live} runs={mine} />
      </div>
    </section>
  );
}

/** `/p/<slug>/settings/tasks`: where the project's tasks come from, and importing from there again. */
export function ProjectTaskSource() {
  const { p } = useProject();
  return p ? <TaskSource p={p} /> : null;
}

/** `/p/<slug>/settings/secrets`: the project's own, so not one of the inherited pages the wizard and the app's settings share. */
export function ProjectSecrets() {
  const { p } = useProject();
  return p ? <Secrets p={p} /> : null;
}

/** The saved source as one line. */
function sourceText(s: ProjectView['taskSource']) {
  if (!s) return 'Not defined yet: tasks are made by hand';
  if (s.kind === 'markdown') return s.fromMachine ? `Markdown file · ${s.label} from this machine · imported once` : `Markdown backlog · ${s.label} · imported once`;
  const last = `last synced ${s.lastSyncAt ? ago(s.lastSyncAt) : 'never'}`;
  if (s.kind === 'github') return `GitHub Issues · ${s.label} · open issues · ${syncText(s)} · ${last}`;
  return `Jira · ${s.label} · ${s.jql} · ${syncText(s)} · ${last}`;
}

/** The newest import as one line. */
function lastImportText(last: NonNullable<ProjectView['lastImport']>) {
  if (last.state === 'running') return 'last import running…';
  if (last.state === 'cancelled') return 'last import cancelled';
  if (last.state === 'failed') return last.error ? `last import failed: ${last.error}` : 'last import failed';
  return `last import ${ago(last.startedAt)}: ${last.created} new, ${last.updated} updated`;
}

function TaskSource({ p }: { p: ProjectView }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(() => taskDraftOf(p.taskSource));
  const files = useQuery(projectMarkdownFilesQuery(p.id));
  // The files git tracks in the checkout, which is what an import of a repo path reads, so the list says so.
  const repo: RepoFiles = {
    name: p.name,
    ...(p.source.kind === 'github' && { github: p.source.repo }),
    branch: p.baseBranch ?? 'HEAD',
    files: files.data?.files,
    truncated: files.data?.truncated,
    filesFailed: files.isError,
    listed: 'in the checkout',
    preview: (path) => previewBacklog({ projectId: p.id, path }),
  };
  const problem = tasksProblem(draft, useTasksFacts(draft, repo));
  const save = useMutation({
    // A Jira or GitHub source by hand imports only on Sync now; an automatic one always syncs when saved.
    mutationFn: (importNow: boolean) => {
      const c = toChoice(draft);
      return saveTaskSource(p.id, c.kind === 'jira' || c.kind === 'github' ? { ...c, importNow } : c);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['projects'] }),
  });
  const s = p.taskSource;
  const last = p.lastImport;
  const label =
    draft.kind === 'markdown'
      ? `Import ${draft.md.where === 'repo' ? draft.md.path : (draft.md.file?.name ?? 'the file')}`
      : (draft.kind === 'jira' && draft.jira.sync === 'auto') || (draft.kind === 'github' && draft.github.sync === 'auto')
        ? 'Save and sync now'
        : 'Save';
  const syncNow =
    (draft.kind === 'jira' && draft.jira.sync === 'manual' && s?.kind === 'jira' && s.label === draft.jira.key) ||
    (draft.kind === 'github' && draft.github.sync === 'manual' && s?.kind === 'github');
  const blocked = problem !== '' || save.isPending;
  return (
    <>
      <Head title="Task source">Where this project’s tasks come from. Tasks already on the board stay when you switch; delete the ones you don’t want.</Head>
      <ProjectNotices project={p} where="project" />
      <div className="grid gap-0.5">
        <p className="m-0">{sourceText(s)}</p>
        {last && (
          <p className={`m-0 text-xs ${last.state === 'failed' ? 'text-fail' : 'text-muted-foreground'}`}>
            {lastImportText(last)}
          </p>
        )}
      </div>
      <TasksStep draft={draft} onChange={setDraft} repo={repo} mode="settings" />
      <ErrorLine error={save.error} />
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Button size="sm" disabled={blocked} onClick={() => save.mutate(false)}>
          {label}
        </Button>
        {syncNow && (
          <Button size="sm" variant="outline" disabled={blocked} onClick={() => save.mutate(true)}>
            Sync now
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          {problem ||
            (save.isPending ? 'saving…' : save.data?.importId ? <ImportProgress key={save.data.importId} id={save.data.importId} reused={save.data.reused} /> : <span className="text-fail">{save.data?.lines.map((l) => l.replace(/^-- /, '')).join(' ')}</span>)}
        </span>
      </div>
    </>
  );
}

/**
 * One import as it goes: polled until it is done or failed, then the project is read again for its last import and
 * notices. `reused`: the server answered with an import that was already running, so the person's own was not started.
 */
function ImportProgress({ id, reused = false }: { id: string; reused?: boolean }) {
  const queryClient = useQueryClient();
  const q = useQuery(importQuery(id));
  const ended = !!q.data && q.data.state !== 'running';
  useEffect(() => {
    if (ended) void queryClient.invalidateQueries({ queryKey: ['projects'] });
  }, [ended, queryClient]);
  if (q.error) return <span className="text-fail">{q.error.message}</span>;
  if (reused) return <>An import of this project was already running{q.data?.pid != null ? ` (process ${q.data.pid})` : ''}; yours was not started. Import again when it ends.</>;
  if (!q.data || q.data.state === 'running') return <>importing…</>;
  if (q.data.state === 'failed') return <span className="text-fail">import failed: {q.data.error}</span>;
  return (
    <>
      {q.data.created} new, {q.data.updated} updated{q.data.note && ` · ${q.data.note}`}
    </>
  );
}

/** `/p/<slug>/settings/<section>`: one setting the project inherits from its type and Lamproom, and its override switch. */
export function ProjectSection() {
  const { section } = useParams<{ section: string }>();
  const { p } = useProject();
  const [notCommitted, setNotCommitted] = useState<string>(); // kept here: a save remounts the section below
  const def = SETTING_PAGES.find((x) => x.id === section && x.id !== 'overview');
  if (!p) return null;
  if (!def) return <p className="m-0">No settings section <code>{section}</code>.</p>;
  return <Inherited key={JSON.stringify([p.overrides, p.limits, p.image])} p={p} page={def.id} notCommitted={notCommitted} onSaved={(s) => setNotCommitted(s.notCommitted)} />;
}

function Inherited({ p, page, notCommitted, onSaved }: { p: ProjectView; page: PageId; notCommitted?: string; onSaved: (saved: Saved) => void }) {
  const queryClient = useQueryClient();
  const app = useQuery(appSettingsQuery);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(p.settings, p.limits, p.image));
  const save = useMutation({
    mutationFn: () => {
      const limits = toLimits(draft);
      // The limits and the image are a file in the repo: written only when they changed.
      return updateProject(p.id, { overrides: toOverrides(draft), ...(JSON.stringify(limits) !== JSON.stringify(p.limits) && { limits }), ...(toImage(draft) !== (p.image ?? null) && { image: toImage(draft) }) });
    },
    onSuccess: (saved) => {
      onSaved(saved);
      return queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
  const def = SETTING_PAGES.find((x) => x.id === page)!;
  if (!app.data) return <Loader />;
  const type = Object.hasOwn(PROJECT_TYPES, p.type) ? PROJECT_TYPES[p.type] : null; // a hand-edited record can name a type that does not exist
  const ctx = { autoImage: imageFor(p.analysed?.proposal?.toolchains ?? [])?.image ?? null, base: resolveSettings(app.data.app, p.type, {}), os: app.data.machine.os, typeName: type?.name ?? p.type, flows: type?.flows ?? [], repo: { name: p.name, branch: p.baseBranch } };
  const dirty = JSON.stringify(toOverrides(draft)) !== JSON.stringify(p.overrides) || JSON.stringify(toLimits(draft)) !== JSON.stringify(p.limits) || toImage(draft) !== (p.image ?? null);
  const ok = problems(draft, ctx).ok;
  return (
    <>
      <Head title={def.title}>{def.intro}</Head>
      <SettingPage page={page} draft={draft} onChange={setDraft} ctx={ctx} mode="project" onPage={() => undefined} />
      {/* Network only says what the sandbox may reach; the rest save here. */}
      {page !== 'network' && (
        <>
          <ErrorLine error={save.error} />
          <NotCommitted reason={notCommitted} />
          <div className="flex items-center gap-3 border-t border-border pt-4">
            <Button size="sm" disabled={!dirty || !ok || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
            {dirty && (
              <Button size="sm" variant="ghost" onClick={() => setDraft(draftFrom(p.settings, p.limits, p.image))}>
                Discard
              </Button>
            )}
            <span className="text-xs text-muted-foreground">{!ok ? 'fix the fields marked in red' : page === 'sandbox' ? 'limits and the box image go into the repo’s .lamproom.yaml, committed on the base branch' : ''}</span>
          </div>
        </>
      )}
      {page === 'sandbox' && !!p.approvals?.length && <Approvals p={p} />}
      {page === 'network' && !!p.networkHosts?.length && <Hosts p={p} />}
    </>
  );
}

/** What "Allow from now on" saved on a Trusted project; removing a rule means the agent asks again. */
function Approvals({ p }: { p: ProjectView }) {
  const queryClient = useQueryClient();
  const rules = p.approvals ?? [];
  const drop = useMutation({
    mutationFn: (i: number) => updateProject(p.id, { approvals: rules.filter((_, j) => j !== i) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['projects'] }),
  });
  return (
    <Field title="Allowed from now on" text="Agents in this project run these without asking. Removing one means the agent asks again.">
      <ul className={ul}>
        {rules.map((r, i) => (
          <li key={ruleText(r)} className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 last:border-b-0">
            <span>{ruleText(r)}</span>
            <Button variant="ghost" size="icon-sm" aria-label={`Remove ${ruleText(r)}`} disabled={drop.isPending} onClick={() => drop.mutate(i)}>
              <X aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <ErrorLine error={drop.error} />
    </Field>
  );
}

/** The hosts the project's sandboxes may reach, accepted from the analysis; at most 20, so a full list blocks Accept until one is removed. */
function Hosts({ p }: { p: ProjectView }) {
  const queryClient = useQueryClient();
  const hosts = p.networkHosts ?? [];
  const drop = useMutation({
    mutationFn: (host: string) => updateProject(p.id, { networkHosts: hosts.filter((h) => h !== host) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['projects'] }),
  });
  return (
    <Field title="Accepted hosts" text="Sandboxes in this project may reach these, besides the AI service. Removing one closes it; the analysis can propose it again.">
      <ul className={ul}>
        {hosts.map((h) => (
          <li key={h} className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 last:border-b-0">
            <span className="font-mono">{h}</span>
            <Button variant="ghost" size="icon-sm" aria-label={`Remove ${h}`} disabled={drop.isPending} onClick={() => drop.mutate(h)}>
              <X aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      <ErrorLine error={drop.error} />
    </Field>
  );
}
