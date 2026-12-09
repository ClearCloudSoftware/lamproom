/**
 * OpenCode's two model sources, OpenRouter (`openrouter.ts`) and Ollama on this machine (`ollama.ts`), as one set of
 * rules against the approved list (`AppSettings.opencodeModels`). Sources are told apart by their id's prefix.
 */
import { offeredModels } from './agent-models.ts';
import { readAppSettings } from './app-settings.ts';
import type { ModelRules } from './config.ts';
import { installedDir } from './library.ts';
import { localModels, ollamaConfig, readOllamaList, refreshOllama, type OllamaState } from './ollama.ts';
import { applySavedKey, CATALOGUE_MAX_AGE_MS, readCatalogue, refreshCatalogue } from './openrouter.ts';
import { isLocal, type LocalModels, modelProblem, modelWarning, resolveCell } from './settings.ts';

/**
 * The approved list's rules as the checks take them, against the saved lists (never fetched here: checks are sync).
 * `ollama`: what Ollama said at run start; absent, the list saved last, and Ollama counts as answering.
 */
export function modelRules(dataDir: string, ollama?: OllamaState): ModelRules {
  const { opencodeModels: approved, modelClasses } = readAppSettings(dataDir);
  const catalogue = readCatalogue(dataDir);
  const local: LocalModels = ollama ? localModels(ollama) : { models: readOllamaList(dataDir) };
  return {
    problem: (id) => modelProblem(id, approved, catalogue, local),
    warning: (id) => modelWarning(id, approved, catalogue, local),
    // A saved cell is checked again: the CLI's list may have changed since it was saved.
    resolveClass: (cls, cli) => resolveCell(modelClasses, cls, cli, offeredModels(dataDir, cli), approved.map((a) => a.id)),
    efforts: (cli, model) => offeredModels(dataDir, cli)?.find((m) => m.id === model)?.efforts,
    // ponytail: the library rides on ModelRules, the one object every check already gets from the data folder; rename it when a third kind of rule joins
    libraryPlugin: (name) => installedDir(dataDir, name),
  };
}

/**
 * What lr-run-agent and lr-run-flow do first: put the saved key where OpenCode finds it, ask each source the approved
 * models come from for its list (OpenRouter when stale, so a price rise is seen; Ollama every time, as it is local),
 * and hand back the rules to check the steps' models against. `fetching` is called just before OpenRouter's list is
 * fetched, which can take 15 s, and never when the saved list is used.
 */
export async function prepareRun(dataDir: string, warn: (line: string) => void, fetching?: () => void): Promise<ModelRules> {
  applySavedKey(dataDir);
  // A source nothing is approved from is not asked: no fetch, and no warning on an offline Claude run.
  const approved = readAppSettings(dataDir).opencodeModels;
  if (approved.some((m) => !isLocal(m.id))) {
    const { error } = await refreshCatalogue(dataDir, CATALOGUE_MAX_AGE_MS, (...a) => (fetching?.(), fetch(...a)));
    if (error) warn(`-- warning: ${error}; checking models against the list saved earlier`);
  }
  return modelRules(dataDir, approved.some((m) => isLocal(m.id)) ? await refreshOllama(dataDir) : undefined);
}

/**
 * The OpenCode config a step on `model` needs on top of its own, for a native capability pack: the `ollama` provider
 * for a local model; for OpenRouter's, its route through the egress proxy (`routes`, by API host) where the step has
 * one, else nothing (OpenCode knows OpenRouter). Read from the saved list, so a resumed run has it.
 */
export const opencodeConfigFor =
  (dataDir: string) =>
  (model: string, hostName?: string, routes?: Readonly<Record<string, string>>): Record<string, unknown> | undefined => {
    if (isLocal(model)) return ollamaConfig(model, readOllamaList(dataDir), process.env, hostName);
    const route = model.startsWith('openrouter/') ? routes?.['openrouter.ai'] : undefined;
    return route ? { provider: { openrouter: { options: { baseURL: `${route}/api/v1` } } } } : undefined;
  };
