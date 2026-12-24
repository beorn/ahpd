/**
 * What a start could not load, kept beside the configuration.
 *
 * A plugin that fails to resolve, import or apply is reported and skipped, so
 * the daemon comes up with part of its work absent. One line says so, in the
 * log and in the announcement a foreground daemon or `ahpd start` prints, but a
 * host a service manager runs writes that announcement where nobody reads it,
 * and `ahpd doctor` describes the plugins the configuration names without
 * knowing which of them applied. That is how a host comes up "healthy" with a
 * dead plugin: every surface says up, and only a line in a log says the board
 * push never connected.
 *
 * This file is that fact kept after the start: the line each plugin's row
 * carried when it did not load. The line is masked where it is made
 * (`loadProblemOf` in `plugins.ts`), so a credential the plugin's own error
 * quoted is not in the record. The next load that skips no plugin removes the
 * file, so its presence always describes the load now running.
 */
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { reason } from '@ahpd/sdk';
import type { Alert } from '@ahpd/sdk';
import { configDir } from './config.js';

/** The file, beside `daemon.json` in the configuration directory. */
export const PLUGIN_FAILURES_FILE = 'plugin-failures.json';

/** One plugin that did not load, and the line its row says why. */
export interface PluginFailure {
  /** The plugin's id, as the load named it. */
  readonly plugin: string;
  /** The last error of its load: why it did not load, already masked. */
  readonly line: string;
}

/** What one load could not load. */
export interface PluginFailures {
  /** When the load that found them ran, from the writer's clock. */
  readonly at: string;
  /** One entry per plugin that did not load, sorted by id. */
  readonly failures: readonly PluginFailure[];
}

/** Where the record of the running load lives, beside `daemon.json`. */
export const pluginFailuresPath = (): string => join(configDir(), PLUGIN_FAILURES_FILE);

/**
 * The failures one load carries: one per plugin that did not load, with the
 * last error its row holds as the line.
 *
 * The names the load holds are the whole test. A plugin that loaded may raise
 * an error of its own later, and its row is not a plugin the start skipped; a
 * plugin that did not load always has an error, because the loader gives the
 * refusal that level.
 */
export function pluginFailuresOf(
  alerts: Readonly<Record<string, readonly Alert[]>>,
  loaded: readonly string[],
): PluginFailure[] {
  const held = new Set(loaded);
  const found: PluginFailure[] = [];
  for (const [plugin, list] of Object.entries(alerts)) {
    if (held.has(plugin)) continue;
    const errors = list.filter((alert) => alert.level === 'error');
    const last = errors[errors.length - 1] ?? list[list.length - 1];
    if (last !== undefined) found.push({ plugin, line: last.text });
  }
  return found.sort((left, right) => left.plugin.localeCompare(right.plugin));
}

/**
 * Record what this load could not load, or remove the record when it loaded
 * everything.
 *
 * Answers a line to log when the record itself could not be written, and never
 * throws: a host whose plugins all loaded must not refuse to start because it
 * could not say so beside its configuration.
 */
export function writePluginFailures(
  alerts: Readonly<Record<string, readonly Alert[]>>,
  loaded: readonly string[],
  now: Date = new Date(),
): string | undefined {
  const file = pluginFailuresPath();
  const failures = pluginFailuresOf(alerts, loaded);
  if (failures.length === 0) {
    try {
      unlinkSync(file);
    }
    catch (error) {
      if ((error as { code?: unknown }).code !== 'ENOENT') {
        return `plugin failures: could not remove ${file}: ${reason(error)}`;
      }
    }
    return undefined;
  }
  const record: PluginFailures = { at: now.toISOString(), failures };
  const staged = `${file}.${String(process.pid)}.tmp`;
  try {
    writeFileSync(staged, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
    renameSync(staged, file);
  }
  catch (error) {
    try {
      unlinkSync(staged);
    }
    catch {
      // The staging file may never have been written.
    }
    return `plugin failures: could not write ${file}: ${reason(error)}`;
  }
  return undefined;
}

/**
 * The record, or nothing when no load has left one.
 *
 * A file that is there and is not a record throws: it is a fact about the
 * running host, and answering `undefined` would be the same false green the
 * record exists to end.
 */
export function readPluginFailures(): PluginFailures | undefined {
  const file = pluginFailuresPath();
  if (!existsSync(file)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  }
  catch (error) {
    throw new Error(`${file} is not a plugin failure record: ${reason(error)}`);
  }
  const held = parsed as { at?: unknown; failures?: unknown };
  if (typeof held !== 'object' || held === null || typeof held.at !== 'string' || !Array.isArray(held.failures)) {
    throw new Error(`${file} is not a plugin failure record`);
  }
  const failures: PluginFailure[] = [];
  for (const entry of held.failures as unknown[]) {
    const one = entry as { plugin?: unknown; line?: unknown };
    if (typeof one !== 'object' || one === null || typeof one.plugin !== 'string' || typeof one.line !== 'string') {
      throw new Error(`${file} holds a failure that is not a plugin and a line`);
    }
    failures.push({ plugin: one.plugin, line: one.line });
  }
  return { at: held.at, failures };
}
