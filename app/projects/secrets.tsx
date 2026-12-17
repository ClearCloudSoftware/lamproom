'use client';
/**
 * A project's secrets: names Lamproom keeps (`<data>/secrets.json`) and hands to the app of a workspace preview as
 * environment variables. The page never holds a value beyond what is typed: the server sends names only, the inputs
 * are password fields, and a saved value is cleared from them.
 */
import { useForm } from '@tanstack/react-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorLine, Head, ul } from '../settings/settings.tsx';
import { deleteSecret, type ProjectView, secretsQuery, setSecret } from './api.ts';

export const SECRETS_INTRO = 'The app in a preview gets these as environment variables, and can reach every host on the Network list. Lamproom never gives them to agents.';

/** Keeps the cached names the server answered with, and nothing else. */
const useSecretNames = (id: string) => {
  const queryClient = useQueryClient();
  return { names: useQuery(secretsQuery(id)), keep: ({ names }: { names: string[] }) => queryClient.setQueryData(secretsQuery(id).queryKey, { names }) };
};

function SecretRow({ id, name, keep }: { id: string; name: string; keep: (r: { names: string[] }) => void }) {
  const [value, setValue] = useState('');
  const replace = useMutation({
    mutationFn: () => setSecret(id, name, value),
    onSuccess: (r) => {
      setValue('');
      keep(r);
    },
  });
  const remove = useMutation({ mutationFn: () => deleteSecret(id, name), onSuccess: keep });
  return (
    <li className="grid gap-1.5 border-b border-border px-3 py-2 last:border-b-0">
      <form
        className="flex flex-wrap items-center gap-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          replace.mutate();
        }}
      >
        <span className="font-mono">{name}</span>
        <span className="border border-border px-1.5 text-[11px] text-muted-foreground">set</span>
        <span className="flex-1" />
        <Input type="password" autoComplete="off" aria-label={`New value of ${name}`} placeholder="new value" value={value} onChange={(e) => setValue(e.target.value)} className="h-8 w-[220px] font-mono text-[13px]" />
        <Button type="submit" size="sm" variant="outline" disabled={!value || replace.isPending}>
          Replace
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete ${name}`} disabled={remove.isPending} onClick={() => remove.mutate()}>
          <Trash2 aria-hidden />
        </Button>
      </form>
      <ErrorLine error={replace.error ?? remove.error} />
    </li>
  );
}

function AddSecret({ id, keep }: { id: string; keep: (r: { names: string[] }) => void }) {
  const add = useMutation({ mutationFn: (v: { name: string; value: string }) => setSecret(id, v.name.trim(), v.value), onSuccess: keep });
  const form = useForm({
    defaultValues: { name: '', value: '' },
    onSubmit: async ({ value, formApi }) => {
      await add.mutateAsync(value).then(() => formApi.reset(), () => undefined); // a refusal shows below and keeps what was typed
    },
  });
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="flex flex-wrap items-end gap-2.5">
        <form.Field name="name">
          {(f) => (
            <label className="grid gap-1 text-[11px] text-muted-foreground">
              name
              <Input value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} autoComplete="off" spellCheck={false} placeholder="STRIPE_KEY" className="h-8 w-[200px] font-mono text-[13px] text-foreground" />
            </label>
          )}
        </form.Field>
        <form.Field name="value">
          {(f) => (
            <label className="grid gap-1 text-[11px] text-muted-foreground">
              value
              <Input type="password" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} autoComplete="off" className="h-8 w-[260px] font-mono text-[13px] text-foreground" />
            </label>
          )}
        </form.Field>
        <form.Subscribe selector={(s) => [s.values.name.trim() !== '' && s.values.value !== '', s.isSubmitting] as const}>
          {([ready, busy]) => (
            <Button type="submit" size="sm" disabled={!ready || busy}>
              <Plus aria-hidden /> Add
            </Button>
          )}
        </form.Subscribe>
      </div>
      <ErrorLine error={add.error} />
    </form>
  );
}

/** `/p/<slug>/settings/secrets`. */
export function Secrets({ p }: { p: ProjectView }) {
  const { names, keep } = useSecretNames(p.id);
  return (
    <>
      <Head title="Secrets">{SECRETS_INTRO}</Head>
      <ErrorLine error={names.error} />
      {names.data && (names.data.names.length ? (
        <ul className={ul}>
          {names.data.names.map((n) => <SecretRow key={n} id={p.id} name={n} keep={keep} />)}
        </ul>
      ) : (
        <p className="m-0 text-xs text-muted-foreground">No secrets yet.</p>
      ))}
      <AddSecret id={p.id} keep={keep} />
    </>
  );
}
