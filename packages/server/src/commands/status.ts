/**
 * `ahpd status`: say whether one is running, and where.
 *
 * What is read is the record the detached daemon wrote - never the secret in
 * it. The JSON is the token-free record the status line is built from, so
 * `--json` cannot become the one surface that prints a credential. Served over
 * HTTP there is no record to read: the daemon answering is the one described.
 */

import { output } from '@cofold/commands';
import type { Command, Registry } from '@cofold/commands';
import { rootConfigPath } from '../config.js';
import { NO_ACCESS_POLICY, running, statusLine } from '../daemon.js';
import { readPluginFailures } from '../pluginfailures.js';
import { trustedFoldersIn } from '../rootconfigstore.js';
import { checkingUpdates, updateLine } from '../update.js';
import { manifest } from '../version.js';
import { conflict, optionsFrom, flagFields } from './options.js';
import type { ServedFacts } from './served.js';

/**
 * The plugins the last load skipped, as the lines `status` prints, or nothing
 * when the record does not read.
 *
 * A record that does not read is what `ahpd doctor` diagnoses: a status that
 * failed because of it would hide the daemon it was asked about.
 */
const skippedOnDisk = (): string[] | undefined => {
  try {
    return readPluginFailures()?.failures.map((one) => `${one.plugin}: ${one.line}`);
  }
  catch {
    return undefined;
  }
};

export const declareStatus = (registry: Registry<object>, served?: ServedFacts): Command => registry.action({
  id: 'daemon.status',
  summary: 'Say whether one is running, and where',
  description: 'Reads the record a detached daemon keeps of itself; the token it holds is never printed. A served request describes the process answering.',
  surfaces: { cli: { pattern: ['status'] }, http: { method: 'GET', path: '/status' } },
  // Reading whether one runs is done to no one thing, so it names no resource.
  effect: 'read',
  scopes: ['config:read'],
  // Served, every fact is the process answering, so no field could name another.
  ...(served === undefined ? { input: flagFields } : {}),
  run: (context) => {
    const found = served === undefined ? running() : served.running();
    if (found === undefined) {
      // `--json` is answered even when there is nothing to report, because a
      // script that asked for JSON should not have to parse prose. The result
      // stays on stdout; the failure that follows goes to stderr, as every
      // failure does.
      if (context.globals['json'] === true) context.write('{"running":false}\n');
      conflict('None running.');
    }
    let text = `${statusLine(found)}\n`;
    if (found.paths.length > 0) text += `sessions in ${found.paths.join(', ')}\n`;
    if (found.startFolder !== undefined) text += `start folder ${found.startFolder}\n`;
    // How many places the launcher refused this run, shown as a count so that
    // an empty list is visible rather than absent (#41592).
    const refused = 'refusedPlaces' in found ? found.refusedPlaces : undefined;
    if (refused !== undefined) text += `refused places ${String(refused)}\n`;
    // @cto's fourth condition for #41592: the folders the owner trusts are where
    // a person reads this host's settings. They are the file's, and a daemon
    // that runs holds the list it read at its start, which a write says.
    const folders = trustedFoldersIn(rootConfigPath());
    if (folders.length > 0) text += `trusted folders ${folders.join(', ')}\n`;
    // Absent from a record written by an older daemon, which is the one case
    // where saying nothing is better than guessing which store it was given.
    if (found.automations !== undefined) text += `automations ${found.automations}\n`;
    const skipped = served === undefined ? skippedOnDisk() : found.skipped;
    if (skipped !== undefined) for (const line of skipped) text += `skipped: ${line}\n`;
    // Read from the record's announcement; a served status describes the process, whose record says the same.
    const open = 'noAccessPolicy' in found ? found.noAccessPolicy : undefined;
    if (open !== undefined) text += `${NO_ACCESS_POLICY}: ${open}\n`;
    if (served === undefined) {
      const options = optionsFrom(context.input as Readonly<Record<string, unknown>>);
      if (checkingUpdates(options.updateCheck)) text += updateLine(manifest()) ?? '';
    }
    return output({
      pid: found.pid,
      url: found.url,
      paths: found.paths,
      ...(folders.length === 0 ? {} : { trustedFolders: folders }),
      ...(refused === undefined ? {} : { refusedPlaces: refused }),
      ...(found.startFolder === undefined ? {} : { startFolder: found.startFolder }),
      startedAt: found.startedAt,
      ...(found.automations === undefined ? {} : { automations: found.automations }),
      ...(skipped === undefined || skipped.length === 0 ? {} : { skipped }),
      ...(open === undefined ? {} : { noAccessPolicy: open }),
      ...(found.service === undefined ? {} : { service: found.service }),
    }, text);
  },
});
