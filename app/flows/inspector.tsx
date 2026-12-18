'use client';
/** The inspector: the selected step, the selected route, or with nothing selected, the flow itself. */
import { useRef, useState } from 'react';
import type { InputHTMLAttributes, ReactNode } from 'react';
import { useForm } from '@tanstack/react-form';
import type { AnyFieldApi } from '@tanstack/react-form';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSelector } from '@tanstack/react-store';
import { entries, isRework } from '../../packages/core/src/flow/flow.ts';
import {
  conditionOf,
  edgesOf,
  egressError,
  flowDef,
  effortText,
  fromFlowValues,
  fromValues,
  modelText,
  isMapping,
  NAME,
  remove,
  reworked,
  setCondition,
  setStep,
  stepNameError,
  stepsOf,
  target,
  toFlowValues,
  toValues,
  upstream,
  VAR_NAME,
} from './draft.ts';
import type { Condition, Draft, FlowValues, StepValues } from './draft.ts';
import { editor, selectedStep } from './editor.ts';
import { Pencil } from 'lucide-react';
import { WarnIcon } from './icons.tsx';
import { PromptFileEditor, SystemPromptEditor } from './prompt-editor.tsx';
import { modelsQuery } from '../projects/api.ts';
import { pluginsQuery } from '../library/api.ts';

const ADAPTERS = ['claude-code', 'opencode'];
const CLASSES = ['deep', 'standard', 'fast'];
/** The loader's permission modes, as lr-run-agent accepts them. */
const MODES = ['default', 'acceptEdits', 'plan', 'dontAsk', 'bypassPermissions', 'auto'];
/** The two credentials OpenSandbox can inject; the loader refuses any other. */
const CREDENTIALS = ['CLAUDE_CODE_OAUTH_TOKEN', 'OPENROUTER_API_KEY'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** Claude Code's model aliases. OpenCode's model is picked from the approved list instead (`OpencodeModel`). */
const CLAUDE_MODELS = ['haiku', 'sonnet', 'opus'];
/** The flow-designer guide's words for each condition. */
const WHEN: Record<Condition, string> = {
  always: 'Unconditional. The moment the step before it finishes, this one becomes eligible.',
  on_pass: 'Only when the previous step reported success. This is the happy path out of a review or a health check.',
  on_fail: 'Only when it failed — and it usually points backwards, which is what makes a rework loop.',
};

const positive = (v: string) => (v === '' || Number(v) > 0 ? undefined : 'more than 0, or empty');
const whole = (v: string) => (v === '' || (Number.isInteger(Number(v)) && Number(v) > 0) ? undefined : 'a whole number above 0, or empty');
const typeName = (v: string) => (NAME.test(v) ? undefined : 'lowercase letters, digits, - and _ only');
const inFolder = (v: string) =>
  v.startsWith('/') || v.startsWith('~') || v.split(/[\\/]/).includes('..') ? 'a path inside the folder, relative to it' : undefined;
const TOOL_HINT = 'a tool or pattern, like Read or Bash(pnpm *)';
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const cls = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

const Head = ({ kind, name }: { kind: string; name?: string }) => (
  <div className="ph">
    <span className="lbl">{kind}</span>
    <span className="sp" />
    {name && <span className="lbl ident">{name}</span>}
  </div>
);

function Row({ id, label, errors, children }: { id: string; label: string; errors?: unknown[]; children: ReactNode }) {
  const said = (errors ?? []).filter(Boolean).map(String);
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <span className="in-v">
        {children}
        {said.length > 0 && <em className="in-err">{said.join('; ')}</em>}
      </span>
    </>
  );
}

/** An input that adds one name to a list of chips on Enter, once `check` lets it. */
function AddChip({ id, placeholder, options, check, onAdd }: { id: string; placeholder: string; options?: string[]; check: (v: string) => string | undefined; onAdd: (v: string) => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();
  const add = () => {
    const v = value.trim();
    const problem = v ? check(v) : undefined;
    if (!v || problem) return setError(problem);
    onAdd(v);
    setValue('');
  };
  return (
    <span className="add">
      <input
        id={id}
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        list={options?.length ? `${id}-options` : undefined}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setValue(e.target.value);
          setError(undefined);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          add();
        }}
      />
      {options?.length ? (
        <datalist id={`${id}-options`}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      ) : null}
      {error && <em className="in-err">{error}</em>}
    </span>
  );
}

type ChipsOptions = { none: string; add: string; check: (v: string) => string | undefined; tone?: string; bad?: (t: string) => boolean; options?: string[] };

/** A list field as removable chips and an input that adds one; both panels' forms use it, handing it their TanStack field. */
function Chips({ field: f, id, o }: { field: AnyFieldApi; id: string; o: ChipsOptions }) {
  const value: string[] = f.state.value;
  return (
    <>
      <div className="chips">
        {value.map((t, i) => (
          <span key={`${t}-${i}`} className={cls('chip', o.tone, o.bad?.(t) && 'bad')}>
            {t}
            <button type="button" onClick={() => f.removeValue(i)} title={`Remove ${t}`} aria-label={`Remove ${t}`}>
              ×
            </button>
          </span>
        ))}
        {value.length === 0 && <span className="chip">{o.none}</span>}
      </div>
      <AddChip id={id} placeholder={o.add} options={o.options?.filter((x) => !value.includes(x))} check={(v) => (value.includes(v) ? 'already listed' : o.check(v))} onAdd={(v) => f.pushValue(v)} />
    </>
  );
}

/**
 * OpenCode's model, picked from the models approved under Settings → Agents → OpenCode models, never typed: the run
 * check refuses any other. A value the list lacks, as written in the file, stays shown and marked until it is changed.
 */
function OpencodeModel({ id, value, unset, onChange }: { id: string; value: string; unset: string; onChange: (v: string) => void }) {
  const q = useQuery(modelsQuery);
  const approved = q.data?.approved ?? [];
  const picked = approved.find((m) => m.id === value);
  return (
    <>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{unset}</option>
        {value !== '' && !picked && <option value={value}>{value} (not approved)</option>}
        {approved.map((m) => (
          <option key={m.id} value={m.id}>
            {m.id}
            {m.local ? ' · local' : m.free ? ' · free' : ''}
            {m.problem ? ' (refused)' : ''}
          </option>
        ))}
      </select>
      {q.data && approved.length === 0 && (
        <em className="in-err">
          No models approved yet: <a href="/settings/agents/models">approve some</a>
        </em>
      )}
      {value !== '' && !picked && q.data && <em className="in-err">not an approved model; pick one</em>}
      {picked?.problem && <em className="in-err">{picked.problem}</em>}
      {picked?.free && !picked.local && <em className="in-err">free: its provider may keep your prompts, which include the project&rsquo;s code</em>}
      {picked?.local && picked.warning && <em className="in-err">{picked.warning}</em>}
    </>
  );
}

type TextKey = 'shell' | 'model' | 'prompt' | 'skill' | 'budget' | 'max_turns' | 'timeout' | 'attempts';
/** Every field of the step form that holds a list of chips. */
type ListKey = { [K in keyof StepValues]: StepValues[K] extends string[] ? K : never }[keyof StepValues];

/**
 * A class and a model never share a step or the defaults: whichever was just filled in empties the other. `emptied`
 * holds the class a typed model emptied, and clearing the model brings it back.
 */
function exclusive(name: string, form: { getFieldValue: (n: 'class' | 'model') => string; setFieldValue: (n: 'class' | 'model', v: string) => void }, emptied: { current: string }) {
  if (name === 'class') {
    // Only a class picked forgets the one remembered: emptying it here, for a typed model, comes through this listener too.
    if (form.getFieldValue('class')) {
      emptied.current = '';
      form.setFieldValue('model', '');
    }
  } else if (name === 'model') {
    const cls = form.getFieldValue('class');
    if (form.getFieldValue('model')) {
      if (cls) emptied.current = cls;
      form.setFieldValue('class', '');
    } else if (emptied.current) {
      form.setFieldValue('class', emptied.current);
      emptied.current = '';
    }
  }
}

/** The flow file's `sandbox:` key, which the designer keeps as written. */
const sandboxed = (draft: Draft) => isMapping(draft.sandbox);

function StepPanel({ id, draft, problems }: { id: string; draft: Draft; problems: string[] }) {
  const step = stepsOf(draft)[id];
  // The form holds every field it shows, so each change is laid over the step as it was when selected: a field
  // emptied and filled again keeps its key's place in the file. Only this form edits a step's keys while it is open.
  const [selected] = useState(step);
  const emptied = useRef('');
  const form = useForm({
    defaultValues: toValues(id, step),
    listeners: {
      onChange: ({ formApi, fieldApi }) => {
        if (fieldApi.name === 'name') return; // a rename lands when the field is left
        exclusive(fieldApi.name, formApi, emptied);
        const at = selectedStep(); // read now: a rename may have moved it since this field was drawn
        if (at !== undefined) editor.actions.edit((d) => setStep(d, at, fromValues(formApi.state.values, selected)));
      },
    },
  });
  // Every skill the library holds, as the `/plugin:name` a step writes, offered after the step's own `skills:` folders.
  // The field stays free text.
  const library = useQuery(pluginsQuery);
  const skillOptions = (library.data?.plugins ?? []).flatMap((p) => p.skills.map((s) => `/${p.name}:${s.slug}`));
  const names = Object.keys(stepsOf(draft));
  const rename = (to: string) => {
    if (to !== id && !stepNameError(to) && !names.includes(to)) editor.actions.rename(id, to);
  };
  const defaults = draft.defaults ?? {};
  const inherited = (v: unknown, none = 'not set') => (v === undefined ? none : `${String(v)} (flow default)`);
  // Left empty, the model comes from the step's class, else the defaults' model or class, else standard.
  const modelUnset = step.class !== undefined ? `${step.class} class` : inherited(defaults.model ?? (defaults.class === undefined ? undefined : `${defaults.class} class`), 'standard class');
  // A step with any permissions of its own replaces the defaults' whole, so its mode is the loader's own again.
  const modeOf = (own: boolean) => (own ? 'acceptEdits' : defaults.permissions?.mode ?? 'acceptEdits');
  const modeUnset = step.permissions !== undefined ? 'acceptEdits' : inherited(defaults.permissions?.mode, 'acceptEdits');
  const supplied = upstream(draft, id);
  const attempts = reworked(draft).has(id) || step.max_attempts !== undefined;
  // ponytail: one group open at a time, all closed on a new selection (the panel remounts per step)
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<'prompt' | 'system' | null>(null);
  const pencil = (what: 'prompt' | 'system', label: string, disabled = false) => (
    <button type="button" className="in-pen" disabled={disabled} onClick={() => setEditing(what)} title={label} aria-label={label}>
      <Pencil size={13} strokeWidth={1.75} aria-hidden />
    </button>
  );

  const input = (name: TextKey, label: string, props: InputHTMLAttributes<HTMLInputElement> = {}, check?: (v: string) => string | undefined, after?: ReactNode) => (
    <form.Field name={name} validators={check && { onChange: ({ value }) => check(value) }}>
      {(f) => (
        <Row id={`f-${name}`} label={label} errors={f.state.meta.errors}>
          <input
            id={`f-${name}`}
            value={f.state.value}
            onChange={(e) => f.handleChange(e.target.value)}
            onBlur={f.handleBlur}
            spellCheck={false}
            autoComplete="off"
            {...props}
          />
          {after}
        </Row>
      )}
    </form.Field>
  );
  const select = (name: 'adapter' | 'effort' | 'class' | 'mode', label: string, options: string[], unset: string) => (
    <form.Field name={name}>
      {(f) => (
        <Row id={`f-${name}`} label={label}>
          <select id={`f-${name}`} value={f.state.value} onChange={(e) => f.handleChange(e.target.value)}>
            <option value="">{unset}</option>
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </Row>
      )}
    </form.Field>
  );
  const chips = (name: ListKey, o: ChipsOptions) => (
    <form.Field name={name} mode="array">
      {(f) => <Chips field={f} id={`f-${name}`} o={o} />}
    </form.Field>
  );

  const group = (key: string, title: string, summary: (v: StepValues) => string, body: ReactNode) => (
    <div className={cls('in-g', open === key && 'open')}>
      <button type="button" className="in-gh" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
        <b>{title}</b>
        <form.Subscribe selector={(s) => s.values}>{(v) => <span>{summary(v)}</span>}</form.Subscribe>
      </button>
      {open === key && body}
    </div>
  );
  const or = (v: string, d: unknown) => v || (d === undefined ? '' : String(d));
  const list = (l: string[], none: string) => (l.length ? l.join(', ') : none);

  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <Head kind="step" name={id} />
      <div className="in-b">
        <div className="in-f">
          <form.Field
            name="name"
            validators={{
              onChange: ({ value }) => (stepNameError(value) ?? (value !== id && names.includes(value) ? 'another step has that name' : undefined)),
            }}
          >
            {(f) => (
              <Row id="f-name" label="Name" errors={f.state.meta.errors}>
                <input
                  id="f-name"
                  value={f.state.value}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => f.handleChange(e.target.value)}
                  onBlur={() => {
                    f.handleBlur();
                    rename(f.state.value);
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && rename(f.state.value)}
                />
              </Row>
            )}
          </form.Field>
          <form.Field name="kind">
            {(f) => (
              <Row id="f-kind" label="Runs">
                <select id="f-kind" value={f.state.value} onChange={(e) => f.handleChange(e.target.value as 'agent' | 'shell' | 'manual' | 'app')}>
                  <option value="agent">an agent</option>
                  <option value="shell">a shell command</option>
                  <option value="app">the project&rsquo;s app</option>
                  <option value="manual">a person</option>
                </select>
              </Row>
            )}
          </form.Field>
        </div>
        {problems.length > 0 && (
          <div className="chip bad problems">
            <WarnIcon /> {plural(problems.length, 'problem')} — see the strip below
          </div>
        )}
      </div>

      <form.Subscribe selector={(s) => [s.values.kind, s.values.adapter || defaults.adapter] as const}>
        {([kind, adapter]) =>
          kind === 'manual' ? (
            group(
              'task',
              'Task',
              (v) => v.manual || 'nothing for the person to do yet',
              <>
                <div className="in-f">
                  <form.Field name="manual">
                    {(f) => (
                      <Row id="f-manual" label="Instructions">
                        <textarea
                          id="f-manual"
                          rows={3}
                          value={f.state.value}
                          placeholder="what the person does, like: read the notes and sign them off"
                          onChange={(e) => f.handleChange(e.target.value)}
                          onBlur={f.handleBlur}
                        />
                      </Row>
                    )}
                  </form.Field>
                </div>
                <p className="in-note">It asks whoever answers the run, in the terminal, on the runs page or in Slack, to do this, then Done or Not done. Done is a pass. Their note is the step&rsquo;s output.</p>
              </>,
            )
          ) : kind === 'app' ? (
            group(
              'command',
              'App check',
              (v) => ['starts the app', v.timeout ? `${v.timeout} min` : '30 min'].join(' · '),
              <>
                <div className="in-f">{input('timeout', 'Timeout', { type: 'number', min: 1, step: 1, placeholder: '30 (minutes)' }, positive)}</div>
                <p className="in-note">
                  Starts the <code>app:</code> in the folder&rsquo;s <code>.lamproom.yaml</code> on a free port, fetches each of its pages and reports the status, time and title of each, with the app&rsquo;s last lines. A page answering 400 or more, or an app that never answers, is a fail. With no <code>app:</code> the step passes without running anything. It runs in the run&rsquo;s folder
                  {sandboxed(draft) ? ', in the flow’s sandbox' : ', at the project’s isolation: in a box, or on this machine only for a Trusted project'}. Not available under the <code>opensandbox</code> runtime.
                </p>
              </>,
            )
          ) : kind === 'shell' ? (
            group(
              'command',
              'Command',
              (v) => [v.shell || "the project's check", v.timeout ? `${v.timeout} min` : '30 min'].join(' · '),
              <>
                <div className="in-f">
                  {input('shell', 'Command', { placeholder: "empty: the project's check_command" })}
                  {input('timeout', 'Timeout', { type: 'number', min: 1, step: 1, placeholder: '30 (minutes)' }, positive)}
                </div>
                <p className="in-note">Exit 0 is a pass, any other a fail. Left empty, it runs the <code>check_command</code> in the folder&rsquo;s <code>.lamproom.yaml</code>. It runs in the run&rsquo;s folder{sandboxed(draft) ? ', in the flow’s sandbox' : ', at the project’s isolation: in a box, or on this machine only for a Trusted project'}.</p>
              </>,
            )
          ) : (
            <>
              {group(
                'agent',
                'Agent',
                (v) => [or(v.adapter, defaults.adapter) || 'no adapter', modelText(draft, fromValues(v, step)), effortText(draft, fromValues(v, step))].filter(Boolean).join(' · '),
                <>
                  <div className="in-f">
                    {select('adapter', 'Adapter', ADAPTERS, inherited(defaults.adapter))}
                    {select('class', 'Class', CLASSES, inherited(defaults.model === undefined ? defaults.class : `${defaults.model} model`, 'standard'))}
                    {adapter === 'opencode' ? (
                      <form.Field name="model">
                        {(f) => (
                          <Row id="f-model" label="Model">
                            <OpencodeModel id="f-model" value={f.state.value} unset={modelUnset} onChange={f.handleChange} />
                          </Row>
                        )}
                      </form.Field>
                    ) : (
                      input('model', 'Model', { placeholder: modelUnset, list: 'claude-models' })
                    )}
                    {select('effort', 'Effort', EFFORTS, inherited(effortText(draft, { ...step, effort: undefined }), "the model's own"))}
                  </div>
                  <datalist id="claude-models">
                    {CLAUDE_MODELS.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </>,
              )}
              {group(
                'limits',
                'Limits',
                (v) => {
                  const budget = or(v.budget, defaults.limits?.budget_usd);
                  const turns = or(v.max_turns, defaults.limits?.max_turns);
                  return [budget ? `$${budget}${or(v.adapter, defaults.adapter) === 'claude-code' ? ' list price, not billed' : ''}` : 'no budget', turns ? `${turns} turns` : 'no turn cap', v.timeout ? `${v.timeout} min` : 'no timeout'].join(' · ');
                },
                <div className="in-f">
                  {input('budget', adapter === 'claude-code' ? 'Budget (list price, not billed)' : 'Budget', { type: 'number', min: 0.01, step: 0.1, placeholder: inherited(defaults.limits?.budget_usd) }, positive)}
                  {input('max_turns', 'Max turns', { type: 'number', min: 1, step: 1, placeholder: inherited(defaults.limits?.max_turns) }, whole)}
                  {input('timeout', 'Timeout', { type: 'number', min: 1, step: 1, placeholder: 'none (minutes)' }, positive)}
                </div>,
              )}
              {group(
                'prompt',
                'Prompt',
                (v) => [or(v.prompt, defaults.prompt) || 'no prompt', v.system_prompt && 'system'].filter(Boolean).join(' · '),
                <>
                  <div className="in-f">
                    <form.Subscribe selector={(s) => or(s.values.prompt, defaults.prompt)}>
                      {(path) => input('prompt', 'Prompt', { placeholder: inherited(defaults.prompt, 'prompts/step.md') }, undefined, pencil('prompt', path ? `Edit ${path}` : 'Name a prompt file first', !path))}
                    </form.Subscribe>
                    <form.Field name="system_prompt">
                      {(f) => (
                        <Row id="f-system_prompt" label="System">
                          <textarea
                            id="f-system_prompt"
                            rows={3}
                            value={f.state.value}
                            placeholder="who the agent is, inline"
                            onChange={(e) => f.handleChange(e.target.value)}
                            onBlur={f.handleBlur}
                          />
                          {pencil('system', 'Edit the system prompt')}
                        </Row>
                      )}
                    </form.Field>
                  </div>
                  <form.Subscribe selector={(s) => or(s.values.prompt, defaults.prompt)}>
                    {(path) => editing === 'prompt' && path && <PromptFileEditor path={path} onClose={() => setEditing(null)} />}
                  </form.Subscribe>
                  {editing === 'system' && (
                    <form.Field name="system_prompt">
                      {(f) => <SystemPromptEditor text={f.state.value} onSave={(t) => f.handleChange(t)} onClose={() => setEditing(null)} />}
                    </form.Field>
                  )}
                  <p className="in-note">The prompt is a file beside the flow file. The run&rsquo;s task comes first, then the prompt.</p>
                </>,
              )}
              {group(
                'permissions',
                'Permissions',
                (v) => `${v.mode || modeOf(v.allow.length > 0 || v.deny.length > 0 || v.unrestricted)} · allows ${v.allow.length} · denies ${v.deny.length}`,
                <>
                  <div className="in-f">{select('mode', 'Mode', MODES, modeUnset)}</div>
                  <div className="in-h gap">
                    <span className="lbl">Allowed tools</span>
                  </div>
                  {chips('allow', { none: 'only what the mode allows', add: TOOL_HINT, check: () => undefined })}
                  <div className="in-h gap">
                    <span className="lbl">Denied tools</span>
                  </div>
                  {chips('deny', { none: 'none denied', add: TOOL_HINT, check: () => undefined, tone: 'out' })}
                  <div className="in-f">
                    <form.Field name="unrestricted">
                      {(f) => (
                        <Row id="f-unrestricted" label="Unrestricted shell">
                          <label className="check">
                            <input id="f-unrestricted" type="checkbox" checked={f.state.value} onChange={(e) => f.handleChange(e.target.checked)} /> allow it
                          </label>
                        </Row>
                      )}
                    </form.Field>
                  </div>
                  <p className="in-note">Needed for bypassPermissions, auto, or an allowed tool that runs any shell command. Commands can then write outside the folder.</p>
                </>,
              )}
              {group(
                'skills',
                'Skills',
                (v) => `${v.skill || 'no skill'} · ${plural(v.skills.length + v.plugins.length, 'folder')}`,
                <>
                  <div className="in-f">
                    {input(
                      'skill',
                      'Skill',
                      { placeholder: '/plugin:name', list: 'skill-names' },
                      undefined,
                      <Link href="/library" className="in-lib">
                        Library
                      </Link>,
                    )}
                    <form.Subscribe selector={(s) => s.values.skills}>
                      {(folders) => (
                        <datalist id="skill-names">
                          {folders.map((f) => (
                            <option key={f} value={`/${f.split(/[\\/]/).filter(Boolean).pop()}`} />
                          ))}
                          {skillOptions.map((o) => (
                            <option key={o} value={o} />
                          ))}
                        </datalist>
                      )}
                    </form.Subscribe>
                  </div>
                  <div className="in-h gap">
                    <span className="lbl">Skill folders</span>
                  </div>
                  {chips('skills', { none: 'none', add: 'add a folder, like skills/grill', check: () => undefined })}
                  <div className="in-h gap">
                    <span className="lbl">Plugin folders</span>
                  </div>
                  {chips('plugins', { none: 'none', add: 'add a folder, like plugins/review', check: () => undefined })}
                  <p className="in-note">Folders are relative to the flow file. The check below says when a skill is in neither them nor the library.</p>
                </>,
              )}
            </>
          )
        }
      </form.Subscribe>

      {group(
        'files',
        'Files',
        (v) =>
          [`needs ${list(v.requires, 'nothing')}`, `makes ${list(v.produces, 'nothing')}`, v.kind === 'agent' && v.write_roots.length > 0 && `writes ${v.write_roots.join(', ')}`]
            .filter(Boolean)
            .join(' · '),
        <>
          <div className="in-h">
            <span className="lbl">needs</span>
            <span className="sp" />
            <span className="lbl hint">files an earlier step must write</span>
          </div>
          {chips('requires', { none: 'nothing — it can start cold', add: 'add a type an earlier step makes', check: typeName, bad: (t) => !supplied.has(t), options: [...supplied] })}
          <div className="in-h gap">
            <span className="lbl">produces</span>
          </div>
          {chips('produces', { none: 'nothing', add: 'add a type it writes', check: typeName, tone: 'out' })}
          <form.Subscribe selector={(s) => s.values.kind}>
            {(kind) =>
              kind === 'agent' && (
                <>
                  <div className="in-h gap">
                    <span className="lbl">may write</span>
                    <span className="sp" />
                    <span className="lbl hint">paths in the run&rsquo;s folder</span>
                  </div>
                  {chips('write_roots', { none: 'anywhere in the folder', add: 'add a path, like src', check: inFolder })}
                </>
              )
            }
          </form.Subscribe>
        </>,
      )}

      {group(
        'control',
        'Control',
        (v) => [v.kind === 'manual' ? 'waits for a person' : v.gate ? 'waits for you' : 'runs on its own', attempts && `${v.attempts || 3} attempts`].filter(Boolean).join(' · '),
        <>
          <div className="in-f">
            <form.Subscribe selector={(s) => s.values.kind}>
              {(kind) =>
                kind !== 'manual' && (
                  <form.Field name="gate">
                    {(f) => (
                      <Row id="f-gate" label="Approval">
                        <label className="check">
                          <input id="f-gate" type="checkbox" checked={f.state.value} onChange={(e) => f.handleChange(e.target.checked)} /> waits for you
                        </label>
                      </Row>
                    )}
                  </form.Field>
                )
              }
            </form.Subscribe>
            {attempts && input('attempts', 'Attempts', { type: 'number', min: 1, step: 1, placeholder: '3' }, whole)}
          </div>
          {attempts && <p className="in-note">A rework route leads back here; this is how many times the step may run in all.</p>}
        </>,
      )}

      <div className="in-b">
        <button
          type="button"
          className="act danger"
          onClick={() => {
            editor.actions.edit((d) => remove(d, [id]));
            editor.actions.select(null);
          }}
        >
          Delete this step
        </button>
      </div>
    </form>
  );
}

function RoutePanel({ index, draft }: { index: number; draft: Draft }) {
  const e = edgesOf(draft)[index];
  const condition = conditionOf(e);
  const rework = isRework(flowDef(draft), { ...e, condition });
  return (
    <div>
      <Head kind="route" name={`${e.from} → ${e.to}`} />
      <div className="in-b">
        <div className="in-f">
          <label htmlFor="f-when">When</label>
          <select id="f-when" value={condition} onChange={(ev) => editor.actions.edit((d) => setCondition(d, index, ev.target.value as Condition))}>
            <option value="always">always</option>
            <option value="on_pass">on_pass — it passed</option>
            <option value="on_fail">on_fail — it failed</option>
          </select>
        </div>
        <p className="in-note">{WHEN[condition]}</p>
        {rework && (
          <p className="in-note">
            This one points back, so it is a rework: when {e.from} fails, {e.to} runs again with what {e.from} wrote among its inputs, until {e.to} has used its attempts.
          </p>
        )}
      </div>
      <div className="in-b">
        <button
          type="button"
          className="act danger"
          onClick={() => {
            editor.actions.edit((d) => remove(d, [], [index]));
            editor.actions.select(null);
          }}
        >
          Delete this route
        </button>
      </div>
    </div>
  );
}

function FlowPanel({ draft, problems }: { draft: Draft; problems: string[] }) {
  const [opened] = useState(draft.defaults);
  const emptied = useRef('');
  const form = useForm({
    defaultValues: toFlowValues(draft),
    listeners: {
      onChange: ({ formApi, fieldApi }) => {
        exclusive(fieldApi.name, formApi, emptied);
        editor.actions.edit((d) => fromFlowValues(formApi.state.values, d, opened));
      },
    },
  });
  const steps = Object.keys(stepsOf(draft));
  const starts = entries({ ...flowDef(draft), entry: undefined });
  const classUnset = `${draft.defaults?.class ?? 'standard'} class`; // what a step with no model of its own gets
  // `now`: the check speaks as the field shows, not only after a change (the image, which a sandbox can't run without).
  const field = (name: 'model' | 'run_budget' | 'max_turns' | 'image', label: string, props: InputHTMLAttributes<HTMLInputElement>, check?: (v: string) => string | undefined, now = false) => (
    <form.Field name={name} validators={check && { onChange: ({ value }) => check(value), onMount: now ? ({ value }) => check(value) : undefined }}>
      {(f) => (
        <Row id={`g-${name}`} label={label} errors={f.state.meta.errors}>
          <input id={`g-${name}`} value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} onBlur={f.handleBlur} spellCheck={false} autoComplete="off" {...props} />
        </Row>
      )}
    </form.Field>
  );
  const choose = (name: 'adapter' | 'class' | 'effort' | 'entry', label: string, options: string[], unset: string) => (
    <form.Field name={name}>
      {(f) => (
        <Row id={`g-${name}`} label={label}>
          <select id={`g-${name}`} value={f.state.value} onChange={(e) => f.handleChange(e.target.value)}>
            <option value="">{unset}</option>
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </Row>
      )}
    </form.Field>
  );
  const chips = (name: 'env' | 'egress' | 'credentials', o: ChipsOptions) => (
    <form.Field name={name} mode="array">
      {(f) => <Chips field={f} id={`g-${name}`} o={o} />}
    </form.Field>
  );
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <Head kind="flow" />
      <div className="in-empty">Select a step on the canvas to edit it.</div>
      <div className="in-b">
        <div className="in-f">
          <form.Field
            name="budget"
            validators={{ onChange: ({ value }) => (value === '' ? 'required; 0 for no ceiling' : Number(value) >= 0 ? undefined : '0 or more') }}
          >
            {(f) => (
              <Row id="g-budget" label="Budget" errors={f.state.meta.errors}>
                <input id="g-budget" type="number" min={0} step={0.5} value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} onBlur={f.handleBlur} />
              </Row>
            )}
          </form.Field>
          {choose('entry', 'Starts at', steps, starts.length === 1 ? `${starts[0]}, by its routes` : 'the step no route leads into')}
        </div>
        <p className="in-note">The most the whole flow may spend, in dollars, every retry and rework included; 0 means no ceiling.</p>
      </div>
      <div className="in-b">
        <div className="in-h">
          <span className="lbl">defaults</span>
          <span className="sp" />
          <span className="lbl hint">every agent step starts from these</span>
        </div>
        <div className="in-f">
          {choose('adapter', 'Adapter', ADAPTERS, 'not set')}
          {choose('class', 'Class', CLASSES, 'standard')}
          <form.Subscribe selector={(s) => s.values.adapter}>
            {(adapter) =>
              adapter === 'opencode' ? (
                <form.Field name="model">
                  {(f) => (
                    <Row id="g-model" label="Model">
                      <OpencodeModel id="g-model" value={f.state.value} unset={classUnset} onChange={f.handleChange} />
                    </Row>
                  )}
                </form.Field>
              ) : (
                field('model', 'Model', { placeholder: classUnset, list: 'claude-models-flow' })
              )
            }
          </form.Subscribe>
          {choose('effort', 'Effort', EFFORTS, "the model's own")}
          {field('run_budget', 'Budget', { type: 'number', min: 0.01, step: 0.1, placeholder: 'per run, not set' }, positive)}
          {field('max_turns', 'Max turns', { type: 'number', min: 1, step: 1, placeholder: 'not set' }, whole)}
        </div>
        <datalist id="claude-models-flow">
          {CLAUDE_MODELS.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </div>
      <div className="in-b">
        <div className="in-h">
          <span className="lbl">sandbox</span>
          <span className="sp" />
          <span className="lbl hint">where the run&rsquo;s steps work</span>
        </div>
        <div className="in-f">
          <form.Field name="sandbox">
            {(f) => (
              <Row id="g-sandbox" label="Runs in">
                <select id="g-sandbox" value={f.state.value} onChange={(e) => f.handleChange(e.target.value as FlowValues['sandbox'])}>
                  <option value="">the project&rsquo;s isolation</option>
                  <option value="docker">docker</option>
                  <option value="opensandbox">opensandbox</option>
                </select>
              </Row>
            )}
          </form.Field>
          <form.Subscribe selector={(s) => s.values.sandbox}>
            {(runtime) =>
              runtime === '' ? null : (
                <>
                  {field('image', 'Image', { placeholder: 'lamproom:cli', required: true }, (v) => (v.trim() ? undefined : 'required: the image every step runs in'), true)}
                  {runtime === 'docker' && (
                    <Row id="g-env" label="Env">
                      {chips('env', { none: 'none passed in', add: 'add a variable name, like CLAUDE_CODE_OAUTH_TOKEN', check: (v) => (VAR_NAME.test(v) ? undefined : 'a variable name: letters, digits and _') })}
                    </Row>
                  )}
                  <Row id="g-egress" label="Egress">
                    {chips('egress', { none: "only what the steps' agents need", add: 'add a host, like registry.npmjs.org or *.github.com', check: egressError })}
                  </Row>
                  {runtime === 'opensandbox' && (
                    <Row id="g-credentials" label="Credentials">
                      {chips('credentials', { none: "only what the steps' agents need", add: 'add a credential', options: CREDENTIALS, check: (v) => (CREDENTIALS.includes(v) ? undefined : `OpenSandbox injects only ${CREDENTIALS.join(' and ')}`) })}
                    </Row>
                  )}
                </>
              )
            }
          </form.Subscribe>
        </div>
        {draft.sandbox !== undefined && !sandboxed(draft) && (
          <p className="in-note">
            The file&rsquo;s <code>sandbox:</code> isn&rsquo;t a mapping, so it is kept as written and the check refuses it. Pick a runtime to replace it.
          </p>
        )}
        <p className="in-note">The project&rsquo;s trust sets the floor: this can keep its isolation or make it stricter, never weaker.</p>
        {problems.length > 0 && (
          <div className="chip bad problems">
            <WarnIcon /> {plural(problems.length, 'problem')} with the flow — see the strip below
          </div>
        )}
      </div>
    </form>
  );
}

export function Inspector({ errors }: { errors: string[] }) {
  const draft = useSelector(editor, (s) => s.draft);
  const selection = useSelector(editor, (s) => s.selection);
  const generation = useSelector(editor, (s) => s.generation);
  if (!draft) {
    return (
      <>
        <Head kind="step" />
        <div className="in-empty">This file cannot be drawn. Fix it by hand; the strip below says what is wrong.</div>
      </>
    );
  }
  if (selection && 'step' in selection && selection.step in stepsOf(draft)) {
    const about = errors.filter((l) => {
      const t = target(l);
      return 'step' in t && t.step === selection.step;
    });
    return <StepPanel key={generation} id={selection.step} draft={draft} problems={about} />;
  }
  if (selection && 'edge' in selection && edgesOf(draft)[selection.edge]) return <RoutePanel index={selection.edge} draft={draft} />;
  return <FlowPanel key={generation} draft={draft} problems={errors.filter((l) => 'flow' in target(l))} />;
}
