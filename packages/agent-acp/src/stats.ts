/**
 * The local stats an agent's program reports, as its shipped row reads them,
 * with no session.
 *
 * ACP has no call for usage or cost, so a row whose program has a command
 * that reads them names it, and the agent's probe runs it at a start, after a
 * sign-in or an install, and at an edit. A row that names none reads no stats.
 *
 * `opencode stats` and `kilo stats` exit 0 and write a box table on stdout.
 * Read from a run on 2026-12-08:
 *
 *     ┌────────────────────────────────────────────────────────┐
 *     │                       OVERVIEW                         │
 *     ├────────────────────────────────────────────────────────┤
 *     │Sessions                                              2 │
 *     │Messages                                              0 │
 *     └────────────────────────────────────────────────────────┘
 *
 * Those are counts of the local store, a cost and token totals, and no
 * percentage of a plan, so a row's usage read cannot draw them as a gauge:
 * the view draws each label and value as a line under a Stats title.
 *
 * Kept in memory, by the program's absolute path, so every record that runs
 * the same program shows the same lines, as it shares one local store.
 * Nothing here is said in a log: a read moving tells the listeners of
 * `watchStats`, which only draw it.
 */

import type { AcpOptions, AcpStatLine, AcpStatsShape } from './types.js';
import { NAME_CHARS, plainText } from './initialize.js';
import { rowProgramOf, type RowRun, type RowRuns } from './verification.js';

/** The most lines one table keeps. */
export const STATS_KEPT = 24;

/** A box row's inside, a label, at least two spaces, and a value. */
const LABEL_VALUE = /^(.+?)\s{2,}(.+)$/;

/**
 * The lines one stats table names: each row between its box edges, a label and
 * a value split at two or more spaces. A title row with no value is not a line,
 * and neither is a row with no label. At most `STATS_KEPT`.
 */
export const statsTableIn = (stdout: string): AcpStatLine[] => {
  const lines: AcpStatLine[] = [];
  for (const raw of stdout.split(/\r?\n/)) {
    if (lines.length === STATS_KEPT) break;
    const row = raw.trimEnd();
    const edge = row.charAt(0);
    if ((edge !== '│' && edge !== '|') || row.charAt(row.length - 1) !== edge) continue;
    const matched = LABEL_VALUE.exec(row.slice(1, -1).trim());
    if (matched === null) continue;
    const label = plainText(matched[1], NAME_CHARS);
    const value = plainText(matched[2], NAME_CHARS);
    if (label === undefined || value === undefined) continue;
    lines.push({ label, value });
  }
  return lines;
};

/** The lines each program last reported, by its absolute path. */
const stats = new Map<string, AcpStatLine[]>();

/** Who hears a program's stats move, each told the program they moved for. */
const listeners = new Set<(program: string) => void>();

/** Hear each program whose stats move; the function returned stops it. */
export const watchStats = (onChange: (program: string) => void): (() => void) => {
  listeners.add(onChange);
  return () => { listeners.delete(onChange); };
};

/** The lines a program last reported, or nothing while nothing has read it. */
export const statsOf = (program: string): AcpStatLine[] | undefined => stats.get(program);

/** Keep a program's lines, and tell each listener when they moved. */
export const noteStats = (program: string, lines: AcpStatLine[]): void => {
  if (JSON.stringify(stats.get(program)) === JSON.stringify(lines)) return;
  stats.set(program, lines);
  for (const one of [...listeners]) {
    try { one(program); }
    catch { /* a listener's failure is its own */ }
  }
};

/** Forget every program's lines, for a test. */
export const forgetStats = (): void => { stats.clear(); };

/** The lines one run of a row's stats command names: only an exit 0 is read. */
export const statsIn = (shape: AcpStatsShape, run: RowRun | undefined): AcpStatLine[] | undefined => {
  if (run === undefined || run.code !== 0) return undefined;
  try { return shape.parse(run.stdout); }
  catch { return undefined; }
};

/**
 * Read one record's stats with the probe's runs and keep its lines for the
 * program. A read that names no line keeps what was read before.
 */
export const readAndKeepStats = async (options: AcpOptions, runs: RowRuns): Promise<void> => {
  const program = rowProgramOf(options);
  if (program === undefined || options.stats === undefined) return;
  const lines = statsIn(options.stats, await runs(options.stats.args));
  if (lines !== undefined && lines.length > 0) noteStats(program, lines);
};
