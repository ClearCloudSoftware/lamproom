'use client';
/**
 * The install dialog: paste a git URL, fetch it, read what it would add, then confirm. Fetching only clones into a
 * preview the server keeps for a while; nothing lands in the library until the confirm. Also the update dialog: a
 * preview of an installed plugin from its own URL says so (`installed`), and confirming it updates in place.
 */
import { useState } from 'react';
import { useForm, useStore } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { Loader } from '@/components/loader';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { installPreview, previewPlugin } from './api.ts';
import type { SkillView } from './api.ts';
import { netTools, short, skillChanges } from './model.ts';

/** The amber notes for what a plugin ships besides skills: the detail pane and this dialog show the same ones. */
export function Marks({ hooks, mcp }: { hooks: boolean; mcp: boolean }) {
  const notes = [
    hooks && 'Ships hooks or LSP servers: commands Claude Code runs by itself in every step that mounts this plugin.',
    mcp && "Ships .mcp.json: MCP servers. As built they don't start, because runs use a strict MCP config.",
  ].filter((x) => typeof x === 'string');
  return notes.map((n) => (
    <p key={n} className="flex items-start gap-2 border-l-[3px] border-wait bg-[var(--wait-wash)] px-3 py-2 font-sans text-[13px] text-ink">
      <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-wait" />
      {n}
    </p>
  ));
}

/** A skill's tools, the network ones amber. */
export function Tools({ tools }: { tools: string[] }) {
  const net = netTools(tools);
  if (!tools.length) return <span className="text-[11.5px] text-[var(--ink-3)]">no tools listed</span>;
  return (
    <span className="flex flex-wrap gap-1.5">
      {tools.map((t) => (
        <span
          key={t}
          title={net.includes(t) ? 'reaches outside the workspace' : undefined}
          className={`border px-2 py-px text-[11.5px] ${net.includes(t) ? 'border-wait bg-[var(--wait-soft)] text-wait' : 'border-[var(--line-2)] bg-[var(--surface-2)]'}`}
        >
          {t}
        </span>
      ))}
    </span>
  );
}

/** A skill's head: `/<plugin>:<slug>`, its description and tools. */
export function SkillHead({ plugin, skill }: { plugin: string; skill: SkillView }) {
  return (
    <div className="grid gap-1">
      <code className="font-mono text-[13px] font-medium">
        /{plugin}:{skill.slug}
      </code>
      {skill.description && <p className="font-sans text-[13px] text-[var(--ink-2)]">{skill.description}</p>}
      <Tools tools={skill.tools} />
    </div>
  );
}

export function InstallDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; url?: string; onInstalled: (name: string) => void }) {
  // Each opening gets a fresh Install: one reopened during the close animation would otherwise keep the last one's state.
  const [opens, setOpens] = useState(0);
  const [wasOpen, setWasOpen] = useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setOpens(opens + 1);
  }
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-120px)] overflow-y-auto font-mono text-[13px] sm:max-w-2xl">
        <Install key={opens} {...props} />
      </DialogContent>
    </Dialog>
  );
}

function Install({ onOpenChange, url, onInstalled }: { onOpenChange: (open: boolean) => void; url?: string; onInstalled: (name: string) => void }) {
  const queryClient = useQueryClient();
  // The URL last fetched. A query, not a mutation, so a given `url` fetches as the dialog opens, once.
  const [asked, setAsked] = useState(url);
  const preview = useQuery({
    queryKey: ['library-preview', asked],
    queryFn: () => previewPlugin(asked ?? ''),
    enabled: !!asked,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  // The list is read again before the dialog closes, so the page can show the new plugin at once.
  const confirm = useMutation({
    mutationFn: async (id: string) => {
      const p = await installPreview(id);
      await queryClient.invalidateQueries({ queryKey: ['library'] });
      return p;
    },
  });
  // Closing goes with this `mutate`, not the mutation: TanStack drops a `mutate` callback once the dialog closed, so a
  // confirm still going when Cancel or Esc closed it can't close a dialog opened since.
  const install = (id: string) =>
    confirm.mutate(id, {
      onSuccess: (p) => {
        onInstalled(p.name);
        onOpenChange(false);
      },
    });
  const form = useForm({
    defaultValues: { url: url ?? '' },
    onSubmit: ({ value }) => {
      const v = value.url.trim();
      confirm.reset();
      if (v === asked) void preview.refetch();
      else setAsked(v);
    },
  });

  const typed = useStore(form.store, (s) => s.values.url);
  const pv = preview.isFetching ? undefined : preview.data;
  // The preview belongs to the URL that was fetched; once the field says something else, confirming would install a repo the field no longer names.
  const stale = typed.trim() !== asked;
  const changes = pv?.installed && skillChanges(pv.installed.skills, pv.skills.map((s) => s.slug));
  const refusal = preview.isFetching ? undefined : (confirm.error ?? preview.error)?.message;

  return (
    <>
      <DialogHeader>
        <DialogTitle className="font-sans">{pv?.installed ? `Update ${pv.name}` : 'Install from git'}</DialogTitle>
        <DialogDescription>Nothing is written until you confirm.</DialogDescription>
      </DialogHeader>
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="url" validators={{ onSubmit: ({ value }) => (value.trim() ? undefined : 'paste a git URL') }}>
          {(f) => (
            <>
              <div className="flex gap-2">
                <Input
                  value={f.state.value}
                  onChange={(e) => f.handleChange(e.target.value)}
                  readOnly={preview.isFetching}
                  placeholder="https://github.com/owner/repo.git"
                  aria-label="Git URL"
                  spellCheck={false}
                  autoComplete="off"
                  className="font-mono"
                />
                <Button type="submit" variant="outline" disabled={preview.isFetching}>
                  Fetch
                </Button>
              </div>
              {f.state.meta.errors.length > 0 && <p className="text-[12px] text-fail">{String(f.state.meta.errors[0])}</p>}
            </>
          )}
        </form.Field>
      </form>

      {preview.isFetching && <Loader label="Reading the repository…" inline />}
      {refusal && <p className="font-sans text-[13px] text-fail">{refusal}</p>}

      {pv && (
        <div className="grid gap-3 border-t border-line pt-3">
          <div className="grid gap-0.5">
            <span>
              <b className="font-semibold">{pv.name}</b>
              <span className="text-[var(--ink-3)]"> · commit {short(pv.commit)}</span>
            </span>
            <span className="text-[12px] break-all text-[var(--ink-3)]">{pv.url}</span>
          </div>
          <Marks hooks={pv.hooks} mcp={pv.mcp} />
          {changes && (
            <div className="grid gap-0.5 text-[12.5px]">
              <span>Adds: {changes.added.join(', ') || 'none'}</span>
              <span>Drops: {changes.removed.join(', ') || 'none'}</span>
            </div>
          )}
          {pv.skills.map((s) => (
            <SkillHead key={s.slug} plugin={pv.name} skill={s} />
          ))}
        </div>
      )}

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        {/* A refused confirm used its preview up, so only a new Fetch (which resets `confirm`) can be confirmed. */}
        <Button disabled={!pv || stale || confirm.isPending || confirm.isError} onClick={() => pv && install(pv.id)}>
          {pv?.installed ? `Update to ${short(pv.commit)}` : `Install ${pv?.name ?? ''}`.trim()}
        </Button>
      </DialogFooter>
    </>
  );
}
