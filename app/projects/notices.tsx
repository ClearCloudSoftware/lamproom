'use client';
/** A project's notices (`ProjectView.notices`), each until the user says it is done with it. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { dismissNotice, type ProjectView } from './api.ts';

type Notice = ProjectView['notices'][number];

/** The project page and the board say it plainly; the Inbox names the project; the wizard adds that it can be closed. */
export function ProjectNotices({ project, where }: { project: ProjectView; where: 'project' | 'inbox' | 'wizard' }) {
  if (!project.notices.length) return null;
  return (
    <div className="grid gap-2">
      {project.notices.map((n) => (
        <DeleteBacklog key={n.id} project={project} n={n} where={where} />
      ))}
    </div>
  );
}

function DeleteBacklog({ project, n, where }: { project: ProjectView; n: Notice; where: 'project' | 'inbox' | 'wizard' }) {
  const queryClient = useQueryClient();
  const dismiss = useMutation({
    mutationFn: () => dismissNotice(project.id, n.id),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['rail', 'projects'] });
    },
  });
  const folder = project.repoPath.split(/[\\/]/).filter(Boolean).at(-1); // a Windows path has \
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5 border-l-[3px] border-wait bg-[var(--wait-soft)] px-2.5 py-1.5 text-xs text-wait">
      <p className="m-0 min-w-0 flex-1">
        {where === 'inbox' && <b>{project.name}: </b>}
        {n.tasks} tasks were imported from it to the board, and the file won’t follow them.{' '}
        {n.location === 'repo' ? (
          <>
            Delete <b>{n.file}</b> from {folder} and commit that; Lamproom doesn’t change your files.
          </>
        ) : (
          <>Delete {n.file} from this machine; Lamproom only read it.</>
        )}{' '}
        Otherwise someone edits the old list and nothing happens.
        {where === 'wizard' && ' This note stays on the project and in your Inbox until you dismiss it, so you can close this dialog.'}
        {dismiss.error && <span className="block text-fail">{dismiss.error.message}</span>}
      </p>
      <Button size="sm" variant="outline" disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>
        I’ve deleted it
      </Button>
    </div>
  );
}
