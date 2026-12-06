/** The library API, as TanStack Query options and calls. Types are the server's own (`packages/cli/src/library.ts`). */
import { queryOptions } from '@tanstack/react-query';
import type { PluginView, Preview, SkillView, Use } from '../../packages/cli/src/library.ts';
import { call } from '../flows/api.ts';

export type { PluginView, Preview, SkillView, Use };
/** `dir`: the store's folder, under the data folder. */
export interface LibraryView { dir: string; plugins: PluginView[] }
/** A check for updates: `errors` holds, per plugin, why its remote couldn't be read. */
export interface Checked extends LibraryView { errors: Record<string, string> }

export const pluginsQuery = queryOptions({ queryKey: ['library'], queryFn: () => call<LibraryView>('/api/library') });

export const previewPlugin = (url: string) => call<Preview>('/api/library/preview', { method: 'POST', body: JSON.stringify({ url }) });

export const installPreview = (previewId: string) => call<PluginView>('/api/library', { method: 'POST', body: JSON.stringify({ previewId }) });

export const checkUpdates = () => call<Checked>('/api/library/check', { method: 'POST', body: '{}' });

// `call()` always sends JSON, so a DELETE carries an empty object.
export const removePlugin = (name: string) =>
  call<{ removed: string }>(`/api/library/plugins/${encodeURIComponent(name)}`, { method: 'DELETE', body: '{}' });
