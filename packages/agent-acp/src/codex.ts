/**
 * What `@agentclientprotocol/codex-acp` reports of its account, read for the host.
 *
 * Codex answers two unstable ACP methods of its own once it is initialized:
 * `auth/status`, the sign-in, and `quota/status`, the account's rate-limit
 * pools. Each is sent again as an `_update` notification whenever it changes,
 * with the whole snapshot. The SDK this bridge is on has no typed method for
 * either, so they go out raw and their answers are read here.
 * https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/docs/auth-status.md
 * https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/docs/account-quota.md
 */

import { isRecord, str } from '@ahpd/sdk';
import type { Account, QuotaSnapshot, QuotaSnapshots } from '@ahpd/sdk';

/** The request that asks a server for its sign-in. */
export const AUTH_STATUS_METHOD = 'auth/status';

/** The notification a server sends its sign-in with when it changes. */
export const AUTH_STATUS_UPDATE_METHOD = 'auth/status_update';

/** The request that asks a server for its account's quota. */
export const QUOTA_STATUS_METHOD = 'quota/status';

/** The notification a server sends its quota with when it changes. */
export const QUOTA_STATUS_UPDATE_METHOD = 'quota/status_update';

/**
 * An `auth/status` answer, as the host publishes an account.
 *
 * `unauthenticated` is a harness with no sign-in, and `not_required` one that
 * runs without any, such as a local model. `authenticated` is an account when
 * its active entry names an email, which only a ChatGPT sign-in does; a key or a
 * gateway is a credential this host cannot speak for, so it is `unavailable`.
 * The entry's label, such as `ChatGPT Plus`, is the plan, because it is what
 * Codex says to show. `unknown` is a check still running, whose result follows
 * as an update, so it says nothing.
 */
export const codexAccountOf = (status: unknown, at: number): Account | undefined => {
  if (!isRecord(status)) return undefined;
  const state = str(status.state);
  if (state === 'unauthenticated') return { status: 'signedOut', observedAt: at };
  if (state === 'not_required') return { status: 'unavailable', observedAt: at };
  if (state !== 'authenticated') return undefined;
  const accounts = Array.isArray(status.accounts) ? status.accounts.filter(isRecord) : [];
  const active = accounts.find((one) => one.active === true) ?? (accounts.length === 1 ? accounts[0] : undefined);
  const email = active === undefined ? undefined : str(active.email);
  if (active === undefined || email === undefined || email === '') return { status: 'unavailable', observedAt: at };
  const plan = str(active.label);
  return {
    status: 'signedIn',
    email,
    ...(plan === undefined || plan === '' ? {} : { planType: plan }),
    observedAt: at,
  };
};

/** A window as Codex names it, as the key `views.ts` draws: five hours a session, seven days a week. */
const windowKeyOf = (window: string | undefined, meterId: string): string => {
  if (window === 'PT5H') return 'session';
  if (window === 'P7D') return 'weekly';
  return window === undefined || window === '' ? meterId : window.toLowerCase();
};

/** A pool's name in a key, with spaces as underscores, which `views.ts` draws as spaces. */
const poolNameOf = (pool: Record<string, unknown>, poolId: string): string =>
  (str(pool.label) ?? poolId).trim().replace(/\s+/g, '_');

/** A number, only when it is a finite one. */
const num = (value: unknown): number | undefined =>
  (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

/** An ISO time, only when it parses. */
const isoOf = (value: unknown): string | undefined => {
  const raw = str(value);
  const at = raw === undefined ? Number.NaN : Date.parse(raw);
  return Number.isFinite(at) ? new Date(at).toISOString() : undefined;
};

/**
 * A `quota/status` answer or update, as `QuotaSnapshots`.
 *
 * Each meter with a `usedPercent` is one window: the `codex` pool's are
 * `session` and `weekly`, and another pool's carry its name after a colon. The
 * `credits` pool's `spend_cap` is the extra usage the view draws: what was used
 * of the monthly cap. Its `balance` has no field to go in and is left out.
 * An empty pool list is no windows, which clears what an earlier read said;
 * an answer that is not a pool list is nothing.
 */
export const codexSnapshotsOf = (raw: unknown): QuotaSnapshots | undefined => {
  if (!isRecord(raw) || !Array.isArray(raw.pools)) return undefined;
  const out: QuotaSnapshots = {};
  for (const pool of raw.pools) {
    if (!isRecord(pool) || !Array.isArray(pool.meters)) continue;
    const poolId = str(pool.poolId);
    if (poolId === undefined || poolId === '') continue;
    for (const meter of pool.meters) {
      if (!isRecord(meter)) continue;
      const meterId = str(meter.meterId) ?? '';
      const resetDate = isoOf(meter.resetsAt);
      if (poolId === 'credits') {
        if (meterId !== 'spend_cap') continue;
        const used = num(meter.used);
        const limit = num(meter.limit);
        if (used === undefined && limit === undefined) continue;
        out.credits = {
          ...(used === undefined ? {} : { overage: used }),
          ...(limit === undefined ? {} : { overageEntitlement: limit }),
          ...(resetDate === undefined ? {} : { resetDate }),
        };
        continue;
      }
      const usedPercent = num(meter.usedPercent);
      if (usedPercent === undefined) continue;
      const stem = windowKeyOf(str(meter.window), meterId);
      const base = poolId === 'codex' ? stem : `${stem}:${poolNameOf(pool, poolId)}`;
      const key = out[base] === undefined ? base : `${base}:${meterId}`;
      const snapshot: QuotaSnapshot = {
        remainingPercentage: Math.max(0, Math.min(100, Math.round(100 - usedPercent))),
        ...(resetDate === undefined ? {} : { resetDate }),
      };
      out[key] = snapshot;
    }
  }
  return out;
};
