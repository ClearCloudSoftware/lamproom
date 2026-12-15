'use client';
/**
 * Where a project's tasks come from (`docs/mockups/new-project-task-source.html`): Jira when it is connected in app
 * settings, the repo's GitHub issues when the GitHub CLI is logged in, a Markdown backlog in the repo or on this
 * machine, or none yet. The wizard's Tasks step, and the project settings' Task source page (`mode: 'settings'`).
 */
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Loader } from '@/components/loader';
import { EVERY, type Every, MAX_BACKLOG_BYTES } from '../../../packages/cli/src/task-source-rules.ts';
import { type GitHubView, githubQuery, jiraCountQuery, jiraProjectsQuery, jiraStatusQuery, previewBacklog } from '../api.ts';
import { defaultJql, type GithubState, jiraGuess, type JqlState, mdPathProblem, type TaskDraft, type tasksProblem } from './tasks-model.ts';

/**
 * The repo the backlog would be in: its Markdown files (once listed) and how to preview one. `branch` null: an empty
 * repo. `github`: its `owner/repo` when it is on GitHub, where its issues are. `truncated`: the list is not all of
 * them; `filesFailed`: listing them failed. `listed`: where the list comes from, `on <branch>` unless said.
 */
export interface RepoFiles {
  name: string;
  github?: string;
  branch: string | null;
  files?: { path: string; sizeKb: number }[];
  truncated?: boolean;
  filesFailed?: boolean;
  listed?: string;
  preview: (path: string) => Promise<{ tasks: number; titles: string[] }>;
}

const lbl = 'text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase';
const cfg = 'grid gap-2.5 border-b border-border bg-card py-2.5 pr-3.5 pb-3 pl-[52px]';
const note = 'm-0 font-sans text-xs text-muted-foreground';
const count = 'text-xs text-[var(--ink-2)] [&_b]:font-medium [&_b]:text-foreground';
/** A pick in a short list (Jira projects, Markdown files), dark when picked. */
const pickCls = 'group grid w-full items-baseline gap-2.5 border-b border-border px-2.5 py-[5px] text-left text-xs last:border-b-0 hover:bg-secondary aria-pressed:bg-foreground aria-pressed:text-background';
/** A segmented choice, dark when picked, as the mockup's. */
const seg = 'text-xs data-[state=on]:bg-foreground data-[state=on]:text-background data-[state=on]:hover:bg-foreground';
const soonCls = 'border border-dashed border-input px-1.5 text-[10px] tracking-[0.08em] whitespace-nowrap text-muted-foreground uppercase';

/** The wizard's heading for the step; the settings page has its own. */
export const tasksHead = (
  <>
    <h2>Where do this project’s tasks come from?</h2>
    <p>Pick one to start with. Only the ones set up in app settings can be picked. Later, the project’s settings → Task source imports again or from another source; tasks already on the board stay until you delete them.</p>
  </>
);

/** What Jira says of the picked query, asked 600 ms after the last keystroke. */
function useJiraCount(d: TaskDraft, connected: boolean) {
  const jql = d.kind === 'jira' && d.jira.key && connected ? d.jira.jql.trim() : '';
  const [asked] = useDebouncedValue(jql, { wait: 600 });
  const q = useQuery({ ...jiraCountQuery(asked), enabled: asked !== '' && asked === jql });
  const state: JqlState = jql === '' ? 'ok' : asked !== jql || q.isPending ? 'checking' : q.isError ? 'bad' : q.data.count === 0 ? 'empty' : 'ok';
  return { state, n: q.data?.count, error: q.error?.message };
}

const githubState = (gh: GitHubView | undefined, repo: RepoFiles): GithubState => (!repo.github ? 'local' : gh?.status.state === 'connected' ? 'ok' : 'signed-out');

/** `tasksProblem`'s inputs, for the wizard's footer and the settings page's button. */
export function useTasksFacts(draft: TaskDraft, repo: RepoFiles): Parameters<typeof tasksProblem>[1] {
  const jira = useQuery(jiraStatusQuery);
  const gh = useQuery(githubQuery);
  const jiraConnected = jira.data?.connected === true;
  const { state } = useJiraCount(draft, jiraConnected);
  return {
    jiraConnected,
    repoFiles: repo.branch === null ? [] : repo.files?.map((f) => f.path),
    repoFilesFailed: repo.filesFailed,
    repoFilesPartial: repo.truncated,
    jql: state,
    github: githubState(gh.data, repo),
  };
}

function Radio({ on }: { on: boolean }) {
  return <span aria-hidden className={`row-span-2 size-3.5 justify-self-center border ${on ? 'border-run bg-run shadow-[inset_0_0_0_3px_var(--card)]' : 'border-input bg-card'}`} />;
}

const row = 'grid w-full grid-cols-[28px_1fr_auto] items-center gap-x-2.5 gap-y-0.5 border-b border-border px-3.5 py-[11px] text-left';
function Pick({ on, name, state, text, onPick }: { on: boolean; name: string; state: ReactNode; text: string; onPick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPick} className={`${row} hover:bg-secondary aria-pressed:bg-[var(--run-soft)] aria-pressed:shadow-[inset_3px_0_0_var(--run)]`}>
      <Radio on={on} />
      <b>{name}</b>
      {state}
      <small className="col-start-2 font-sans text-xs text-[var(--ink-2)]">{text}</small>
    </button>
  );
}

type SyncDraft = TaskDraft['github'];

const JIRA_TEXT = 'A Jira project’s issues, as tasks on the board.';

/** A source that can't be picked yet: shown, so you know it exists, with why and what to do. `lost`: it was picked, and went away. */
function Unavailable({ name, text, state, lost, children }: { name: string; text: string; state: string; lost?: boolean; children?: ReactNode }) {
  return (
    <>
      <div
        aria-disabled
        className={`${row} text-muted-foreground ${lost ? 'bg-[var(--wait-soft)] shadow-[inset_3px_0_0_var(--wait)]' : 'bg-[repeating-linear-gradient(135deg,transparent_0_6px,var(--secondary)_6px_7px)]'}`}
      >
        <span aria-hidden className="row-span-2 size-3.5 justify-self-center border border-dashed border-input bg-card" />
        <b>{name}</b>
        <span className={`${lbl} text-wait`}>{state}</span>
        <small className="col-start-2 font-sans text-xs">{text}</small>
      </div>
      {children && <div className="grid gap-2 border-b border-border py-2.5 pr-3.5 pb-3 pl-[52px] font-sans text-xs text-[var(--ink-2)]">{children}</div>}
    </>
  );
}

export function TasksStep({ draft, onChange, repo, mode }: { draft: TaskDraft; onChange: (d: TaskDraft) => void; repo: RepoFiles; mode: 'wizard' | 'settings' }) {
  const jira = useQuery(jiraStatusQuery);
  const connected = jira.data?.connected === true;
  const projects = useQuery({ ...jiraProjectsQuery, enabled: connected });
  const guess = projects.data && jiraGuess(projects.data.projects, repo.name);
  const pick = (kind: TaskDraft['kind']) =>
    onChange(kind === 'jira' && !draft.jira.key && guess ? { ...draft, kind, jira: { ...draft.jira, key: guess.key, jql: defaultJql(guess.key) } } : { ...draft, kind });
  const j = jira.data;
  const site = j && (j.siteName || (j.baseUrl && URL.canParse(j.baseUrl) ? new URL(j.baseUrl).host : j.email));

  let jiraRow: ReactNode;
  if (connected) {
    jiraRow = (
      <>
        <Pick on={draft.kind === 'jira'} name="Jira" text={JIRA_TEXT} onPick={() => pick('jira')} state={<span className={`${lbl} text-run`}>connected{site && ` · ${site}`}</span>} />
        {draft.kind === 'jira' && <JiraPanel draft={draft} onChange={onChange} guess={guess?.key} projects={projects} mode={mode} />}
      </>
    );
  } else {
    // Not set up in app settings: shown, so you know it exists, but it can't be picked until it is.
    const lost = draft.kind === 'jira';
    jiraRow = (
      <Unavailable name="Jira" text={JIRA_TEXT} state={j ? (lost ? 'disconnected' : 'not set up') : ''} lost={lost}>
        {j && (
          <>
            <span>
              {lost ? (
                'Jira stopped accepting Lamproom’s connection. Reconnect it in app settings, or pick another source.'
              ) : (
                <>
                  Connect Jira in <b>app settings → Connections → Task providers</b>, with OAuth or an API token. It opens in a new tab; what you picked here stays.
                </>
              )}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" asChild>
                <a href="/settings/connections/tasks/jira" target="_blank" rel="noreferrer">
                  Open Jira settings <ExternalLink aria-hidden />
                </a>
              </Button>
              <Button size="sm" variant="outline" disabled={jira.isFetching} onClick={() => void jira.refetch()}>
                {jira.isFetching ? 'Checking…' : 'Check again'}
              </Button>
            </div>
          </>
        )}
      </Unavailable>
    );
  }

  return (
    <div className="mb-3.5 border border-border">
      {jiraRow}
      <GithubRow draft={draft} onChange={onChange} pick={() => pick('github')} repo={repo} mode={mode} />
      <Pick
        on={draft.kind === 'markdown'}
        name="Markdown backlog"
        text="A backlog file, in this repository or on this machine. Importing again updates the tasks instead of adding copies."
        onPick={() => pick('markdown')}
        state={<span className={lbl}>nothing to set up</span>}
      />
      {draft.kind === 'markdown' && <MdPanel draft={draft} onChange={onChange} repo={repo} mode={mode} />}
      <Pick
        on={draft.kind === 'later'}
        name="Define the task source later"
        text="Start with tasks you make by hand on the board; pick a source in the project’s settings when you are ready."
        onPick={() => pick('later')}
        state={<span />}
      />
      <div className="flex flex-wrap items-center gap-2 px-3.5 py-[9px] text-xs text-muted-foreground">
        <span className={soonCls}>coming soon</span>Linear, Webhook
      </div>
    </div>
  );
}

function JiraPanel({ draft, onChange, guess, projects, mode }: { draft: TaskDraft; onChange: (d: TaskDraft) => void; guess?: string; projects: { data?: { projects: { key: string; name: string }[] }; isPending: boolean; error: Error | null }; mode: 'wizard' | 'settings' }) {
  const c = useJiraCount(draft, true);
  const set = (p: Partial<TaskDraft['jira']>) => onChange({ ...draft, jira: { ...draft.jira, ...p } });
  const list = projects.data?.projects ?? [];
  const ordered = [...list.filter((p) => p.key === guess), ...list.filter((p) => p.key !== guess)];
  const { key, jql } = draft.jira;
  return (
    <div className={cfg}>
      <div className="grid gap-1">
        <span className={lbl}>Jira project</span>
        {projects.isPending ? (
          <Loader label="Asking Jira for its projects…" />
        ) : projects.error ? (
          <p className="m-0 text-xs text-fail">{projects.error.message}</p>
        ) : (
          <div role="group" aria-label="Jira project" className="max-h-[168px] overflow-auto border border-input bg-card">
            {ordered.map((p) => (
              <button key={p.key} type="button" aria-pressed={key === p.key} onClick={() => set({ key: p.key, jql: defaultJql(p.key) })} className={`${pickCls} grid-cols-[48px_minmax(0,1fr)]`}>
                <b className="font-semibold">{p.key}</b>
                <span className="truncate font-sans text-[var(--ink-2)] group-aria-pressed:text-background">
                  {p.name}
                  {p.key === guess && <em className="ml-1.5 text-[10px] tracking-[0.08em] text-run uppercase not-italic group-aria-pressed:text-[var(--wait-ink)]">matches the repo</em>}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {key && (
        <>
          <div className="grid gap-1">
            <span className={lbl}>which issues · JQL</span>
            <Input value={jql} onChange={(e) => set({ jql: e.target.value })} spellCheck={false} aria-label="JQL query" aria-invalid={c.state === 'bad' || !jql.trim() ? true : undefined} className="font-mono text-xs" />
            <span className={count}>
              {c.state === 'checking' ? (
                'asking Jira…'
              ) : c.state === 'bad' ? (
                <span className="text-fail">{c.error || 'Jira can’t read this query. Check the field names and the quotes.'}</span>
              ) : c.state === 'empty' ? (
                <span className="text-wait">matches no issues in {key}: the board starts empty</span>
              ) : (
                c.n !== undefined && (
                  <>
                    <b>{c.n} issues</b> match
                  </>
                )
              )}
            </span>
          </div>
          <SyncFields value={draft.jira} onChange={set} mode={mode} kept="an issue left the query" />
        </>
      )}
      <p className={note}>Jira statuses are matched to the board’s by name; the project’s Types page flags the ones Jira is missing.</p>
    </div>
  );
}

/** How a Jira or GitHub source syncs: automatically every so often, or by hand. `kept`: what does not delete a task. */
function SyncFields({ value, onChange: set, mode, kept }: { value: SyncDraft; onChange: (p: Partial<SyncDraft>) => void; mode: 'wizard' | 'settings'; kept: string }) {
  const { sync, everyMin, importNow } = value;
  return (
    <div className="grid gap-1">
      <span className={lbl}>sync</span>
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup type="single" size="sm" variant="outline" spacing={0} aria-label="Sync" value={sync} onValueChange={(v) => v && set({ sync: v as 'auto' | 'manual' })}>
          <ToggleGroupItem value="auto" className={seg}>
            automatically
          </ToggleGroupItem>
          <ToggleGroupItem value="manual" className={seg}>
            by hand
          </ToggleGroupItem>
        </ToggleGroup>
        {sync === 'auto' && (
          <ToggleGroup type="single" size="sm" variant="outline" spacing={0} aria-label="How often" value={String(everyMin)} onValueChange={(v) => v && set({ everyMin: Number(v) as Every })}>
            {Object.entries(EVERY).map(([m, l]) => (
              <ToggleGroupItem key={m} value={m} className={seg}>
                {l}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </div>
      {sync === 'auto' ? (
        <span className={note}>{mode === 'wizard' ? 'The first sync runs right after the clone.' : 'The first sync runs when you save.'} Each sync brings in new issues and updates changed ones; tasks are never deleted because {kept}.</span>
      ) : (
        // In settings, the page's Sync now button does this.
        mode === 'wizard' && (
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--ink-2)]">
            <Checkbox checked={importNow} onCheckedChange={(v) => set({ importNow: v === true })} />
            import them right after the clone; after that, sync from the project’s settings → Task source
          </label>
        )
      )}
    </div>
  );
}

function GithubRow({ draft, onChange, pick, repo, mode }: { draft: TaskDraft; onChange: (d: TaskDraft) => void; pick: () => void; repo: RepoFiles; mode: 'wizard' | 'settings' }) {
  const gh = useQuery(githubQuery);
  const state = githubState(gh.data, repo);
  const text = `${repo.github ?? 'The repo'}’s open issues, as tasks on the board.`;
  if (state === 'ok') {
    const login = gh.data?.status.state === 'connected' ? gh.data.status.login : '';
    return (
      <>
        <Pick on={draft.kind === 'github'} name="GitHub Issues" text={text} onPick={pick} state={<span className={`${lbl} text-run`}>gh · {login}</span>} />
        {draft.kind === 'github' && (
          <div className={cfg}>
            <SyncFields value={draft.github} onChange={(p) => onChange({ ...draft, github: { ...draft.github, ...p } })} mode={mode} kept="an issue was closed" />
            <p className={note}>Read through the GitHub CLI’s login, as the repo is. The board’s status changes are not written back to GitHub yet.</p>
          </div>
        )}
      </>
    );
  }
  if (state === 'local') return <Unavailable name="GitHub Issues" text={text} state="not on GitHub" lost={draft.kind === 'github'} />;
  return (
    <Unavailable name="GitHub Issues" text={text} state={gh.data ? 'gh not logged in' : ''} lost={draft.kind === 'github'}>
      {gh.data && (
        <>
          <span>
            Log the GitHub CLI in: <code className="bg-secondary px-1 py-px">gh auth login</code> in a terminal. <b>App settings → Connections → Source repositories</b> says what it holds.
          </span>
          <div>
            <Button size="sm" variant="outline" disabled={gh.isFetching} onClick={() => void gh.refetch()}>
              {gh.isFetching ? 'Checking…' : 'Check again'}
            </Button>
          </div>
        </>
      )}
    </Unavailable>
  );
}

function MdPanel({ draft, onChange, repo, mode }: { draft: TaskDraft; onChange: (d: TaskDraft) => void; repo: RepoFiles; mode: 'wizard' | 'settings' }) {
  const set = (p: Partial<TaskDraft['md']>) => onChange({ ...draft, md: { ...draft.md, ...p } });
  const { where, path, file } = draft.md;
  const bad = mdPathProblem(path);
  // A list cut short may not hold the file: then the preview says whether it is there.
  const found = repo.branch !== null && (!!repo.files?.some((f) => f.path === path) || (!!repo.files && !!repo.truncated));
  const missing = repo.branch === null || (!!repo.files && !found);
  const listed = repo.listed ?? `on ${repo.branch ?? 'the default branch'}`;
  const preview = useQuery({ queryKey: ['backlog-preview', repo.github ?? repo.name, repo.branch, path], queryFn: () => repo.preview(path), enabled: where === 'repo' && !bad && found, retry: false, staleTime: 60_000 });
  const chooser = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState('');
  const choose = async (f: File) => {
    setFileError('');
    if (f.size > MAX_BACKLOG_BYTES) return setFileError(`${f.name} is larger than ${MAX_BACKLOG_BYTES / 1024} KB`);
    setReading(true);
    try {
      const content = await f.text();
      set({ file: { name: f.name, content, ...(await previewBacklog({ content })) } });
    } catch (e) {
      setFileError((e as Error).message);
    } finally {
      setReading(false);
    }
  };
  const tail = `${mode === 'wizard' ? 'Imported once, right after the clone, and never synced.' : 'Imported once, now, and never synced.'} Once it is imported, delete the file yourself: from then on the board is the only list of tasks.${mode === 'wizard' ? ' To import again, or from another file, use the project’s settings → Task source.' : ''}`;
  const fail = (text: string) => <span className="text-xs text-fail">{text}</span>;

  return (
    <div className={cfg}>
      <div className="grid gap-1">
        <span className={lbl}>the file is</span>
        <ToggleGroup type="single" size="sm" variant="outline" spacing={0} aria-label="Where the file is" value={where} onValueChange={(v) => v && set({ where: v as 'repo' | 'machine' })} className="w-fit">
          <ToggleGroupItem value="repo" className={seg}>
            in {repo.name}
          </ToggleGroupItem>
          <ToggleGroupItem value="machine" className={seg}>
            on this machine
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {where === 'machine' ? (
        <>
          <div className="grid gap-1">
            <span className={lbl}>markdown file</span>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" disabled={reading} onClick={() => chooser.current?.click()}>
                {file ? 'Choose another file…' : 'Choose a file…'}
              </Button>
              <input
                ref={chooser}
                type="file"
                accept=".md,.markdown,text/markdown"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = ''; // the same file again is a new choice
                  if (f) void choose(f);
                }}
              />
              {file ? (
                <span className={count}>
                  <b>{file.name}</b> · {Math.max(0.1, new TextEncoder().encode(file.content).length / 1024).toFixed(1)} KB
                </span>
              ) : (
                <span className={count}>any .md file: a plan, an export, notes</span>
              )}
            </div>
            {fileError
              ? fail(fileError)
              : file && (
                  <span className={count}>
                    {file.tasks ? (
                      <>
                        <b>{file.tasks} tasks</b>: {file.titles.join(' · ')}
                        {file.tasks > file.titles.length && ' …'}
                      </>
                    ) : (
                      <>
                        <b>no headings or lists the parser reads</b> · the importer agent reads it, a few cents on haiku
                      </>
                    )}
                  </span>
                )}
          </div>
          <p className={note}>{tail}</p>
        </>
      ) : (
        <>
          <div className="grid gap-1">
            <span className={lbl}>backlog file, in {repo.name}</span>
            <Input value={path} onChange={(e) => set({ path: e.target.value })} spellCheck={false} aria-label="Backlog file" placeholder="BACKLOG.md" aria-invalid={bad || missing ? true : undefined} className="font-mono" />
            {bad
              ? fail(bad)
              : missing
                ? fail(`not ${listed}, so there is nothing to import: pick one of its files below, or a file on this machine`)
                : repo.filesFailed && !repo.files
                  ? fail(`the repo’s files could not be listed: pick a file on this machine`)
                : preview.error
                  ? fail(preview.error.message)
                  : preview.data && (
                      <span className={count}>
                        <b>{preview.data.tasks ? `${preview.data.tasks} tasks` : 'no headings or lists the parser reads'}</b> ·{' '}
                        {preview.data.tasks ? `imported ${mode === 'wizard' ? 'right after the clone' : 'when you press Import'}` : `the importer agent reads it${mode === 'wizard' ? ' after the clone' : ''}, a few cents on haiku`}
                      </span>
                    )}
          </div>
          {repo.branch !== null &&
            repo.files &&
            (repo.files.length ? (
              <div className="grid gap-1">
                <span className={lbl}>
                  markdown files {listed} · {repo.truncated ? `the first ${repo.files.length}; type a path for another` : repo.files.length}
                </span>
                <div role="group" aria-label="Markdown files in the repository" className="max-h-[168px] overflow-auto border border-input bg-card">
                  {repo.files.map((f) => {
                    const cut = f.path.lastIndexOf('/') + 1;
                    return (
                      <button key={f.path} type="button" aria-pressed={path === f.path} onClick={() => set({ path: f.path })} className={`${pickCls} grid-cols-[minmax(0,1fr)_64px]`}>
                        <b className="truncate font-medium">
                          <span className="font-mono text-muted-foreground group-aria-pressed:text-[var(--done)]">{f.path.slice(0, cut)}</span>
                          {f.path.slice(cut)}
                        </b>
                        <small className="text-right text-[11px] text-muted-foreground group-aria-pressed:text-background">{f.sizeKb} KB</small>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className={note}>
                {repo.name} has no markdown files {listed} yet.
              </p>
            ))}
          <p className={note}>
            Each <code>##</code> heading or list item becomes a task; <code>{'{#id .story parent=…}'}</code> after it sets its key, type and parent. {tail}
          </p>
        </>
      )}
    </div>
  );
}
