import { resolve } from 'node:path';
import type { ConnectorAccount, QuotaSnapshot, QuotaSnapshots } from '@ahpd/sdk';
import type { Login, OpenLogins, PlanNote } from '../logins.js';
import { ownEnvOf } from '../options.js';
import { snapshotsOf, usageOf } from '../usage.js';
import { bag, list, str } from './common.js';
import type { SessionContext } from './context.js';
import { configDirOf } from './disk.js';

/**
 * The plan limits of each account, as its CLI or one-shot usage read reports them.
 *
 * One copy of the plan is kept per account key: a `claude-login` connector is
 * keyed by connector id and token, and the CLI's own sign-in is keyed by its
 * resolved config folder (`CLAUDE_CONFIG_DIR` or `~/.claude`). Every session
 * of an account, its login view, and the agent views read this one copy.
 *
 * When a plan changes, every currently watched session of that account sends
 * `session/metaChanged`, and the login and agent views redraw. Opening a
 * watched session reads once (at most once a minute per account), and a
 * record's `usageReadMinutes` runs one timer per account while any session of
 * it is watched.
 */

/** How long between two usage requests for one account, in milliseconds. */
const USAGE_MS = 60_000;

/** Environment variables that mean the CLI's own sign-in is not a Claude subscription plan. */
const PLANLESS_ENV = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
] as const;

/** What one account has said of its plan. */
interface Plan {
  /** The windows the account reported. Absent until an answer or an event. */
  snapshots?: QuotaSnapshots | undefined;
  /** The plan type and the provider the account named. Absent until it answers. */
  account?: ConnectorAccount;
  /** The account's email, masked by `maskedEmail`. Absent until it answers, or when it names none. */
  email?: string;
  /** Whether the account's answer says it has no plan limits at all. */
  planless?: boolean;
  /** When the usage request last ran, or nought when only events have spoken. */
  askedAt: number;
  /** What the host was last told, as text, so an unchanged answer says nothing. */
  sent?: string;
}

/** One copy of the plan per account key. */
const plans = new Map<string, Plan>();

/** The last account key each tracked session belonged to, so failovers move its sets. */
const sessionKeys = new Map<SessionContext, string>();

/** Every live session currently associated with an account key. */
const liveByKey = new Map<string, Set<SessionContext>>();

/** Every currently watched session associated with an account key. */
const watchedByKey = new Map<string, Set<SessionContext>>();

/** Active periodic read timers, at most one per account key. */
const timers = new Map<string, { minutes: number; handle: ReturnType<typeof setInterval> }>();

/** One login's account key: its connector id and the token it held when read. */
const loginKeyOf = (id: string, token: string): string => `login\u0000${id}\u0000${token}`;

/** The CLI's own sign-in account key, by its resolved config folder. */
const ownKeyOf = (configDir: string): string => `own\u0000${resolve(configDir)}`;

/** The effective environment for resolving a session's own-sign-in config folder. */
const ownEnvFor = (ctx: SessionContext): Record<string, unknown> => {
  const base: Record<string, unknown> = { ...(ctx.options?.childEnv ?? {}) };
  if (ctx.values !== undefined) {
    for (const [name, value] of Object.entries(ownEnvOf(ctx.values))) {
      if (value === null) delete base[name];
      else base[name] = value;
    }
  }
  return base;
};

/** The resolved config folder for a session on the CLI's own sign-in. */
const configDirFor = (ctx: SessionContext): string => resolve(configDirOf(ownEnvFor(ctx)));

/** The account key a session reads and writes: its login, or its resolved CLI config folder. */
export const accountKeyOf = (ctx: SessionContext): string =>
  ctx.login === undefined ? ownKeyOf(configDirFor(ctx)) : loginKeyOf(ctx.login.id, ctx.login.token);

/** Whether a session on the CLI's own sign-in is configured for an API key or cloud provider. */
const hasPlanlessEnv = (ctx: SessionContext): boolean => {
  const env = ownEnvFor(ctx);
  return PLANLESS_ENV.some((name) => {
    const value = env[name];
    return typeof value === 'string' && value !== '' && value !== '0' && value !== 'false';
  });
};

/** Read `usageReadMinutes` from a session's live record or preset; 0 means off. */
const readMinutesOf = (ctx: SessionContext): number => {
  let raw: unknown;
  try {
    raw = ctx.options?.presetOf?.()['usageReadMinutes'];
  } catch {
    raw = undefined;
  }
  if (raw === undefined) raw = ctx.values?.['usageReadMinutes'] ?? ctx.options?.preset?.['usageReadMinutes'];
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : 0;
};

/** The smallest positive `usageReadMinutes` across all currently watched sessions of `key`, or 0. */
const desiredMinutes = (key: string): number => {
  const watched = watchedByKey.get(key);
  if (watched === undefined || watched.size === 0) return 0;
  let best = 0;
  for (const ctx of watched) {
    const mins = readMinutesOf(ctx);
    if (mins > 0 && (best === 0 || mins < best)) best = mins;
  }
  return best;
};

/** Stop and clear any timer for `key`. */
const stopTimer = (key: string): void => {
  const held = timers.get(key);
  if (held === undefined) return;
  clearInterval(held.handle);
  timers.delete(key);
};

/** Ensure the periodic read timer for `key` matches its watched sessions' `usageReadMinutes`. */
const reconcileTimer = (key: string): void => {
  const minutes = desiredMinutes(key);
  if (minutes === 0) {
    stopTimer(key);
    return;
  }
  const existing = timers.get(key);
  if (existing !== undefined && existing.minutes === minutes) return;
  stopTimer(key);
  const handle = setInterval(() => {
    if (desiredMinutes(key) !== minutes) {
      reconcileTimer(key);
      if (desiredMinutes(key) === 0) return;
    }
    const watched = watchedByKey.get(key);
    if (watched === undefined || watched.size === 0) {
      stopTimer(key);
      return;
    }
    // Prefer a watched session whose CLI is already up so no extra process is spawned.
    let target: SessionContext | undefined;
    for (const one of watched) {
      if (one.disposed) continue;
      target = one;
      if (one.query !== undefined) break;
    }
    if (target !== undefined) void readPlan(target);
  }, minutes * 60_000);
  handle.unref?.();
  timers.set(key, { minutes, handle });
};

/** Reconcile every active key's timer after a live record edit. */
export const reconcileTimers = (): void => {
  const keys = new Set<string>([...watchedByKey.keys(), ...timers.keys()]);
  for (const key of keys) reconcileTimer(key);
};

/** Move `ctx` in a key->set map when its account key changes. */
const moveIn = (map: Map<string, Set<SessionContext>>, from: string | undefined, to: string, ctx: SessionContext): void => {
  if (from !== undefined && from !== to) {
    const oldSet = map.get(from);
    oldSet?.delete(ctx);
    if (oldSet !== undefined && oldSet.size === 0) map.delete(from);
  }
  let nextSet = map.get(to);
  if (nextSet === undefined) {
    nextSet = new Set();
    map.set(to, nextSet);
  }
  nextSet.add(ctx);
};

/**
 * Keep a session's membership aligned with its current `accountKeyOf(ctx)`.
 * Called on creation, reads, and whenever `ctx.login` changes on a failover.
 */
export const syncSessionKey = (ctx: SessionContext): string => {
  const next = accountKeyOf(ctx);
  const prev = sessionKeys.get(ctx);
  if (prev === next) return next;
  sessionKeys.set(ctx, next);
  if (prev !== undefined) {
    if (liveByKey.get(prev)?.has(ctx)) moveIn(liveByKey, prev, next, ctx);
    if (watchedByKey.get(prev)?.has(ctx)) {
      moveIn(watchedByKey, prev, next, ctx);
      reconcileTimer(prev);
      reconcileTimer(next);
      if (!ctx.disposed) ctx.sayMeta?.();
    }
  }
  return next;
};

/** Register a live session on its account key. */
export const registerSession = (ctx: SessionContext): void => {
  const key = syncSessionKey(ctx);
  moveIn(liveByKey, undefined, key, ctx);
};

/** Remove a disposed session from its live and watched sets and stop its timer if empty. */
export const unregisterSession = (ctx: SessionContext): void => {
  const key = sessionKeys.get(ctx);
  sessionKeys.delete(ctx);
  if (key === undefined) return;
  const live = liveByKey.get(key);
  live?.delete(ctx);
  if (live !== undefined && live.size === 0) liveByKey.delete(key);
  const watched = watchedByKey.get(key);
  watched?.delete(ctx);
  if (watched !== undefined && watched.size === 0) watchedByKey.delete(key);
  reconcileTimer(key);
};

/**
 * Track whether clients are watching `ctx`.
 *
 * When a session becomes watched, it reads the account plan once (skipped if
 * read within the last minute) and starts the account's periodic timer if
 * `usageReadMinutes` is above 0. When it is no longer watched, its timer stops
 * once no watched session of that account remains.
 */
export const setSessionWatched = (ctx: SessionContext, on: boolean, now?: number): void => {
  if (ctx.disposed) return;
  const key = syncSessionKey(ctx);
  moveIn(liveByKey, undefined, key, ctx);
  if (on) {
    moveIn(watchedByKey, undefined, key, ctx);
    reconcileTimer(key);
    void readPlan(ctx, now);
  }
  else {
    const watched = watchedByKey.get(key);
    watched?.delete(ctx);
    if (watched !== undefined && watched.size === 0) watchedByKey.delete(key);
    reconcileTimer(key);
  }
};

/** Forget all cached plans, tracked sessions and timers, for tests. */
export const forgetPlans = (): void => {
  for (const key of [...timers.keys()]) stopTimer(key);
  plans.clear();
  sessionKeys.clear();
  liveByKey.clear();
  watchedByKey.clear();
};

/** The plan a session reads and writes. */
const planOf = (ctx: SessionContext): Plan | undefined => plans.get(accountKeyOf(ctx));

/** The plan limits a session's turn carries, or nothing when nobody has answered. */
export const limitsOf = (ctx: SessionContext): QuotaSnapshots | undefined => planOf(ctx)?.snapshots;

/** The plan type and the provider of a session's account, or nothing before it answers. */
export const accountOf = (ctx: SessionContext): ConnectorAccount | undefined => planOf(ctx)?.account;

/**
 * Whether an `accountInfo()` answer says the account has no plan limits.
 *
 * A cloud provider bills by the token, and so does an API key: a first-party
 * answer with a key's source, no token's source and no plan type. A token from
 * `claude setup-token` names its source and no plan type, because the CLI
 * reads the plan only for its own sign-in, so it is not taken for a key.
 */
const planlessOf = (found: Record<string, unknown>): boolean => {
  const apiProvider = str(found.apiProvider);
  if (apiProvider !== undefined && apiProvider !== 'firstParty') return true;
  return str(found.subscriptionType) === undefined && str(found.tokenSource) === undefined && str(found.apiKeySource) !== undefined;
};

/**
 * The windows a plan holds, or an empty map for an account with no plan limits.
 *
 * An event's window is the account's own word that a limit applies, so a
 * plan that holds one keeps it whatever the account's answer suggests.
 */
const windowsOf = (plan: Plan | undefined, planless: boolean | undefined): QuotaSnapshots | undefined =>
  planless === true && Object.keys(plan?.snapshots ?? {}).length === 0 ? {} : plan?.snapshots;

/**
 * Keep the plan type, the provider and the masked email of the account a
 * session signs in to.
 *
 * `accountInfo()` also answers the organization and where the token came from.
 * The two sources say whether the account has a plan, and none of the three is
 * kept, so none can leave the host. The email is kept only masked, for the
 * login's view, and never in `ahpd.account`. An answer with neither the plan
 * type nor the provider says nothing and changes nothing.
 */
export const noteAccount = (ctx: SessionContext, info: unknown): void => {
  const found = bag(info);
  const subscriptionType = str(found.subscriptionType);
  const apiProvider = str(found.apiProvider);
  if (subscriptionType === undefined && apiProvider === undefined) return;
  const account: ConnectorAccount = {
    ...(subscriptionType === undefined ? {} : { subscriptionType }),
    ...(apiProvider === undefined ? {} : { apiProvider }),
  };
  const planless = planlessOf(found);
  const held = planOf(ctx);
  const email = maskedEmail(found.email);
  publish(ctx, {
    ...held,
    askedAt: held?.askedAt ?? 0,
    account,
    ...(email === undefined ? {} : { email }),
    planless,
    snapshots: windowsOf(held, planless),
  });
};

/**
 * An email with all of its name but the first three letters as `*`, and its
 * domain whole: `someone@example.com` is `som****@example.com`. A name of three
 * letters or fewer keeps only its first. Anything that is not an email answers
 * nothing, so nothing of it is shown.
 */
export const maskedEmail = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const at = value.lastIndexOf('@');
  if (at <= 0 || at === value.length - 1) return undefined;
  const name = value.slice(0, at);
  const kept = name.length > 3 ? 3 : 1;
  return `${name.slice(0, kept)}${'*'.repeat(Math.max(name.length - kept, 4))}${value.slice(at)}`;
};

/** A finite number, or nothing. A utilization of zero is a measurement. */
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** A time as one ISO form, so the usage answer's `+00:00` and an event's seconds read alike. */
const isoOf = (reset: string | undefined): string | undefined => {
  if (reset === undefined || reset === '') return undefined;
  const at = Date.parse(reset);
  return Number.isFinite(at) ? new Date(at).toISOString() : undefined;
};

/**
 * What is left of a window, and when it resets.
 *
 * `utilization` is a percentage, 0 to 100, as the usage request answers it.
 */
const snapshotOf = (utilization: number | undefined, reset: string | undefined): QuotaSnapshot => {
  const resetDate = isoOf(reset);
  return {
    ...(utilization === undefined ? {} : { remainingPercentage: 100 - utilization }),
    ...(resetDate === undefined ? {} : { resetDate }),
  };
};

/** The key one of the CLI's window names answers, or nothing for a name it is not. */
const quotaKey = (type: string): string | undefined => {
  switch (type) {
    case 'five_hour': return 'session';
    case 'seven_day': return 'weekly';
    case 'seven_day_opus': return 'weekly:opus';
    case 'seven_day_sonnet': return 'weekly:sonnet';
    case 'seven_day_overage_included': return 'weekly:overage_included';
    default: return undefined;
  }
};

/**
 * The `extra_usage` fields of an answer, as the overage fields of a snapshot.
 *
 * The account has credits only when `is_enabled` is true; a limit of null is
 * a budget with no cap, which is no `overageEntitlement` rather than a nought.
 */
const overageOf = (extra: unknown): QuotaSnapshot | undefined => {
  const found = bag(extra);
  if (found.is_enabled !== true) return undefined;
  const used = num(found.used_credits);
  const limit = num(found.monthly_limit);
  return {
    overageAllowedWithExhaustedQuota: true,
    ...(used === undefined ? {} : { overage: used }),
    ...(limit === undefined ? {} : { overageEntitlement: limit }),
  };
};

/** One window of the usage answer, or nothing when it names no figure. */
const windowOf = (one: unknown): QuotaSnapshot | undefined => {
  const found = bag(one);
  if (Object.keys(found).length === 0) return undefined;
  const snapshot = snapshotOf(num(found.utilization), str(found.resets_at));
  return Object.keys(snapshot).length === 0 ? undefined : snapshot;
};

/**
 * Map the usage answer's `rate_limits` to `quotaSnapshots`.
 *
 * `five_hour` is the rolling session window and `seven_day` the week's. The
 * two named days and each server-labelled model window are a named week, so a
 * client shows them under the week they belong to. Extra usage rides the
 * weekly snapshot when the account has one, because it is billed beside the
 * week it extends.
 */
export const quotaSnapshotsOf = (rateLimits: unknown): QuotaSnapshots => {
  const found = bag(rateLimits);
  const out: QuotaSnapshots = {};
  for (const [field, key] of [
    ['five_hour', 'session'],
    ['seven_day', 'weekly'],
    ['seven_day_opus', 'weekly:opus'],
    ['seven_day_sonnet', 'weekly:sonnet'],
  ] as const) {
    const window = windowOf(found[field]);
    if (window !== undefined) out[key] = window;
  }
  for (const one of list(found.model_scoped)) {
    const row = bag(one);
    const name = str(row.display_name);
    const window = windowOf(row);
    if (name === undefined || window === undefined) continue;
    out[`weekly:${name.toLowerCase()}`] = window;
  }
  const extra = overageOf(found.extra_usage);
  if (extra !== undefined) {
    const key = out.weekly !== undefined ? 'weekly' : out.session !== undefined ? 'session' : 'weekly';
    out[key] = { ...out[key], ...extra };
  }
  return out;
};

/**
 * Keep one `rate_limit_event`'s window for the turn's account.
 *
 * The event names the one window whose state changed, so the others keep what
 * they had. A window with neither a utilization nor a reset time says nothing
 * that can be drawn and is left out. Watched sessions of the account and the
 * views hear about a change as soon as the plan differs from what they were told.
 */
export const noteLimit = (ctx: SessionContext, info: unknown): void => {
  const found = bag(info);
  const type = str(found.rateLimitType);
  const key = type === undefined ? undefined : quotaKey(type);
  if (key === undefined) return;
  // The event's utilization is a fraction, 0 to 1, as the API's unified
  // rate-limit headers carry it; the usage request answers a percentage.
  const fraction = num(found.utilization);
  const utilization = fraction === undefined ? undefined : fraction * 100;
  const resetsAt = num(found.resetsAt);
  const reset = resetsAt === undefined || resetsAt <= 0
    ? undefined
    : new Date(resetsAt * 1000).toISOString();
  const snapshot = snapshotOf(utilization, reset);
  if (Object.keys(snapshot).length === 0) return;
  const held = planOf(ctx);
  // Merged into the window it names: an event with a reset and no utilization
  // keeps the share the usage request answered, and the window's extra usage.
  publish(ctx, { ...held, askedAt: held?.askedAt ?? 0, snapshots: { ...held?.snapshots, [key]: { ...held?.snapshots?.[key], ...snapshot } } });
};

/**
 * Ask what each window of the account's plan is now through the session's CLI,
 * at most once a minute per account.
 *
 * The answer is the account's own, which no event carries in full. The request
 * is experimental and may be gone in a later SDK, so a missing method is no
 * answer rather than a failure, as a throw is. A request that runs is stamped
 * before it is awaited, so two results that end together ask once.
 */
export const refreshLimits = async (ctx: SessionContext, now: number = Date.now()): Promise<void> => {
  const key = syncSessionKey(ctx);
  const held = plans.get(key);
  if (held !== undefined && now - held.askedAt < USAGE_MS) return;
  const handle = ctx.query as unknown as {
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: (opts: { skipBehaviors?: boolean }) => Promise<unknown>;
  } | undefined;
  const ask = handle?.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
  if (typeof ask !== 'function') return;
  plans.set(key, { ...held, askedAt: now });
  let answer: unknown;
  try {
    answer = await ask.call(handle, { skipBehaviors: true });
  } catch {
    // The events still stand; a request that failed is not a plan with none.
    return;
  }
  const found = bag(answer);
  /*
   * No limits to answer with, which is no answer: the events' windows stand,
   * and only the account's own plan says whether it has none.
   */
  if (found.rate_limits_available === false) {
    const after = plans.get(key);
    publish(ctx, { ...after, askedAt: now, snapshots: windowsOf(after, after?.planless) });
    return;
  }
  const rateLimits = bag(found.rate_limits);
  if (Object.keys(rateLimits).length === 0) return;
  publish(ctx, { ...plans.get(key), askedAt: now, snapshots: quotaSnapshotsOf(rateLimits) });
};

/**
 * Read the account plan of `ctx`, at most once a minute per account.
 *
 * Uses the session's live CLI when it is up and supports the usage request,
 * and falls back to the one-shot `/usage` read when the CLI is down. Skips the
 * one-shot read for known planless accounts, API-key/cloud environments,
 * remote/container sessions, and logins without profile scopes.
 */
export const readPlan = async (ctx: SessionContext, now: number = Date.now()): Promise<void> => {
  const key = syncSessionKey(ctx);
  const held = plans.get(key);
  if (held !== undefined && now - held.askedAt < USAGE_MS) return;
  if (ctx.query !== undefined) {
    await refreshLimits(ctx, now);
    return;
  }
  // A session whose CLI is already starting (`cliStart: 'open'`) reads its
  // plan in `introduce()` once the CLI answers, so no one-shot CLI is spawned.
  if (ctx.opening !== undefined) return;
  if (held?.planless === true || ctx.options?.spawn !== undefined) return;
  const login = ctx.login;
  let report;
  if (login !== undefined) {
    const scopes = ctx.options?.logins?.open.scopesOf?.(login.id);
    if (scopes === undefined) return;
    plans.set(key, { ...held, askedAt: now });
    report = await usageOf(login.token, scopes, ctx.options?.usageQuery, ctx.options?.childEnv);
  }
  else {
    if (hasPlanlessEnv(ctx)) return;
    const configDir = configDirFor(ctx);
    plans.set(key, { ...held, askedAt: now });
    report = await usageOf(undefined, undefined, ctx.options?.usageQuery, ctx.options?.childEnv, configDir);
  }
  const snapshots = report === undefined ? undefined : snapshotsOf(report);
  if (snapshots === undefined) return;
  publish(ctx, { ...plans.get(key), askedAt: now, snapshots });
};

/**
 * Record windows measured out-of-band by the login adapter (`measure`),
 * into the shared account plan so watched sessions and views see the same copy.
 */
export const noteMeasured = (
  logins: OpenLogins,
  id: string,
  token: string,
  snapshots: QuotaSnapshots,
  now: number = Date.now(),
): void => {
  const key = loginKeyOf(id, token);
  const before = plans.get(key);
  const next: Plan = { ...before, askedAt: now, snapshots };
  const said: PlanNote = {
    quotaSnapshots: snapshots,
    ...(next.account === undefined ? {} : { account: next.account }),
    ...(next.email === undefined ? {} : { email: next.email }),
  };
  const text = JSON.stringify(said);
  const changed = text !== before?.sent;
  plans.set(key, { ...next, sent: text });
  if (!changed) return;
  logins.measured(id, token, snapshots);
  notifyWatched(key);
};

/** Tell every currently watched, live session on `key` that its `_meta` may have moved. */
const notifyWatched = (key: string): void => {
  const watched = watchedByKey.get(key);
  if (watched === undefined) return;
  for (const session of [...watched]) {
    if (!session.disposed) session.sayMeta?.();
  }
};

/**
 * Keep the plan, tell every watched session of the account when it changed,
 * and send it to the views that show it.
 */
const publish = (ctx: SessionContext, plan: Plan): void => {
  const key = syncSessionKey(ctx);
  const before = plans.get(key);
  const said: PlanNote = {
    ...(plan.snapshots === undefined ? {} : { quotaSnapshots: plan.snapshots }),
    ...(plan.account === undefined ? {} : { account: plan.account }),
    ...(plan.email === undefined ? {} : { email: plan.email }),
  };
  const text = JSON.stringify(said);
  const changed = text !== before?.sent;
  plans.set(key, { ...plan, sent: text });
  if (!changed || Object.keys(said).length === 0) return;
  const login = ctx.login;
  if (login !== undefined) {
    ctx.options?.logins?.open.noted(login.id, login.token, said);
  }
  else {
    ctx.options?.logins?.open.notedOwn?.(configDirFor(ctx), said);
  }
  notifyWatched(key);
};
