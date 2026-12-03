/**
 * Whether the sender of work a hub relayed still stands.
 *
 * A node serves a session this host runs on another machine. Every queued or
 * steering message that reaches it came from that host, as the root client
 * `ahpd-nested-<id>`, so the node cannot read the person who sent it. The hub
 * keeps that person beside each relayed message and answers a check the node
 * makes before the message starts.
 *
 * The name of the check is offered in the `_meta` of the hub's `initialize`,
 * and the node answers with it in its own `_meta`, so a hub knows the node can
 * ask before it relays work that depends on a person.
 */

import { setTimeout as delay } from 'node:timers/promises';
import type { StandingCheck } from './types/host.js';
import type { Connection } from './types/host.js';
import type { Principal } from './types/users.js';
import type { Bag } from './types/common.js';
import { bag } from './utils/values.js';

/** The request a node makes about a message the hub relayed to it. */
export const STANDING_CHECK = 'x-ahpd/standing-check';

/** The prefix of the hub's client id on a node, `ahpd-nested-<id>`. */
export const NESTED_CLIENT_PREFIX = 'ahpd-nested-';

/**
 * What the hub keeps as the origin of a relayed pending message.
 *
 * `host` is work the hub's own host queued, which stands as long as the hub
 * does. A person is kept as they were when the message was relayed, so their
 * standing is read again whenever the node asks.
 */
export type QueuedSource = Principal | 'host';

/** A refusal about one pending message, as the node reports it. */
export type StandingFailure =
  | { reason: 'principal-removed' | 'queued-origin-unknown' | 'hub-no-standing-capability' }
  | { reason: 'hub-unreachable' | 'hub-answer-invalid'; detail: string };

/** The times a node asks and holds by. */
export const DEFAULT_STANDING_TIMES = {
  askAfterMs: [0, 250, 1_000],
  askLimitMs: 2_000,
  drainAfterMs: [30_000, 120_000],
} as const;

/** The times a node asks and holds by, with the defaults filled in. */
export const standingTimesOf = (setting: StandingCheck | undefined): {
  askAfterMs: readonly number[];
  askLimitMs: number;
  drainAfterMs: readonly number[];
} => ({
  askAfterMs: setting?.askAfterMs ?? DEFAULT_STANDING_TIMES.askAfterMs,
  askLimitMs: setting?.askLimitMs ?? DEFAULT_STANDING_TIMES.askLimitMs,
  drainAfterMs: setting?.drainAfterMs ?? DEFAULT_STANDING_TIMES.drainAfterMs,
});

/**
 * Whether a connection is the hub of a session this host serves on a node.
 *
 * Read from a prefix the client chooses, which is safe here because the
 * connection is already trusted as root: only a root connection is this host
 * itself, and only `nested.ts` names its root client this way.
 */
export const isNestedHub = (connection: Connection | undefined): boolean =>
  connection?.root === true && connection.clientId.startsWith(NESTED_CLIENT_PREFIX);

/** The pending message an action sets, or nothing for any other action. */
export const pendingId = (action: Record<string, unknown>): string | undefined =>
  action.type === 'chat/pendingMessageSet'
    && (action.kind === 'queued' || action.kind === 'steering' || action.kind === undefined)
    ? String(action.id ?? '')
    : undefined;

/** The connections whose hub said it answers the check. */
const answering = new WeakSet<Connection>();

/**
 * Keep whether a hub's `initialize` offered the check, answered again for the
 * node's own `_meta`.
 *
 * A reconnect is a new introduction, so a connection that once offered it and
 * then did not is forgotten.
 */
export const rememberStandingCapability = (connection: Connection, meta: unknown): boolean => {
  answering.delete(connection);
  if (!isNestedHub(connection) || bag(meta)[STANDING_CHECK] !== true) return false;
  answering.add(connection);
  return true;
};

/** Whether that hub offered the check. */
export const canCheckStanding = (connection: Connection): boolean => answering.has(connection);

/**
 * One question to the hub, and what its answer means.
 *
 * An answer that is neither of the two the check names is `hub-answer-invalid`
 * rather than a refusal: the node holds the message and asks again, so a hub
 * that is a version ahead or behind cannot make it drop work on a guess.
 */
const askStanding = async (
  connection: Connection, session: string, id: string, limitMs: number,
): Promise<StandingFailure | undefined> => {
  let raw: unknown;
  try {
    raw = await connection.peer.request(STANDING_CHECK, { session, id }, limitMs);
  }
  catch (error) {
    return { reason: 'hub-unreachable', detail: error instanceof Error ? error.message : String(error) };
  }
  const answer = bag(raw);
  if (answer.admit === true && answer.reason === undefined) return undefined;
  if (answer.admit === false && (answer.reason === 'principal-removed' || answer.reason === 'queued-origin-unknown')) {
    return { reason: answer.reason };
  }
  return { reason: 'hub-answer-invalid', detail: `Unexpected reply: ${String(JSON.stringify(raw)).slice(0, 256)}` };
};

/**
 * Ask the hub until it answers or the asks run out.
 *
 * `current` says whether the message is still the one being admitted, so an
 * answer about a message that was withdrawn or overtaken changes nothing.
 * A named refusal is returned at once; a hub that does not answer is reported
 * at every try and leaves the message pending after the last one.
 */
export async function checkPendingStanding(
  connection: Connection, session: string, id: string, times: ReturnType<typeof standingTimesOf>,
  current: () => boolean, report: (failure: StandingFailure) => void,
): Promise<StandingFailure | undefined> {
  if (!canCheckStanding(connection)) {
    const failure = { reason: 'hub-no-standing-capability' } as const;
    report(failure);
    return failure;
  }
  let failure: StandingFailure | undefined;
  const askAfterMs = times.askAfterMs.length === 0 ? [0] : times.askAfterMs;
  for (const backoff of askAfterMs) {
    if (backoff !== 0) await delay(backoff, undefined, { ref: false });
    if (!current()) return undefined;
    failure = await askStanding(connection, session, id, times.askLimitMs);
    if (!current() || failure === undefined) return undefined;
    report(failure);
    if (!('detail' in failure)) return failure;
  }
  return failure;
}

/**
 * The reply a hub gives the node's check for one relayed message.
 *
 * A message the hub never relayed, or one relayed under another session, has
 * no source to answer from. The two are told apart by the caller, which knows
 * which session its transport serves.
 */
export const standingAnswer = (source: QueuedSource | undefined): Bag => {
  if (source === undefined) return { admit: false, reason: 'queued-origin-unknown' };
  if (source !== 'host' && source.standing?.() === false) return { admit: false, reason: 'principal-removed' };
  return { admit: true };
};
