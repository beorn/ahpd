/**
 * The one shape of an access decision line, written and read the same way.
 *
 * Every allow and every refusal the host makes about what a principal may
 * reach is one line: `access <allow|deny> actor=… <fields…>`. Three writers
 * produce them (`admission.ts` for AHP, `tools/server.ts` for both tool doors)
 * and `ahpd audit` reads them back, so the spelling lives here rather than in
 * each of the four places - a reader that guessed at the writers' format would
 * drift the first time a field was added (#39713, ADR-0037).
 *
 * A value is bare unless it holds a space or a quote, in which case it is
 * written as a JSON string. Reads tolerate the older spelling too: a value
 * with an unquoted space is folded back into the field it followed, so a line
 * written before this module existed still parses rather than being misread as
 * a different field.
 */

/** Which way one decision went. */
export type AccessDecision = 'allow' | 'deny';

/** One decision, as the reader reads it back. */
export interface AccessRecord {
  /**
   * The `YYYY-MM-DD HH:MM:SS.mmm [level]` the daemon's log put before the
   * line, when it was read out of that log rather than handed in bare.
   */
  readonly stamp: string | undefined;
  /** The log level word the stamp carried: `info`, `warning`, and so on. */
  readonly level: string | undefined;
  /** The stamp as a moment, so `--since` can compare; nothing when there was none. */
  readonly at: Date | undefined;
  readonly decision: AccessDecision;
  /**
   * Every field exactly as written, in the order it was written, with quoted
   * values unquoted. `actor` is absent from a line written before the field
   * existed, which is how a reader knows to say so rather than to drop it.
   */
  readonly fields: Readonly<Record<string, string>>;
}

/** One line read: the decision, or why this looked like one and could not be read. */
export type AccessLineRead =
  | { readonly ok: true; readonly record: AccessRecord }
  | { readonly ok: false; readonly problem: string };

/** How a value is written: bare, or a JSON string when a space would split it. */
export const spellValue = (value: string): string => (value === '' || !/[\s"]/u.test(value) ? value : JSON.stringify(value));

/** The same spelling, under the name the writers have always used. */
const spell = spellValue;

/**
 * One access line, as every writer writes it.
 *
 * The fields are written in the order given, and an `undefined` value is left
 * out rather than written as `field=undefined`: a writer with nothing to say
 * about a field says nothing, and the reader sees a missing field.
 */
export const formatAccessLine = (
  decision: AccessDecision,
  fields: Readonly<Record<string, string | undefined>>,
): string => {
  const said = Object.entries(fields)
    .filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== '')
    .map(([name, value]) => `${name}=${spell(value)}`)
    .join(' ');
  return said === '' ? `access ${decision}` : `access ${decision} ${said}`;
};

/** The daemon log's own prefix, as `logline.ts` writes it. */
const STAMP = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}\.\d{3})(Z?) \[([a-z]+)\] /u;

/** The start of the message the writers write. */
const START = /^access (allow|deny)(?: |$)/u;

/** The moment a stamp names, on the clock the log was written with. */
const momentOf = (day: string, clock: string, utc: boolean): Date | undefined => {
  if (utc) {
    const at = new Date(`${day}T${clock}Z`);
    return Number.isNaN(at.getTime()) ? undefined : at;
  }
  const [hours, minutes, seconds] = clock.split(':');
  const at = new Date(
    Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)),
    Number(hours), Number(minutes), Number((seconds ?? '').slice(0, 2)), Number((seconds ?? '').slice(3).padEnd(3, '0')),
  );
  return Number.isNaN(at.getTime()) ? undefined : at;
};

/**
 * Every `name=value` after the verb, or why one chunk is not that.
 *
 * A bare chunk is a space inside an unquoted value from before this module
 * existed, so it is folded back into the field it followed. A bare chunk that
 * follows no field names nothing, and that is the one thing refused: a line
 * whose first token has no `=` is a line this reader cannot trust.
 */
const fieldsOf = (text: string): { readonly fields: Record<string, string> } | { readonly problem: string } => {
  const fields: Record<string, string> = {};
  let at = 0;
  let last: string | undefined;
  while (at < text.length) {
    if (text[at] === ' ') { at += 1; continue; }
    const name = /^[A-Za-z][A-Za-z0-9-]*/u.exec(text.slice(at));
    if (name !== null && text[at + name[0].length] === '=') {
      at += name[0].length + 1;
      if (text[at] === '"') {
        const end = closingQuote(text, at);
        if (end === undefined) return { problem: `${name[0]}= starts a quoted value with no closing quote` };
        const quoted = text.slice(at, end + 1);
        let value: string;
        try { value = JSON.parse(quoted) as string; }
        catch { return { problem: `${name[0]}=${quoted} is not the JSON string it looks like` }; }
        fields[name[0]] = value;
        last = name[0];
        at = end + 1;
        continue;
      }
      const end = text.indexOf(' ', at);
      const value = end === -1 ? text.slice(at) : text.slice(at, end);
      fields[name[0]] = value;
      last = name[0];
      at = end === -1 ? text.length : end;
      continue;
    }
    const end = text.indexOf(' ', at);
    const chunk = end === -1 ? text.slice(at) : text.slice(at, end);
    if (last === undefined) return { problem: `${JSON.stringify(chunk)} names no field, so the line is not a decision this host wrote` };
    fields[last] = `${fields[last] ?? ''} ${chunk}`;
    at = end === -1 ? text.length : end;
  }
  return { fields };
};

/** The index of the quote that closes the one at `from`, honouring backslash escapes. */
const closingQuote = (text: string, from: number): number | undefined => {
  for (let at = from + 1; at < text.length; at += 1) {
    if (text[at] === '\\') { at += 1; continue; }
    if (text[at] === '"') return at;
  }
  return undefined;
};

/**
 * One line read back: the decision, or why it could not be read.
 *
 * Nothing is an ordinary log line and not a decision at all. A line that says
 * `access` and then cannot be read is the reader's to report, never to skip:
 * an audit that quietly drops the line it could not parse is the silence the
 * lines exist to end.
 */
export const parseAccessLine = (line: string): AccessLineRead | undefined => {
  const text = line.replace(/\r$/u, '').trimEnd();
  let stamp: string | undefined;
  let level: string | undefined;
  let at: Date | undefined;
  let rest = text;
  const head = STAMP.exec(text);
  if (head !== null) {
    stamp = text.slice(0, head[0].length - 1);
    level = head[4];
    at = momentOf(head[1] ?? '', head[2] ?? '', head[3] === 'Z');
    rest = text.slice(head[0].length);
  }
  const start = START.exec(rest);
  if (start === null) return undefined;
  const read = fieldsOf(rest.slice(start[0].length));
  if ('problem' in read) return { ok: false, problem: read.problem };
  return { ok: true, record: { stamp, level, at, decision: start[1] as AccessDecision, fields: read.fields } };
};
