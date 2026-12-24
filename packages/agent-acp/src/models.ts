/**
 * The models an agent's program lists, as its shipped row reads them, with no
 * session.
 *
 * ACP names models only on `session/new`, so a row whose program has a command
 * that lists them names it, and the agent's probe runs it at a start, after a
 * sign-in or an install, and at an edit. A row that names none keeps its
 * models from a session, as before.
 *
 * `agy models` exits 0, writes "Fetching available models..." on stderr, and
 * one line per model on stdout, an id and a name split by a tab. Read from a
 * run on 2026-12-08:
 *
 *     gemini-4-neon-high\tGemini 4 Neon (High)
 *     gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)
 *     gemini-pro-orchestrator\tOrchestrator (Carbon)
 *
 * Those are a session's `availableModels`, with the thinking level in each id.
 * A session lists the values of the server's `model` option instead, the same
 * ids with the level taken off, and the level is an option of its own. So the
 * row names its levels, and each is folded off the id and the name, which
 * gives the ids a session lists: a model chosen before a session opens is one
 * the session offers.
 *
 * A program may also list one id per line, with no name. `opencode models` and
 * `kilo models` write `<provider>/<model>` alone, such as
 * `opencode/big-pickle` or `kilo/~anthropic/claude-opus-latest`, and those are
 * the values a session's `model` option lists unchanged. Read from a run on
 * 2026-12-08. A line with no tab is its own name.
 */

import { execFile } from 'node:child_process';
import { getReasoningEffortDescription, getReasoningEffortLabel, ReasoningEffortConfigKey, resolveDefaultReasoningEffort } from '@ahpd/sdk';
import type { Bag } from '@ahpd/sdk';
import type { AcpModelsShape, AcpOptions } from './types.js';
import { rowProgramOf, VERIFY_READ_MS, verifyEnvOf } from './verification.js';

/** One value a picker draws: the id the server takes, its name, and what the server says of it. */
export type Choice = { value: string; name: string; description: string | null | undefined };

/** One model as a probe answers it. */
export interface ListedModel {
  id: string;
  name: string;
  configSchema?: Bag;
}

/**
 * The `configSchema` a model carries for its thinking levels: VS Code's
 * `thinkingLevel` property ("Effort Level"), with the server's descriptions
 * where it gave any and VS Code's shared labels and descriptions for the rest.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L1924-L1951
 */
export const effortSchemaOf = (modelId: string, choices: readonly Choice[], displayName: string): Bag => {
  const efforts = choices.map((level) => level.value);
  return {
    type: 'object',
    properties: {
      [ReasoningEffortConfigKey]: {
        type: 'string',
        title: 'Effort Level',
        description: `Controls how much reasoning effort ${displayName} uses.`,
        default: resolveDefaultReasoningEffort(efforts, undefined, modelId),
        enum: efforts,
        enumLabels: efforts.map(getReasoningEffortLabel),
        enumDescriptions: choices.map((level) => level.description || getReasoningEffortDescription(level.value) || ''),
      },
    },
  };
};

/**
 * An id and a name with a level the row names taken off, or as they are.
 *
 * The id loses `-<level>`, and the name loses ` (<level>)` only when it ends
 * with the same level, case folded, so a name whose words are not a level,
 * such as "Orchestrator (Carbon)", stays whole.
 */
const folded = (id: string, name: string, levels: readonly string[]): { id: string; name: string; level?: string } => {
  for (const level of levels) {
    const suffix = `-${level}`;
    if (!id.endsWith(suffix) || id.length === suffix.length) continue;
    const words = ` (${level})`;
    const named = name.toLowerCase().endsWith(words.toLowerCase()) ? name.slice(0, -words.length) : name;
    return { id: id.slice(0, -suffix.length), name: named, level };
  }
  return { id, name };
};

/**
 * The models a program's output lists: one `<id>\t<name>` per line, each id
 * once, in the order first seen.
 *
 * When `levels` names level suffixes that were folded off a model's lines, the
 * levels seen for that model are kept in `levels`'s order as its `thinkingLevel`
 * `configSchema`, so `create_session` and model pickers know each model's
 * effort levels before a session opens on it.
 */
export const modelsIn = (
  stdout: string,
  levels: readonly string[] = [],
  displayName = 'ACP',
  onLevels?: (modelId: string, choices: Choice[]) => void,
): ListedModel[] => {
  const seen = new Map<string, { id: string; name: string; found: Set<string> }>();
  for (const line of stdout.split(/\r?\n/)) {
    const tab = line.indexOf('\t');
    const id = (tab === -1 ? line : line.slice(0, tab)).trim();
    if (id === '' || /\s/.test(id)) continue;
    const name = tab === -1 ? '' : line.slice(tab + 1).trim();
    const one = folded(id, name === '' ? id : name, levels);
    const held = seen.get(one.id);
    if (held === undefined) {
      seen.set(one.id, { id: one.id, name: one.name, found: new Set(one.level === undefined ? [] : [one.level]) });
    }
    else if (one.level !== undefined) {
      held.found.add(one.level);
    }
  }
  return [...seen.values()].map((one) => {
    const ordered = levels.filter((level) => one.found.has(level));
    if (ordered.length === 0) return { id: one.id, name: one.name };
    const choices: Choice[] = ordered.map((value) => ({ value, name: getReasoningEffortLabel(value), description: undefined }));
    onLevels?.(one.id, choices);
    return { id: one.id, name: one.name, configSchema: effortSchemaOf(one.id, choices, displayName) };
  });
};

/**
 * Run the row's command once and read the models it lists. An exit other than
 * 0 answers none, and nothing it wrote is said anywhere. Never rejects.
 */
export const readModels = (
  program: string,
  shape: AcpModelsShape,
  env: Readonly<Record<string, string>>,
  limitMs: number = VERIFY_READ_MS,
  displayName = 'ACP',
  onLevels?: (modelId: string, choices: Choice[]) => void,
): Promise<ListedModel[]> => new Promise((resolve) => {
  try {
    execFile(program, [...shape.args], {
      env: env as NodeJS.ProcessEnv,
      timeout: limitMs,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    }, (error, stdout) => {
      resolve(error === null ? modelsIn(String(stdout), shape.levels ?? [], displayName, onLevels) : []);
    });
  } catch {
    resolve([]);
  }
});

/** The models one record's row reads, or none where it names no reader or its program is not found. */
export const modelsOf = async (
  options: AcpOptions,
  onLevels?: (modelId: string, choices: Choice[]) => void,
): Promise<ListedModel[]> => {
  if (options.models === undefined) return [];
  const program = rowProgramOf(options);
  if (program === undefined) return [];
  return readModels(program, options.models, verifyEnvOf(options), VERIFY_READ_MS, options.displayName ?? 'ACP', onLevels);
};
