/**
 * Two things process-compose does without a word, said as alerts (@cto 8f8fafce,
 * #38120 supervisor ruling, conditions 2 and 5).
 *
 * - **A program it gave up on.** With `availability.max_restarts` set, a program
 *   that keeps failing is restarted that many times and then left `Completed`
 *   with its non-zero exit code. process-compose itself carries on, so nothing
 *   above it (systemd, launchd) sees a failure. The services driver reads the
 *   process list on every drift check, so it is the one owner of this alert: no
 *   outside watcher, and no `exit_on_end`.
 * - **A command YAML cut short.** In a plain (unquoted) YAML scalar, ` #` starts
 *   a comment, so `command: run --flag # note` runs `run --flag` and
 *   `command: echo a #b` runs `echo`. Nothing says so: the file is valid YAML and
 *   process-compose runs what is left. The driver refuses to edit such an entry
 *   (it is read-only, with the reason) and raises an alert until it is quoted.
 *
 * Both are pure functions of what the driver already read; the plugin raises and
 * clears them by `ref` with the drift alerts.
 */
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import type { Node } from 'yaml';
import { isMap, isScalar, Scalar } from 'yaml';
import type { Answer, Listing } from './compose.js';
import type { DriftAlert, DriftFacts } from './drift.js';

/** The ref prefix of the alert for a program process-compose stopped restarting. */
export const GAVE_UP_REF = 'services-gave-up:';
/** The ref prefix of the alert for a scheduled job whose last run exited nonzero (@cto 6ea4f263). */
export const SCHEDULED_FAILED_REF = 'scheduled-run-failed:';
/** The ref prefix of the alert for a command YAML cut at a ` #`. */
export const CUT_COMMAND_REF = 'services-lint:';
/** How a read-only entry's reason begins when its command was cut; the plugin raises an alert for each. */
export const CUT_COMMAND_REASON = 'its command is unquoted and YAML reads';

/**
 * The last terminal outcome a service was left in (#39156 C, @dev/21's measured replay).
 *
 * process-compose answers a re-run in flight with `Running` and a zero `exit_code`, so judging the alert from the
 * current row alone made a gave-up program read as recovered the moment it was started again — a bare zero while
 * running cannot clear a failure. The driver therefore keeps the terminal exit of the run that failed and clears it
 * only on a later *terminal* success (exit 0, or a code the entry declares report-only).
 */
export interface TerminalFailure {
  readonly exit: number;
  readonly restarts: number;
  readonly at: string;
}

/**
 * What process-compose runs of a `command` YAML cut at a ` #`, or nothing when it
 * was not cut. Cut means: a plain scalar followed, on its own line, by a comment.
 * A quoted or block scalar keeps its `#`, and a comment on another line cuts nothing.
 */
export function cutCommand(entry: unknown, text: string): string | undefined {
  if (!isMap(entry)) return undefined;
  const command = entry.get('command', true) as Node | undefined;
  if (!isScalar(command) || command.type !== Scalar.PLAIN || command.range === undefined || command.range === null) return undefined;
  const end = command.range[1];
  const line = text.slice(end, text.indexOf('\n', end) === -1 ? text.length : text.indexOf('\n', end));
  return line.includes('#') ? String(command.value) : undefined;
}

/** The read-only reason for an entry whose command was cut. */
export const cutReason = (kept: string): string =>
  `${CUT_COMMAND_REASON} the " #" in it as a comment, so process-compose runs only ${JSON.stringify(kept)}; quote the whole command`;

/** Who put a service on the machine, as the alert says it. */
const ownerOf = (record: Listing['services'][number]): string =>
  record.source === undefined
    ? 'no x-hh-source names who put it here, so it is the machine\'s own person\'s'
    : `its owner is ${record.source.kind} ${record.source.id} (x-hh-source)`;

/**
 * Every alert the listing and the process list answer together, in a stable order:
 * one per program process-compose gave up on, and one per command YAML cut short.
 *
 * Gave up means `Completed`, a non-zero exit its `x-hh-reports` does not declare, a restart policy that restarts, and
 * as many restarts as `max_restarts` allows (0 is unlimited, so it never gives up). The failure is remembered in
 * `held` while the service runs again, because process-compose answers a re-run in flight with `Running` and exit 0;
 * it is cleared only by a later terminal success. A read-only entry has no record to read its limit from, so it is
 * never judged.
 */
export function watchAlerts(
  machine: string,
  listing: Answer<Listing>,
  running: DriftFacts['running'] | undefined,
  held: Record<string, TerminalFailure> = {},
  now: Date = new Date(),
): DriftAlert[] {
  if (!listing.ok) return [];
  const out: DriftAlert[] = [];
  const rows = typeof running === 'object' ? new Map(running.map((one) => [one.name, one])) : undefined;
  for (const record of [...listing.services].sort((a, b) => a.name.localeCompare(b.name))) {
    const most = record.restart?.max_restarts;
    const eligible = most !== undefined && most !== 0
      && (record.restart?.policy === 'always' || record.restart?.policy === 'on_failure');
    const row = rows?.get(record.name);
    if (record.schedule !== undefined) {
      // A scheduled job is a different fact from a service whose retries ran out (@cto 6ea4f263). Its row comes back as
      // `Scheduled` (or `Completed`) holding the last run's exit code and `process_end_time`, so a nonzero exit is a
      // failed run: raised per job, quiet for a code the entry declares report-only, kept while a re-run is in flight,
      // and cleared only by a later observed success. The same ref for the job updates on a repeat failure.
      if (rows !== undefined && row === undefined) { delete held[record.name]; continue; }
      if (row !== undefined && row.endedAt !== undefined && row.endedAt !== '' && row.exitCode !== undefined
        && (row.status === 'Completed' || row.status === 'Scheduled')) {
        // 6ea4f263 by its letter: the job's next observed *success* clears it. A code the entry declares report-only
        // neither raises a failure nor counts as that success, so a failure already held stays held through one.
        if (row.exitCode === 0) { delete held[record.name]; continue; }
        if (record.reports?.includes(row.exitCode) !== true) {
          held[record.name] = { exit: row.exitCode, restarts: row.restarts ?? 0, at: row.endedAt };
        }
      }
      const ran = held[record.name];
      if (ran === undefined) continue;
      out.push({
        level: 'error',
        ref: `${SCHEDULED_FAILED_REF}${record.name}`,
        text: `scheduled job ${record.name} on ${machine}: its last run exited ${ran.exit} at ${ran.at}. This is a failed `
          + `scheduled run, not a service whose retries ran out, so the next slot will run it again. Its log is that `
          + `run\'s own output, at hh-service://${record.name}/logs (process-compose keeps it in memory, so there `
          + `is no path to name); ${ownerOf(record)}`,
      });
      continue;
    }
    if (!eligible) { delete held[record.name]; continue; }
    // A readable process list that holds no row for this service means it is gone; an unreadable one means nothing was
    // answered, and silence is never read as success: what is held stays held, and drift says the machine is unreadable.
    if (rows !== undefined && row === undefined) { delete held[record.name]; continue; }
    if (row !== undefined && row.status === 'Completed' && row.exitCode !== undefined) {
      // #39156 acceptance C: a code the entry declares report-only is an answer, not a failure, and exit 0 is the
      // success that ends a held failure. A failure below the restart limit is not terminal yet.
      if (row.exitCode === 0 || record.reports?.includes(row.exitCode) === true) { delete held[record.name]; continue; }
      if (row.restarts !== undefined && row.restarts >= most) {
        held[record.name] = { exit: row.exitCode, restarts: row.restarts, at: now.toISOString() };
      }
    }
    const failure = held[record.name];
    if (failure === undefined) continue;
    out.push({
      level: 'error',
      ref: `${GAVE_UP_REF}${record.name}`,
      text: `process-compose on ${machine} gave up on ${record.name}: it exited ${failure.exit} after ${failure.restarts} restarts `
        + `(max_restarts ${most}) and will not be started again until someone starts it; ${ownerOf(record)}`,
    });
  }
  for (const one of [...listing.readOnly].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!one.reason.startsWith(CUT_COMMAND_REASON)) continue;
    out.push({ level: 'error', ref: `${CUT_COMMAND_REF}${one.name}`, text: `${one.name} on ${machine}: ${one.reason}` });
  }
  return out;
}

/** The last terminal failures per service, read from the machine's outcomes file; an unreadable file reads as none. */
export function readOutcomes(file: string): Record<string, TerminalFailure> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, TerminalFailure> = {};
    for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value !== 'object' || value === null) continue;
      const { exit, restarts, at } = value as Record<string, unknown>;
      if (typeof exit === 'number' && typeof restarts === 'number' && typeof at === 'string') {
        out[name] = { exit, restarts, at };
      }
    }
    return out;
  }
  catch {
    return {};
  }
}

/** Write the held failures back; 0600, because the file is the machine's own record of what failed. */
export function writeOutcomes(file: string, held: Record<string, TerminalFailure>): void {
  writeFileSync(file, `${JSON.stringify(held, null, 2)}\n`, { mode: 0o600 });
}

/** The ref prefix of the alert for a row whose readiness probe fails (#38276 B, @cto 63ef9fff). */
export const NOT_READY_REF = 'services-not-ready:';
/** The ref prefix of the alert for a row process-compose keeps restarting (#38276 B, @cto 63ef9fff condition 2). */
export const RESTART_LOOP_REF = 'services-restart-loop:';
/** A restart loop, named: this many restarts inside this window. */
export const RESTART_LOOP = { restarts: 3, windowMs: 10 * 60 * 1000 } as const;

/** One restart count as a pass saw it; the plugin keeps these per row between passes, in memory. */
export interface RestartSample {
  readonly atMs: number;
  readonly restarts: number;
  readonly countedRestarts: number;
}

/** Process Compose reports one exit code even when the cumulative counter advances by several. */
export function recordRestarts(
  history: Map<string, RestartSample[]>, name: string, atMs: number, restarts: number, exitCode: number | undefined,
): RestartSample[] {
  const kept = (history.get(name) ?? []).filter((sample) => atMs - sample.atMs <= RESTART_LOOP.windowMs);
  const last = kept.at(-1);
  // A stream event can arrive while a drift check is still reading its process list.
  if (last !== undefined && atMs < last.atMs) return kept;
  if (last === undefined || restarts < last.restarts) {
    const baseline = [{ atMs, restarts, countedRestarts: 0 }];
    history.set(name, baseline);
    return baseline;
  }
  const increase = restarts - last.restarts;
  const clean = increase > 0 && exitCode === 0 ? 1 : 0;
  kept.push({ atMs, restarts, countedRestarts: last.countedRestarts + increase - clean });
  history.set(name, kept);
  return kept;
}

/** Who a health page goes to, as the alert says it: the entry's `x-hh-owner`, or the steward's recipient. */
const pagesWhom = (record: Listing['services'][number]): string =>
  record.owner === undefined
    ? 'no x-hh-owner is declared, so it pages the steward\'s recipient'
    : `pages ${record.owner} (x-hh-owner)`;

const probeOf = (record: Listing['services'][number]): string =>
  record.health === undefined ? 'none' : 'exec' in record.health ? `\`${record.health.exec}\`` : `GET port ${record.health.http.port}${record.health.http.path ?? '/'}`;

const READINESS_STARTUP_MS = 15_000;

/** Capture and page only after startup. An absent or unreliable start time cannot excuse a failing probe. */
export function notReadyRows(listing: Answer<Listing>, running: DriftFacts['running'] | undefined, sampledAt: Date): Listing['services'] {
  if (!listing.ok || typeof running !== 'object') return [];
  const rows = new Map(running.map((one) => [one.name, one]));
  return listing.services.filter((record) => {
    const row = rows.get(record.name);
    if (record.health === undefined || row?.status !== 'Running' || row.ready !== 'Not Ready') return false;
    if (row.startedAt === undefined) return true;
    const age = sampledAt.getTime() - Date.parse(row.startedAt);
    return !(age >= 0 && age < READINESS_STARTUP_MS);
  });
}

/**
 * The two health alerts (#38276 B, @cto 63ef9fff): process-compose restarts a failing row but tells no one, so the
 * driver says it, and the steward pages the row's owner from these alerts.
 *
 * - **Not ready**: a probed row that is `Running` and process-compose marks `Not Ready`. The alert holds while it stays
 *   so and goes when the probe passes, which the steward turns into one page and one close. `outputs` is what the probe
 *   printed when the plugin ran it at the edge; without it the text says so rather than inventing one.
 * - **Restart loop**: {@link RESTART_LOOP} restarts without a confirmed clean exit inside its window. `history`
 *   combines supervisor events and drift checks. A counter that goes down starts the window over.
 *
 * An unreadable process list says nothing either way: drift already alerts that the machine cannot be read.
 */
export function healthAlerts(
  machine: string,
  listing: Answer<Listing>,
  running: DriftFacts['running'] | undefined,
  history: Map<string, RestartSample[]>,
  now: Date = new Date(),
  outputs: ReadonlyMap<string, string> = new Map(),
): DriftAlert[] {
  if (!listing.ok || typeof running !== 'object') return [];
  const out: DriftAlert[] = [];
  const rows = new Map(running.map((one) => [one.name, one]));
  const nowMs = now.getTime();
  const failing = new Set(notReadyRows(listing, running, now).map((record) => record.name));
  for (const record of [...listing.services].sort((a, b) => a.name.localeCompare(b.name))) {
    const row = rows.get(record.name);
    if (row === undefined) { history.delete(record.name); continue; }
    if (failing.has(record.name)) {
      const output = outputs.get(record.name);
      out.push({
        level: 'error',
        ref: `${NOT_READY_REF}${record.name}`,
        text: `${record.name} on ${machine} fails its readiness probe (process-compose says Not Ready) after ${row.restarts ?? 0} restarts`
          + `${row.exitCode === undefined ? '' : `, last exit ${row.exitCode}`}; probe ${probeOf(record)} `
          + `${output === undefined ? 'ran, and its output was not captured' : `said, run again under ahpd's environment and the row's plain env: ${output}`}; ${pagesWhom(record)}`,
      });
    }
    if (row.restarts === undefined) continue;
    const samples = recordRestarts(history, record.name, nowMs, row.restarts, row.exitCode);
    const first = samples[0]!;
    const last = samples.at(-1)!;
    const count = last.countedRestarts - first.countedRestarts;
    if (count >= RESTART_LOOP.restarts) {
      out.push({
        level: 'error',
        ref: `${RESTART_LOOP_REF}${record.name}`,
        text: `${record.name} on ${machine} had ${count} restarts without a confirmed clean exit in the last ${RESTART_LOOP.windowMs / 60_000} minutes `
          + `(total restarts ${first.restarts} -> ${last.restarts}); ${pagesWhom(record)}`,
      });
    }
  }
  return out;
}

/** How long the edge-time probe run may take before its output is given up as not captured. */
export const PROBE_CAPTURE_MS = 15_000;

/**
 * Run a row's exec readiness probe once, at the edge where it turned failing, for what it printed (#38276 B condition
 * 2): process-compose keeps a probe's output to itself. The command is the entry's own, the one process-compose runs
 * every period, so running it once more reads nothing new. It runs under ahpd's environment plus the row's plain env
 * values; a secret reference is not resolved here, and the alert says which environment it ran under. An http probe,
 * or a run that times out or cannot start, comes back as a sentence saying so, never as a pass.
 */
export async function captureProbe(record: Listing['services'][number], cwd: string): Promise<string> {
  const health = record.health;
  if (health === undefined || !('exec' in health)) return 'nothing (an http probe; its answer was not kept)';
  return await new Promise<string>((done) => {
    execFile('sh', ['-c', health.exec], {
      cwd: record.cwd ?? cwd, timeout: PROBE_CAPTURE_MS, maxBuffer: 64 * 1024, encoding: 'utf8',
      env: { ...process.env, ...Object.fromEntries(Object.entries(record.env ?? {}).flatMap(([key, value]) => ('plain' in value ? [[key, value.plain]] : []))) },
    }, (error, stdout, stderr) => {
      const printed = `${stdout}${stderr}`.replace(/\s+/gu, ' ').trim();
      const tail = printed.length > 300 ? `…${printed.slice(-299)}` : printed;
      if (error === null) done(`${tail === '' ? 'nothing' : tail} (it passed when run again)`);
      else if (error.killed === true) done(`nothing within ${PROBE_CAPTURE_MS / 1000} s (the run was stopped)`);
      else done(tail === '' ? `nothing, exit ${String(error.code ?? error.message)}` : tail);
    });
  });
}
