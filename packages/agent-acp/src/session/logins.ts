import { machineAsked } from '@ahpd/sdk';
import type { Account, QuotaSnapshots } from '@ahpd/sdk';
import { noteAccount, noteLoginMeasured, noteUsage } from '../facts.js';
import { rowProgramOf } from '../verification.js';
import {
  classifyLoginFailure,
  loginsOf,
  redactSecret,
  type Login,
} from '../logins.js';
import { KEY_VARIABLES } from '../presets.js';
import { messageOf } from './common.js';
import type { SessionContext } from './context.js';

/** Result of evaluating a failure against the session's active login. */
export type LoginFailureDecision =
  | { action: 'failover'; next: Login }
  | { action: 'refused'; message: string }
  | { action: 'exhausted'; message: string };

/** What the login-switching area offers the rest of an ACP session. */
export interface SessionLogins {
  /** The login the live ACP server was started on, or nothing when running on the record's own config. */
  login: Login | undefined;
  /** Whether this session's record names logins (and no explicit vendor key overrides them). */
  usesLogins: () => boolean;
  /** The first ready usable login in the record's order, or nothing. */
  loginFor: () => Login | undefined;
  /** Why a turn cannot start: the record names logins, and none is ready. */
  unready: () => string | undefined;
  /**
   * Decide how to handle a failure on `ctx.login` for `turnId`.
   *
   * Returns `failover` with the next ready untried login when the error is
   * retryable and no visible output/tool calls have been emitted yet, `refused`
   * for credential refusals (never failing over), `exhausted` when no ready
   * login remains (or output already went out), or `undefined` when the error
   * is unrelated to the login.
   */
  handleLoginFailure: (turnId: string, why: unknown, hasVisibleOutput: boolean) => LoginFailureDecision | undefined;
  /** Mark the running turn's login as having answered cleanly, clearing any prior call alert. */
  answeredLogin: (login?: Login) => void;
  /** The spawn environment for `login`, layered cleanly between record env and start env. */
  envForLogin: (login: Login | undefined) => Record<string, string> | undefined;
  /** The ACP authenticate request for `login` (explicit login method, preset env match, or record fallback). */
  authenticateForLogin: (login: Login | undefined, placed: boolean) => { methodId: string; _meta?: Record<string, unknown> } | undefined;
  /** Forward an account update heard from the ACP server to the active login's plan view, or to the program's view on the daemon user's sign-in. */
  noteLoginAccount: (account: Account) => void;
  /** Keep the quota windows heard from the ACP server on the active login's plan, or on the program's on the daemon user's sign-in. */
  noteLoginSnapshots: (snapshots: QuotaSnapshots) => void;
}

export function createLogins(ctx: SessionContext): SessionLogins {
  /**
   * Whether the record or session pushed an explicit vendor key variable.
   *
   * Mirrors `agent-claude`'s `pushed()` rule: an explicit vendor key set on the
   * record or pushed for the session runs on that key rather than a login.
   * Non-secret row switches such as `COPILOT_AUTO_UPDATE` are not key variables
   * and do not suppress `logins`.
   */
  const hasExplicitKey = (): boolean => KEY_VARIABLES.some((name) => {
    const rec = ctx.options.env?.[name];
    const startVal = ctx.start.env?.[name];
    return (typeof rec === 'string' && rec !== '') || (typeof startVal === 'string' && startVal !== '');
  });

  /** The connector ids a record's `logins` names, deduplicated in order. */
  const named = (): string[] => {
    if (ctx.options.agentLogins === undefined || hasExplicitKey()) return [];
    const ids: string[] = [];
    for (const one of ctx.options.logins ?? []) {
      if (typeof one === 'string' && one !== '' && !ids.includes(one)) ids.push(one);
    }
    return ids;
  };

  const usesLogins = (): boolean => named().length > 0;

  /** Usable open logins in record priority order. */
  const usable = (): Login[] => (hasExplicitKey() ? [] : loginsOf(ctx.options.logins, ctx.options.agentLogins));

  /** When a login's rest ends, or nothing if ready. */
  const restOf = (id: string): number | undefined => ctx.options.agentLogins?.open.rests.until(id);

  /** Ready usable logins in record priority order. */
  const ready = (): Login[] => usable().filter((one) => restOf(one.id) === undefined);

  const loginFor = (): Login | undefined => ready()[0];

  /** Earliest resting usable login and when it comes back. */
  const soonest = (): string | undefined => {
    let first: { id: string; at: number } | undefined;
    for (const one of usable()) {
      const at = restOf(one.id);
      if (at !== undefined && (first === undefined || at < first.at)) first = { id: one.id, at };
    }
    return first === undefined ? undefined : `${first.id} is back first, at ${new Date(first.at).toISOString()}`;
  };

  const unready = (): string | undefined => {
    const ids = named();
    if (ids.length === 0 || ready().length > 0) return undefined;
    const back = soonest();
    return back === undefined
      ? `No login this agent names is open: ${ids.join(', ')}`
      : `No login this agent names is ready: ${back}`;
  };

  /** Logins already tried for the current turn. */
  let tried: { turn: string; ids: Set<string> } | undefined;

  const handleLoginFailure = (
    turnId: string,
    why: unknown,
    hasVisibleOutput: boolean,
  ): LoginFailureDecision | undefined => {
    const login = ctx.login;
    const agent = ctx.options.agentLogins;
    if (login === undefined || agent === undefined) return undefined;
    const now = agent.open.rests.now();
    const classified = classifyLoginFailure(why, now, ctx.options.classifyLoginFailure);
    if (classified === undefined) return undefined;

    const raw = messageOf(why);
    const safe = redactSecret(raw, login.secret);
    const detail = `${classified.reason}: ${safe}`;
    agent.open.failed(login.id, detail);

    if (classified.kind === 'refused') {
      agent.open.called(login.id, login.fingerprint, { ok: false, error: detail });
      return {
        action: 'refused',
        message: `${ctx.provider} refused login ${login.id} (${classified.reason})`,
      };
    }

    // Only a failure that names a retry time rests the login; nothing else is
    // kept between turns, matching `packages/agent-claude/src/session/logins.ts`.
    const until = classified.retryAt;
    if (until !== undefined) agent.open.rest(login.id, login.fingerprint, until);
    agent.open.called(login.id, login.fingerprint, {
      ok: false,
      error: until === undefined ? detail : `${detail}; back at ${new Date(until).toISOString()}`,
    });

    if (tried?.turn !== turnId) tried = { turn: turnId, ids: new Set() };
    tried.ids.add(login.id);

    // Once visible text or tool calls reached the client, never replay the turn.
    if (hasVisibleOutput) {
      return { action: 'exhausted', message: safe };
    }

    const next = ready().find((one) => !tried!.ids.has(one.id));
    if (next !== undefined) return { action: 'failover', next };

    const back = soonest();
    return {
      action: 'exhausted',
      message: back === undefined ? safe : `${safe}\nNo login this agent names is left to try: ${back}`,
    };
  };

  const answeredLogin = (login: Login | undefined = ctx.login): void => {
    if (login !== undefined) ctx.options.agentLogins?.open.called(login.id, login.fingerprint, { ok: true });
  };

  const envForLogin = (login: Login | undefined): Record<string, string> | undefined => {
    if (ctx.options.env === undefined && login === undefined && ctx.start.env === undefined) return undefined;
    return {
      ...(ctx.options.env ?? {}),
      ...(login?.env ?? {}),
      ...(ctx.start.env ?? {}),
    };
  };

  const authenticateForLogin = (
    login: Login | undefined,
    placed: boolean,
  ): { methodId: string; _meta?: Record<string, unknown> } | undefined => {
    if (login?.authenticate !== undefined) return login.authenticate;
    if (login !== undefined) {
      const presetAuth = ctx.options.presetAuthenticate;
      if (presetAuth !== undefined && presetAuth.fromEnv.some((name) => login.env[name] !== undefined)) {
        return { methodId: presetAuth.methodId };
      }
    }
    return placed ? ctx.options.authenticateInMachine ?? ctx.options.authenticate : ctx.options.authenticate;
  };

  const noteLoginAccount = (account: Account): void => {
    const login = ctx.login;
    /*
     * A session on the daemon user's own sign-in, on this host, of a record
     * that runs its row's own command, reports the account the agent's view
     * shows for the program.
     */
    if (login === undefined && account.status === 'signedIn' && (ctx.options.rowArgs !== undefined || ctx.options.usage !== undefined) && machineAsked(ctx.start) === undefined) {
      const program = rowProgramOf(ctx.options);
      if (program !== undefined) noteAccount(program, { email: account.email, plan: account.planType });
    }
    const agent = ctx.options.agentLogins;
    if (login === undefined || agent === undefined || account.status !== 'signedIn') return;
    if (account.planType === undefined && account.email === undefined) return;
    agent.open.noted(login.id, login.fingerprint, {
      ...(account.planType === undefined ? {} : { account: { subscriptionType: account.planType } }),
      ...(account.email === undefined ? {} : { email: account.email }),
    });
  };

  const noteLoginSnapshots = (snapshots: QuotaSnapshots): void => {
    const login = ctx.login;
    if (login !== undefined) {
      const agent = ctx.options.agentLogins;
      if (agent !== undefined) agent.open.measured(login.id, login.fingerprint, snapshots);
      else noteLoginMeasured(login.id, login.fingerprint, snapshots);
      return;
    }
    // The same sessions as an account: the daemon user's own sign-in, on this
    // host, of a record that runs its row's own command.
    if ((ctx.options.rowArgs === undefined && ctx.options.usage === undefined) || machineAsked(ctx.start) !== undefined) return;
    const program = rowProgramOf(ctx.options);
    if (program !== undefined) noteUsage(program, snapshots, Date.now());
  };

  return {
    login: undefined,
    usesLogins,
    loginFor,
    unready,
    handleLoginFailure,
    answeredLogin,
    envForLogin,
    authenticateForLogin,
    noteLoginAccount,
    noteLoginSnapshots,
  };
}
