/**
 * What an ACP agent's program said of itself, and the shared account plans.
 *
 * The reads a shipped row names run at the agent's probe, as the daemon user,
 * so what they find is the program's and not one record's: every record that
 * runs the same program, by its absolute path, shows the same facts, as it
 * shares one sign-in state.
 *
 * Each account — a login keyed by connector id and fingerprint, or a program's
 * own sign-in keyed by its resolved program path — keeps one plan copy here.
 * Watched sessions of that account hear `session/metaChanged` when the plan
 * moves, and `readPlan` reads the row's usage command at most once a minute
 * per account (on first watch, at turn end, and on a timer when
 * `usageReadMinutes` is above 0).
 *
 * Nothing here is said in a log. A fact moving tells the listeners of
 * `watchFacts`, which only draw it: a listener never asks the probe again, or
 * a read would start the probe that reads it.
 */

import type { ConnectorAccount, QuotaSnapshots } from '@ahpd/sdk';
import { NAME_CHARS, plainText, readInitialize, INITIALIZE_READ_MS, type AgentAbout } from './initialize.js';
import type { PlanNote } from './logins.js';
import { maskedEmail } from './views.js';
import type { AcpOptions, AcpUsageShape } from './types.js';
import { rowProgramOf, runRead, verifyEnvOf, type RowRun, type RowRuns } from './verification.js';

/** How long between two usage command reads for one account, in milliseconds. */
const USAGE_MS = 60_000;

/** Timeout for an out-of-band usage command read from a session. */
const SESSION_USAGE_READ_MS = 30_000;

/** What one program said of itself, each fact once something read it. */
export interface ProgramFacts {
  /** The usage windows the row's usage command last read. */
  usage?: QuotaSnapshots;
  /** What the program's last `initialize` answer said of itself. */
  about?: AgentAbout;
  /**
   * The account the daemon user's own sign-in runs on, as the last session on
   * it reported: the plan type, and the email masked. Never a connector's.
   */
  account?: { email?: string; plan?: string };
}

/** One account's shared plan state. */
export interface AccountPlan {
  /** The quota windows last reported for this account. */
  snapshots?: QuotaSnapshots;
  /** The account plan metadata (never carries email). */
  account?: ConnectorAccount;
  /** Masked email, kept for views only. */
  email?: string;
  /** When the usage command last ran for this account key. */
  askedAt: number;
  /** Last serialized plan payload, so unchanged updates notify nobody. */
  sent?: string;
}

/** What a watched ACP session provides to the shared plan coordinator. */
export interface WatchedPlanSession {
  /** Emit `session/metaChanged` if this session's usage metadata moved. */
  sayMeta(): void;
  /** Current `usageReadMinutes` of this session's record (0 means off). */
  readMinutes(): number;
  /** Whether this session has been disposed. */
  isDisposed(): boolean;
  /** Build the usage-read specification for this session, or `undefined` if none applies. */
  readSpec(): {
    program: string;
    shape: AcpUsageShape;
    env: Readonly<Record<string, string>>;
    readUsage?: AcpOptions['readUsage'];
    onSnapshots: (snapshots: QuotaSnapshots) => void;
  } | undefined;
}

/** The facts of each program, by its absolute path. */
const facts = new Map<string, ProgramFacts>();

/** One shared plan per account key (login or program). */
const plans = new Map<string, AccountPlan>();

/** Watched sessions per account key. */
const watchedByKey = new Map<string, Set<WatchedPlanSession>>();

/** Active periodic read timers, at most one per account key. */
const timers = new Map<string, { minutes: number; handle: ReturnType<typeof setInterval> }>();

/** Who hears a program's facts move, each told the program they moved for. */
const listeners = new Set<(program: string) => void>();

/** Account key for an `acp-login` connector. */
export const loginPlanKeyOf = (id: string, fingerprint: string): string => `login\u0000${id}\u0000${fingerprint}`;

/** Account key for a program's own sign-in, by its resolved program path. */
export const programPlanKeyOf = (program: string): string => `program\u0000${program}`;

/** Resolve the account key for an ACP session: its login, or its program. */
export const accountKeyOf = (
  options: Pick<AcpOptions, 'command' | 'env'>,
  login?: { id: string; fingerprint: string },
): string | undefined => {
  if (login !== undefined) return loginPlanKeyOf(login.id, login.fingerprint);
  const program = rowProgramOf(options);
  return program === undefined ? undefined : programPlanKeyOf(program);
};

/** Hear each program whose facts move; the function returned stops it. */
export const watchFacts = (onChange: (program: string) => void): (() => void) => {
  listeners.add(onChange);
  return () => { listeners.delete(onChange); };
};

/** What a program has said of itself so far, or nothing while nothing has read it. */
export const factsOf = (program: string): ProgramFacts | undefined => facts.get(program);

/** The quota snapshots currently known for an account key, or nothing. */
export const planSnapshotsOf = (key: string | undefined): QuotaSnapshots | undefined =>
  key === undefined ? undefined : plans.get(key)?.snapshots;

/** The account metadata currently known for an account key, or nothing. */
export const planAccountOf = (key: string | undefined): ConnectorAccount | undefined =>
  key === undefined ? undefined : plans.get(key)?.account;

/** Tell every currently watched, live session on `key` that its `_meta` may have moved. */
const notifyWatched = (key: string): void => {
  const watched = watchedByKey.get(key);
  if (watched === undefined) return;
  for (const session of [...watched]) {
    if (!session.isDisposed()) session.sayMeta();
  }
};

/** Merge a patch into the shared plan of `key`, notifying watched sessions only when text moved. */
const updatePlan = (
  key: string,
  patch: { snapshots?: QuotaSnapshots; account?: ConnectorAccount; email?: string; askedAt?: number },
): void => {
  const before = plans.get(key);
  const snapshots = patch.snapshots ?? before?.snapshots;
  const account = patch.account === undefined ? before?.account : { ...before?.account, ...patch.account };
  const email = patch.email ?? before?.email;
  const askedAt = patch.askedAt ?? before?.askedAt ?? 0;
  const said: PlanNote = {
    ...(snapshots === undefined ? {} : { quotaSnapshots: snapshots }),
    ...(account === undefined ? {} : { account }),
    ...(email === undefined ? {} : { email }),
  };
  const text = JSON.stringify(said);
  const changed = text !== before?.sent;
  plans.set(key, {
    ...(snapshots === undefined ? {} : { snapshots }),
    ...(account === undefined ? {} : { account }),
    ...(email === undefined ? {} : { email }),
    askedAt,
    sent: text,
  });
  if (!changed || Object.keys(said).length === 0) return;
  notifyWatched(key);
};

/** Keep one fact of a program, and tell each listener when it moved. */
const keep = <K extends keyof ProgramFacts>(program: string, key: K, value: ProgramFacts[K]): void => {
  const held = facts.get(program) ?? {};
  if (JSON.stringify(held[key]) === JSON.stringify(value)) return;
  facts.set(program, { ...held, [key]: value });
  for (const one of [...listeners]) {
    try { one(program); }
    catch { /* a listener's failure is its own */ }
  }
};

/** Keep the usage windows a program's usage command read. */
export const noteUsage = (program: string, usage: QuotaSnapshots, now?: number): void => {
  keep(program, 'usage', usage);
  updatePlan(programPlanKeyOf(program), { snapshots: usage, ...(now === undefined ? {} : { askedAt: now }) });
};

/** Keep what a program's `initialize` answer said of itself. */
export const noteAbout = (program: string, about: AgentAbout): void => { keep(program, 'about', about); };

/**
 * Keep the account a session on the daemon user's own sign-in reported, with
 * its email masked before it is kept. An answer with neither keeps nothing.
 */
export const noteAccount = (program: string, account: { email?: string | undefined; plan?: string | undefined }): void => {
  const email = maskedEmail(account.email);
  const plan = plainText(account.plan, NAME_CHARS);
  if (email === undefined && plan === undefined) return;
  const held = facts.get(program)?.account ?? {};
  keep(program, 'account', { ...held, ...(email === undefined ? {} : { email }), ...(plan === undefined ? {} : { plan }) });
  updatePlan(programPlanKeyOf(program), {
    ...(plan === undefined ? {} : { account: { subscriptionType: plan } }),
    ...(email === undefined ? {} : { email }),
  });
};

/** Sync a login's plan note from `OpenLogins.noted` into the shared plan store. */
export const noteLoginPlan = (id: string, fingerprint: string, said: PlanNote): void => {
  updatePlan(loginPlanKeyOf(id, fingerprint), {
    ...(said.quotaSnapshots === undefined ? {} : { snapshots: said.quotaSnapshots }),
    ...(said.account === undefined ? {} : { account: said.account }),
    ...(said.email === undefined ? {} : { email: said.email }),
  });
};

/** Sync a login's measured snapshots from `OpenLogins.measured` into the shared plan store. */
export const noteLoginMeasured = (id: string, fingerprint: string, snapshots: QuotaSnapshots, now: number = Date.now()): void => {
  updatePlan(loginPlanKeyOf(id, fingerprint), { snapshots, askedAt: now });
};

/** The smallest positive `usageReadMinutes` across all currently watched sessions of `key`, or 0. */
const desiredMinutes = (key: string): number => {
  const watched = watchedByKey.get(key);
  if (watched === undefined || watched.size === 0) return 0;
  let best = 0;
  for (const session of watched) {
    if (session.isDisposed()) continue;
    const mins = session.readMinutes();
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
    for (const one of watched) {
      if (one.isDisposed()) continue;
      void readPlan(key, one);
      break;
    }
  }, minutes * 60_000);
  handle.unref?.();
  timers.set(key, { minutes, handle });
};

/** Reconcile every active key's timer after a live record edit. */
export const reconcilePlanTimers = (): void => {
  const keys = new Set<string>([...watchedByKey.keys(), ...timers.keys()]);
  for (const key of keys) reconcileTimer(key);
};

/**
 * Run the row's usage command for `key`, at most once a minute per account.
 * Stamped before running so two concurrent reads in one minute run once.
 */
export const readPlan = async (
  key: string | undefined,
  target: Pick<WatchedPlanSession, 'readSpec'>,
  now: number = Date.now(),
): Promise<void> => {
  if (key === undefined) return;
  const held = plans.get(key);
  if (held !== undefined && now - held.askedAt < USAGE_MS) return;
  const spec = target.readSpec();
  if (spec === undefined) return;
  plans.set(key, { ...held, askedAt: now });
  const reader = spec.readUsage ?? readUsage;
  let snapshots: QuotaSnapshots | undefined;
  try {
    snapshots = await reader(spec.program, spec.shape, spec.env, SESSION_USAGE_READ_MS);
  } catch {
    return;
  }
  if (snapshots !== undefined) spec.onSnapshots(snapshots);
};

/** Add or remove a watched session for `key`, reading once on first watch and managing its timer. */
export const setWatchedPlanSession = (
  key: string | undefined,
  session: WatchedPlanSession,
  on: boolean,
  now?: number,
): void => {
  if (key === undefined) return;
  if (on) {
    let set = watchedByKey.get(key);
    if (set === undefined) {
      set = new Set();
      watchedByKey.set(key, set);
    }
    set.add(session);
    reconcileTimer(key);
    void readPlan(key, session, now);
  }
  else {
    const set = watchedByKey.get(key);
    set?.delete(session);
    if (set !== undefined && set.size === 0) watchedByKey.delete(key);
    reconcileTimer(key);
  }
};

/** Move a watched session from `fromKey` to `toKey` when its login changes. */
export const moveWatchedPlanSession = (
  fromKey: string | undefined,
  toKey: string | undefined,
  session: WatchedPlanSession,
): void => {
  if (fromKey === toKey) return;
  let wasWatched = false;
  if (fromKey !== undefined) {
    const oldSet = watchedByKey.get(fromKey);
    if (oldSet?.delete(session)) {
      wasWatched = true;
      if (oldSet.size === 0) watchedByKey.delete(fromKey);
      reconcileTimer(fromKey);
    }
  }
  if (wasWatched && toKey !== undefined && !session.isDisposed()) {
    let nextSet = watchedByKey.get(toKey);
    if (nextSet === undefined) {
      nextSet = new Set();
      watchedByKey.set(toKey, nextSet);
    }
    nextSet.add(session);
    reconcileTimer(toKey);
    session.sayMeta();
  }
};

/** Forget every program's facts, shared plans, watched sessions and timers, for a test. */
export const forgetFacts = (): void => {
  for (const key of [...timers.keys()]) stopTimer(key);
  facts.clear();
  plans.clear();
  watchedByKey.clear();
};

/** The windows one run of a row's usage command names: only an exit 0 is read. */
export const usageIn = (shape: AcpUsageShape, run: RowRun | undefined): QuotaSnapshots | undefined => {
  if (run === undefined || run.code !== 0) return undefined;
  try { return shape.parse(run.stdout); }
  catch { return undefined; }
};

/** Run a row's usage command once and answer the windows it names, or nothing. Never rejects. */
export const readUsage = async (
  program: string,
  shape: AcpUsageShape,
  env: Readonly<Record<string, string>>,
  limitMs?: number,
): Promise<QuotaSnapshots | undefined> => usageIn(shape, await runRead(program, shape.args, env, limitMs));

/**
 * Read one record's usage with the probe's runs and keep its windows for the
 * program. A read that names no windows keeps what was read before.
 */
export const readAndKeepUsage = async (options: AcpOptions, runs: RowRuns): Promise<void> => {
  const program = rowProgramOf(options);
  if (program === undefined || options.usage === undefined) return;
  const usage = usageIn(options.usage, await runs(options.usage.args));
  if (usage !== undefined) noteUsage(program, usage, Date.now());
};

/**
 * Ask one record's program what it is, where the record runs its row's own
 * command, and keep the answer for the program. A read that found nothing
 * keeps what was read before, and writes one line naming the agent and the
 * reason - a start whose read missed is otherwise a view with a hole in it and
 * no word of why. Nothing the program wrote is ever in that line.
 */
export const readAndKeepAbout = async (options: AcpOptions, limitMs: number = INITIALIZE_READ_MS): Promise<void> => {
  const program = rowProgramOf(options);
  if (program === undefined || options.rowArgs === undefined) return;
  const name = options.displayName ?? options.command;
  const read = await readInitialize(program, options.rowArgs, verifyEnvOf(options), limitMs, (reason) => {
    options.log?.(`${name}: the initialize read missed: ${reason}`);
  });
  if (read.about !== undefined) noteAbout(program, read.about);
};
