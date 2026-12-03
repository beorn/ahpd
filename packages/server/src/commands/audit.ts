/**
 * `ahpd audit`: read the access decisions the daemon wrote down.
 *
 * Every allow and every refusal the host makes about what a principal may
 * reach is one line in `daemon.log`: `access <allow|deny> actor=… <fields…>`,
 * written by `admission.ts` for AHP and by both tool doors (`tools/server.ts`).
 * This command reads those lines back and answers them by actor and by
 * resource. It is read-only, and the log outlives the daemon, so no running
 * daemon is needed to ask what one decided (#39713, ADR-0037).
 *
 * The shape of a line is `@ahpd/sdk`'s `formatAccessLine`/`parseAccessLine`,
 * the same pair the writers use: a reader that spelled the format its own way
 * would drift from the writers the first time a field was added.
 */

import { readFileSync } from 'node:fs';
import { output } from '@cofold/commands';
import type { Command, Output, Registry } from '@cofold/commands';
import {
  formatAccessLine,
  parseAccessLine,
  parseResourceSelector,
  resolveSelector,
  resolveTarget,
  selectorCovers,
} from '@ahpd/sdk';
import type { AccessDecision, AccessRecord, ResourceSelector } from '@ahpd/sdk';
import { daemonLog } from '../config.js';
import { conflict, stop } from './options.js';

/** What a `--resource` asks for: a file selector, or a string compared exactly. */
type ResourceQuery =
  | { readonly kind: 'selector'; readonly selector: ResourceSelector }
  | { readonly kind: 'text'; readonly text: string };

/** What one read was given, after the flags were read as their own shapes. */
interface Filters {
  readonly actor: string | undefined;
  readonly decision: AccessDecision | undefined;
  readonly resource: ResourceQuery | undefined;
  readonly since: Date | undefined;
  readonly limit: number | undefined;
}

/** One file read, and how many lines it holds. */
interface ReadFile {
  readonly path: string;
  readonly lines: number;
}

/** What the log answered: the decisions, and what could not be read out of it. */
interface AuditRead {
  readonly records: readonly AccessRecord[];
  readonly files: readonly ReadFile[];
  readonly accessLines: number;
  /** Decision lines this reader could not spell back, by the first problem it met. */
  readonly unreadable: readonly string[];
  /** Decision lines written before `actor=` existed, counted rather than dropped. */
  readonly unknownActor: number;
  /** Decision lines with no daemon time on them, which `--since` cannot place. */
  readonly timeless: number;
  /** How many decisions the filters took out, of the lines this reader read. */
  readonly filteredOut: number;
}

/** A duration like `10m` or `2h`, in milliseconds. */
const DURATION = /^(\d+)(s|m|h|d)$/u;
const UNIT: Readonly<Record<string, number>> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/**
 * The moment `--since` names: a span back from now, or a date.
 *
 * A span is the ordinary way to ask - "the last ten minutes" - and a date is
 * what a report cites, so both are read rather than one being guessed at from
 * the other's spelling.
 */
const sinceOf = (said: string, now: number): Date => {
  const span = DURATION.exec(said);
  if (span !== null) {
    const unit = UNIT[span[2] ?? ''];
    if (unit === undefined) stop(`${said} is not a span; write 10m, 2h, 1d, or a date like 2026-12-01T00:00:00Z`);
    return new Date(now - Number(span[1]) * unit);
  }
  const at = new Date(said);
  if (Number.isNaN(at.getTime())) stop(`--since ${said} is not a span or a date; write 10m, 2h, 1d, or 2026-12-01T00:00:00Z`);
  return at;
};

/**
 * What `--resource` asks, as one shape.
 *
 * A `folder:` or `file:` is the users file's own spelling and is resolved the
 * way a rule is, so it asks exactly what a rule covers: a folder covers its
 * children on segment boundaries, never by string prefix. A path or a `file:`
 * URI is asked as the folder it names, and anything else - a plugin's scheme,
 * a channel - is compared exactly as written, because there is no segment
 * structure to a name this host does not own.
 */
const resourceOf = (said: string, now: number): ResourceQuery => {
  if ((said.startsWith('folder:') || said.startsWith('file:')) && !said.startsWith('file://')) {
    const read = parseResourceSelector(said);
    if (!read.ok) stop(read.problem);
    const resolved = resolveSelector(read.selector);
    if (!resolved.ok) stop(resolved.problem);
    return { kind: 'selector', selector: resolved.value };
  }
  const path = said.startsWith('file:') ? filePathOf(said) : (/^[A-Za-z]:[\\/]/u.test(said) || said.startsWith('/') ? said : undefined);
  if (path === undefined) return { kind: 'text', text: said };
  const target = resolveTarget(path);
  if (!target.ok) stop(target.problem);
  // A file that exists is asked for exactly; a folder, and a path that is
  // already gone, are asked as the folder they name. Every decision the daemon
  // wrote names a resolved path, so the comparison is resolved on both sides.
  return { kind: 'selector', selector: { kind: 'folder', realpath: target.value } };
};

/** The path a `file:` URI names, refused by name when it names none. */
const filePathOf = (uri: string): string => {
  const rest = uri.slice('file:'.length);
  const slashed = rest.startsWith('//') ? rest.slice(2) : rest;
  const at = slashed.indexOf('/');
  if (at === -1) stop(`${uri} is not a file URI this host can read: it names no path`);
  try { return decodeURIComponent(slashed.slice(at)); }
  catch { stop(`${uri} is not a percent-encoded path this host can read`); }
};

/** The filters as the note names them, so an empty answer says what it was asked. */
const filtersSaid = (filters: Filters): string => {
  const said = [
    ...(filters.actor === undefined ? [] : [`actor=${filters.actor}`]),
    ...(filters.decision === undefined ? [] : [`decision=${filters.decision}`]),
    ...(filters.resource === undefined ? []
      : [filters.resource.kind === 'text' ? `resource=${filters.resource.text}` : `resource=${filters.resource.selector.kind}:${filters.resource.selector.realpath}`]),
    ...(filters.since === undefined ? [] : [`since=${filters.since.toISOString()}`]),
    ...(filters.limit === undefined ? [] : [`limit=${String(filters.limit)}`]),
  ];
  return said.length === 0 ? 'none' : said.join(', ');
};

/** Whether one decision's resource field names what the query asked for. */
const reaches = (fields: Readonly<Record<string, string>>, query: ResourceQuery): boolean => {
  const said = fields['resource'];
  if (said === undefined) return false;
  // An allow over several declared paths writes them comma-joined.
  const parts = said === '-' ? [said] : said.split(',');
  if (query.kind === 'text') return parts.includes(query.text) || said === query.text;
  return parts.some((part) => {
    if (part === '-') return false;
    const path = part.startsWith('file:') ? filePathOf(part) : (/^[A-Za-z]:[\\/]/u.test(part) || part.startsWith('/') ? part : undefined);
    if (path === undefined) return false;
    const target = resolveTarget(path);
    return target.ok && selectorCovers(query.selector, target.value);
  });
};

/** One decision, as the plain reading prints it: the log's stamp, then the line. */
const lineOf = (record: AccessRecord): string => {
  const { actor: written, ...rest } = record.fields;
  const line = formatAccessLine(record.decision, { actor: written ?? 'unknown', ...rest });
  return record.stamp === undefined ? line : `${record.stamp} ${line}`;
};

/**
 * One decision, as the JSON reading prints it: one flat object per line.
 *
 * Flat, because that is what a pipe wants - `jq -r .actor` and nothing to
 * unwrap - and one object per line, because the log is append-only and an
 * array would have to be buffered whole before anything was written.
 */
const jsonOf = (record: AccessRecord): string => {
  const { actor: written, ...rest } = record.fields;
  return JSON.stringify({
    ...(record.at === undefined ? {} : { at: record.at.toISOString() }),
    ...(record.level === undefined ? {} : { level: record.level }),
    decision: record.decision,
    actor: written ?? 'unknown',
    ...rest,
  });
};

/** The files a read looks in, oldest first, so the answer is in the order it happened. */
const filesRead = (): { path: string; text: string }[] => {
  const log = daemonLog();
  const read: { path: string; text: string }[] = [];
  for (const path of [`${log}.1`, log]) {
    try { read.push({ path, text: readFileSync(path, 'utf8') }); }
    catch (error) {
      // The rotated log is optional: a daemon whose log never outgrew the limit
      // has none, and that is not a missing answer. Any other failure is.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      stop(`audit cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (read.length === 0) {
    conflict(`No daemon log at ${log} or ${log}.1, so no access decision was ever written here. The daemon writes each allow and each refusal to ${log}.`);
  }
  return read;
};

/** Every decision in those files, filtered by what the flags asked. */
const readAudit = (filters: Filters, now: number): AuditRead => {
  const sources = filesRead();
  const files: ReadFile[] = [];
  const records: AccessRecord[] = [];
  const unreadable: string[] = [];
  let accessLines = 0;
  let unknownActor = 0;
  let timeless = 0;
  let filteredOut = 0;
  for (const source of sources) {
    const lines = source.text.split('\n');
    // A trailing newline ends the last line rather than starting an empty one.
    const count = lines.at(-1) === '' ? lines.length - 1 : lines.length;
    files.push({ path: source.path, lines: count });
    for (const line of lines) {
      if (line === '') continue;
      const read = parseAccessLine(line);
      if (read === undefined) continue;
      accessLines += 1;
      if (!read.ok) { unreadable.push(read.problem); continue; }
      const record = read.record;
      if ((record.fields['actor'] ?? '') === '') unknownActor += 1;
      if (filters.since !== undefined) {
        if (record.at === undefined) { timeless += 1; continue; }
        if (record.at.getTime() < filters.since.getTime()) { filteredOut += 1; continue; }
      }
      if (filters.actor !== undefined && (record.fields['actor'] ?? 'unknown') !== filters.actor) {
        filteredOut += 1;
        continue;
      }
      if (filters.decision !== undefined && record.decision !== filters.decision) {
        filteredOut += 1;
        continue;
      }
      if (filters.resource !== undefined && !reaches(record.fields, filters.resource)) {
        filteredOut += 1;
        continue;
      }
      records.push(record);
    }
  }
  const kept = filters.limit === undefined ? records : records.slice(-filters.limit);
  return {
    records: kept,
    files,
    accessLines,
    unreadable,
    unknownActor,
    timeless,
    filteredOut: filteredOut + records.length - kept.length,
  };
};

/**
 * What the note says about a read: what it looked in, what it was asked, and
 * every line it could not show. Written on stderr, so stdout stays the answer.
 */
const noteOf = (read: AuditRead, filters: Filters): string => {
  const files = read.files.map((file) => `${file.path} (${String(file.lines)} lines)`).join(', ');
  const said = [
    read.records.length === 0
      ? `no access decision matched${read.filteredOut === 0 ? '' : ` (${String(read.filteredOut)} line(s) did not)`}.`
      : `${String(read.records.length)} decision(s) matched.`,
    `Read ${files}; ${String(read.accessLines)} access line(s); filters: ${filtersSaid(filters)}.`,
    ...(read.unknownActor === 0 ? [] : [
      `${String(read.unknownActor)} line(s) carried no actor and print as actor=unknown, written before the field existed.`,
    ]),
    ...(read.timeless === 0 ? [] : [`${String(read.timeless)} line(s) carried no time and were left out of --since.`]),
    ...(read.unreadable.length === 0 ? [] : [
      `${String(read.unreadable.length)} access line(s) could not be read and are not shown: ${read.unreadable[0] ?? ''}`,
    ]),
  ];
  return `ahpd audit: ${said.join(' ')}`;
};

export const declareAudit = (registry: Registry<object>): Command => registry.action({
  id: 'daemon.audit',
  summary: 'Read the access decisions the daemon wrote down',
  description: 'Reads the allow and deny lines in daemon.log and its rotated daemon.log.1, one per access decision, and answers them by actor and by resource. Read-only, and no running daemon is needed. A line written before the actor field existed prints as actor=unknown and is counted on stderr. --json writes one object per line.',
  surfaces: { cli: { pattern: ['audit'] } },
  // It reads a file and changes nothing anywhere.
  effect: 'read',
  scopes: ['config:read'],
  input: {
    actor: { type: 'string', description: 'Only decisions about this principal, by the id the line names. `unknown` answers the lines written before the field existed.' },
    decision: { type: 'string', description: 'Only `allow` or only `deny` decisions.' },
    resource: { type: 'string', description: 'Only decisions about this path or URI. A folder:/file: selector covers what a rule covers; an absolute path covers itself and what is under it; any other URI matches exactly as written.' },
    since: { type: 'string', description: 'Only decisions at or after this moment: 10m, 2h, 1d, or an ISO date like 2026-12-01T00:00:00Z.' },
    limit: { type: 'integer', description: 'Only the newest N decisions that matched.' },
  },
  run: (context): Output | void => {
    const now = Date.now();
    const since = context.optional<string>('since');
    const limit = context.optional<number>('limit');
    const decision = context.optional<string>('decision');
    if (decision !== undefined && decision !== 'allow' && decision !== 'deny') stop('--decision takes allow or deny');
    if (limit !== undefined && limit <= 0) stop(`--limit takes a positive count of decisions; it was given ${String(limit)}`);
    const filters: Filters = {
      actor: context.optional<string>('actor'),
      decision,
      resource: (() => { const said = context.optional<string>('resource'); return said === undefined ? undefined : resourceOf(said, now); })(),
      since: since === undefined ? undefined : sinceOf(since, now),
      limit,
    };
    const read = readAudit(filters, now);
    const note = noteOf(read, filters);
    if (read.records.length === 0 || read.unknownActor > 0 || read.timeless > 0 || read.unreadable.length > 0) context.error(note);
    // One object per line, because the answer goes to a pipe; an array would
    // have to be held whole and read whole, which is not what an append-only
    // log wants to be.
    if (context.globals['json'] === true) {
      if (read.records.length > 0) context.write(`${read.records.map(jsonOf).join('\n')}\n`);
      return;
    }
    return output(read.records.map(lineOf), `${read.records.map((record) => `${lineOf(record)}\n`).join('')}`);
  },
});
