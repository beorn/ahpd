/**
 * A list kind's refusal of a query (hh #42497 step 1).
 *
 * A kind that cannot answer a query honestly, because it matches more rows
 * than the kind serves at once or asks what the kind cannot read, throws a
 * refusal. The list channel then refuses the subscribe with the kind's own
 * code, words and facts, so the reader hears why. It never serves the reader
 * an empty or partial list in its place. Any other throw is a failure, which
 * stays a warning beside the other kinds' rows.
 *
 * A refusal is told by a symbol from the global registry, never by class, so
 * one made by a plugin built against another copy of this package is still a
 * refusal here.
 */

/** The mark a refusal carries: its code and facts. */
export const LIST_REFUSAL: unique symbol = Symbol.for('ahpd.list-refusal') as never;

/** What a kind's refusal says beside its message. */
export interface ListRefusalDetail {
  /** A stable code in UPPER_SNAKE, such as `TOO_MANY_ROWS`. */
  readonly code: string;
  /** What a reader needs to narrow the query, such as the count and the cap. */
  readonly facts?: Readonly<Record<string, unknown>>;
}

const CODE = /^[A-Z][A-Z0-9_]*$/u;

/** A refusal to throw from a kind's `rows.list`: the message is said to the reader as written. */
export function listRefusal(code: string, message: string, facts?: Readonly<Record<string, unknown>>): Error & { readonly [LIST_REFUSAL]: ListRefusalDetail } {
  if (!CODE.test(code)) throw new Error(`a refusal code is UPPER_SNAKE, such as TOO_MANY_ROWS: ${code}`);
  return Object.assign(new Error(message), { name: 'ListRefusal', [LIST_REFUSAL]: facts === undefined ? { code } : { code, facts } });
}

/** The refusal an error carries, or undefined when it is an ordinary failure. */
export function refusalOf(error: unknown): ListRefusalDetail | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const mark = (error as Record<symbol, unknown>)[LIST_REFUSAL];
  if (typeof mark !== 'object' || mark === null) return undefined;
  const { code, facts } = mark as { code?: unknown; facts?: unknown };
  if (typeof code !== 'string' || !CODE.test(code)) return undefined;
  return typeof facts === 'object' && facts !== null ? { code, facts: facts as Record<string, unknown> } : { code };
}
