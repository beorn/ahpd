import { setTimeout as delay } from 'node:timers/promises';
import type { Connection } from './types/host.js';
import type { Principal } from './types/users.js';
import { bag } from './utils/values.js';

export const STANDING_CHECK = 'x-ahpd/standing-check';
export const NESTED_CLIENT_PREFIX = 'ahpd-nested-';

const STANDING_CHECK_TIMEOUT_MS = 2_000;

/** Kept at the hub. The nested connection receives neither the principal nor its scope. */
export type QueuedSource = Principal | 'host';

export type StandingFailure =
  | { reason: 'principal-removed' | 'queued-origin-unknown' | 'hub-no-standing-capability' }
  | { reason: 'hub-unreachable' | 'hub-answer-invalid'; detail: string };

const hubConnections = new WeakSet<Connection>();

// The client-chosen prefix classifies a connection that is already trusted as root.
export const isNestedHub = (connection: Connection | undefined): boolean =>
  connection?.root === true && connection.clientId.startsWith(NESTED_CLIENT_PREFIX);

export const pendingId = (action: Record<string, unknown>): string | undefined =>
  action.type === 'chat/pendingMessageSet' && (action.kind === 'queued' || action.kind === 'steering' || action.kind === undefined)
    ? String(action.id ?? '') : undefined;

export const rememberStandingCapability = (connection: Connection, meta: unknown): boolean => {
  hubConnections.delete(connection);
  if (!isNestedHub(connection) || bag(meta)[STANDING_CHECK] !== true) return false;
  hubConnections.add(connection);
  return true;
};

export const canCheckStanding = (connection: Connection): boolean => hubConnections.has(connection);

async function askStanding(connection: Connection, session: string, id: string): Promise<StandingFailure | undefined> {
  let raw: unknown;
  try {
    raw = await connection.peer.request(STANDING_CHECK, { session, id }, STANDING_CHECK_TIMEOUT_MS);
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
}

/** A stalled hub leaves the message pending. Undefined means admitted or superseded, so recheck current before handing off. */
export async function checkPendingStanding(
  connection: Connection, session: string, id: string,
  current: () => boolean, report: (failure: StandingFailure) => void,
): Promise<StandingFailure | undefined> {
  if (!hubConnections.has(connection)) {
    const failure = { reason: 'hub-no-standing-capability' } as const;
    report(failure);
    return failure;
  }
  let failure: StandingFailure | undefined;
  for (const backoff of [0, 250, 1_000]) {
    if (backoff !== 0) await delay(backoff, undefined, { ref: false });
    if (!current()) return undefined;
    failure = await askStanding(connection, session, id);
    if (!current() || failure === undefined) return undefined;
    report(failure);
    if (!('detail' in failure)) return failure;
  }
  return failure;
}
