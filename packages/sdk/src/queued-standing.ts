import type { Connection } from './types/host.js';
import type { Principal } from './types/users.js';
import { bag } from './utils/values.js';

export const STANDING_CHECK = 'x-ahpd/standing-check';
export const NESTED_CLIENT_PREFIX = 'ahpd-nested-';

const STANDING_CHECK_TIMEOUT_MS = 2_000;

/** Kept at the hub. The nested connection receives neither the principal nor its scope. */
export type QueuedSource = Principal | 'host';

export type StandingRefusal = 'principal-removed' | 'queued-origin-unknown' | 'hub-unreachable';

const hubConnections = new WeakSet<Connection>();

export const isNestedHub = (connection: Connection | undefined): boolean =>
  connection?.root === true && connection.clientId.startsWith(NESTED_CLIENT_PREFIX);

export const queuedId = (action: Record<string, unknown>): string | undefined =>
  action.type === 'chat/pendingMessageSet' && (action.kind === 'queued' || action.kind === undefined)
    ? String(action.id ?? '') : undefined;

export const rememberStandingCapability = (connection: Connection, meta: unknown): boolean => {
  hubConnections.delete(connection);
  if (!isNestedHub(connection) || bag(meta)[STANDING_CHECK] !== true) return false;
  hubConnections.add(connection);
  return true;
};

export const canCheckStanding = (connection: Connection): boolean => hubConnections.has(connection);

export async function checkQueuedStanding(connection: Connection, session: string, id: string): Promise<StandingRefusal | undefined> {
  try {
    const answer = bag(await connection.peer.request(STANDING_CHECK, { session, id }, STANDING_CHECK_TIMEOUT_MS));
    if (answer.admit === true) return undefined;
    if (answer.admit === false && (answer.reason === 'principal-removed' || answer.reason === 'queued-origin-unknown')) return answer.reason;
  }
  catch {
    // The caller reports the named refusal with the hub's negotiated version.
  }
  return 'hub-unreachable';
}
