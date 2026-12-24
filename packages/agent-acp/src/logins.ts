/**
 * The ACP logins one load of this plugin keeps open, and the ones resting.
 *
 * A login is a connector of the adapter `acp-login`: either a vendor API
 * credential kept in the host's vault (`variable` + `value`) or, for host
 * connectors only, non-secret environment variables (`env`, such as `HOME`,
 * `CODEX_HOME`, or `GEMINI_CLI_HOME`) pointing at an isolated account profile,
 * optionally paired with an ACP `authenticateMethodId` and `preset`.
 *
 * A turn uses them in the order an agent record's `logins` names them, matching
 * `packages/agent-claude/src/logins.ts`: a pre-output 429/quota/5xx or
 * never-arrived connection failure moves to the next ready one (resting the
 * failed login only when it names a retry time), while a refused credential
 * (401/403/auth_required) ends the turn naming the login without failing over.
 */

import { createHash } from 'node:crypto';
import { RequestError } from '@agentclientprotocol/sdk';
import type { AgentView, CallOutcome, Connector, ConnectorAccount, ConnectorOwner, QuotaSnapshots, ViewHandle } from '@ahpd/sdk';
import { isRecord, sameOwnerOrHost, str } from '@ahpd/sdk';
import { noteLoginMeasured, noteLoginPlan } from './facts.js';
import { KEY_VARIABLES, presets as shipped } from './presets.js';
import { AGENT_VIEW, agentDataOf, LOGIN_VIEW, loginDataOf, maskedEmail, type AgentData, type ProgramInput } from './views.js';

/** The adapter whose connectors are ACP logins. */
export const LOGIN_ADAPTER = 'acp-login';

/** One call of a login as its connector notes it; the host stamps the time. */
export type CallNote = Omit<CallOutcome, 'at'>;

/** What a login's account said of its plan, as its connector's view shows it. */
export interface PlanNote {
  /** The windows of its plan limits, or an empty map for an account with none. */
  quotaSnapshots?: QuotaSnapshots;
  /** The plan type and provider. */
  account?: ConnectorAccount;
  /** The account's email, masked: `som****@example.com`. The full email never leaves the host. */
  email?: string;
}

/** How a login failure affects failover. */
export type AcpLoginFailureKind = 'failover' | 'refused';

/** Classification of a failure encountered while running on an ACP login. */
export interface AcpLoginFailure {
  /** `failover` rests the login and tries the next ready one; `refused` fails immediately without failing over. */
  kind: AcpLoginFailureKind;
  /** Short machine-readable reason (`rate_limit`, `server_error`, `auth_required`, `authentication_failed`). */
  reason: string;
  /** Optional epoch ms when the login should return, parsed from retry-after or reset timestamp if present. */
  retryAt?: number;
}

/** One open login: whose it is, the environment it injects, and optional auth/preset wiring. */
export interface OpenLogin {
  owner: ConnectorOwner;
  /** Resolved environment variables merged into the spawned ACP server. */
  env: Record<string, string>;
  /** Vault secret value to redact from logs and failure alerts, when configured via `variable` + `value`. */
  secret?: string;
  /** Optional ACP `authenticate` method id sent after `initialize`. */
  authenticate?: { methodId: string };
  /** Optional shipped preset id for checks and out-of-band usage probes. */
  preset?: string;
  /** Stable fingerprint of the credential config, so stale rests/notes after a connector edit are ignored. */
  fingerprint: string;
}

/** One usable login handed to a session. */
export interface Login {
  id: string;
  env: Record<string, string>;
  secret?: string;
  authenticate?: { methodId: string };
  preset?: string;
  fingerprint: string;
}

/** The logins of one agent, as each of its sessions reads them. */
export interface AgentLogins {
  /** The logins this plugin keeps open, by connector id. */
  open: OpenLogins;
  /** Whose agent it is, read at each turn: a login must belong to this owner or to the host. */
  owner: () => ConnectorOwner;
}

/** One open agent: its view handle and live record. */
interface OpenAgent {
  view: ViewHandle;
  record: AgentView;
}

/** Valid environment variable name. */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** The JSON-RPC code ACP uses for `auth_required` (`-32000`). */
const AUTH_REQUIRED = RequestError.authRequired().code;

/** Patterns identifying an invalid or unauthorized credential (never fail over). */
const REFUSED_PATTERN = /\b(?:401|403|API_KEY_INVALID|UNAUTHENTICATED|PERMISSION_DENIED|invalid[_ ]api[_ ]key|authentication[_ ]failed|unauthorized)\b|API key not valid|sign-in with \S+ failed/iu;

/** Patterns identifying a rate-limit or quota exhaustion failure (fail over). */
const RATE_LIMIT_PATTERN = /\b(?:429|RESOURCE_EXHAUSTED|rate[_ -]?limit(?:ed|s)?|too many requests|quota(?: exceeded| exhausted)?)\b/iu;

/**
 * Patterns identifying an upstream 5xx, overload, or a connection failure where
 * nothing reached the provider (`NEVER_ARRIVED` in `packages/server/src/proxy/listener.ts`).
 *
 * Mid-flight socket errors such as `ECONNRESET` or `ETIMEDOUT` are deliberately
 * excluded because the provider may have already received and run the request.
 */
const SERVER_ERROR_PATTERN = /\b(?:500|502|503|504|529|overloaded|service unavailable|bad gateway|gateway timeout|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT)\b/iu;

/** Explicit ISO-8601 reset or retry timestamp in an error message. */
const ISO_RETRY_PATTERN = /(?:resets?\s+at|retry[- ]after|back\s+at|until)\s*[:=]?\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))/iu;

/** Explicit relative retry delay in seconds, milliseconds, or minutes. */
const RELATIVE_RETRY_PATTERN = /(?:retry[- ]after|try again in|wait)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec(?:onds?)?|m|min(?:utes?)?)?\b/iu;

/** Replace any occurrence of a secret value in a log or alert string with `<secret>`. */
export const redactSecret = (text: string, secret: string | undefined): string =>
  secret === undefined || secret === '' ? text : text.split(secret).join('<secret>');

/** Extract a retry timestamp in epoch ms from a failure message, when one is explicitly stated. */
export const retryAtOf = (text: string, now: number = Date.now()): number | undefined => {
  const iso = ISO_RETRY_PATTERN.exec(text);
  if (iso !== null) {
    const parsed = Date.parse(iso[1] as string);
    if (Number.isFinite(parsed) && parsed > now) return parsed;
  }
  const rel = RELATIVE_RETRY_PATTERN.exec(text);
  if (rel !== null) {
    const amount = Number(rel[1]);
    if (Number.isFinite(amount) && amount > 0) {
      const unit = (rel[2] ?? 's').toLowerCase();
      const ms = unit.startsWith('ms') || unit.startsWith('milli')
        ? amount
        : unit.startsWith('m')
          ? amount * 60_000
          : amount * 1_000;
      return now + Math.round(ms);
    }
  }
  return undefined;
};

/** Read a human-readable string from an error or JSON-RPC RequestError (including `data`). */
const errorTextOf = (why: unknown): string => {
  if (why instanceof RequestError) {
    const detail = why.data === undefined ? '' : typeof why.data === 'string' ? ` ${why.data}` : ` ${JSON.stringify(why.data)}`;
    return `${why.message}${detail}`.trim();
  }
  if (why instanceof Error) return why.message;
  return String(why);
};

/**
 * Classify a failure encountered while opening or prompting on an ACP login.
 *
 * Returns `refused` for credential failures (401/403/`auth_required`, which
 * must never fail over), `failover` for rate limits, quota exhaustion, 5xx,
 * overload, and never-arrived connection failures, and `undefined` for ordinary
 * application errors or ambiguous mid-flight drops (`ECONNRESET`, `ETIMEDOUT`).
 */
export const classifyLoginFailure = (
  why: unknown,
  now: number = Date.now(),
  custom?: (why: unknown) => AcpLoginFailure | undefined,
): AcpLoginFailure | undefined => {
  const override = custom?.(why);
  if (override !== undefined) return override;
  if (why instanceof RequestError && why.code === AUTH_REQUIRED) {
    return { kind: 'refused', reason: 'auth_required' };
  }
  const text = errorTextOf(why);
  if (REFUSED_PATTERN.test(text)) {
    return { kind: 'refused', reason: 'authentication_failed' };
  }
  if (RATE_LIMIT_PATTERN.test(text)) {
    const retryAt = retryAtOf(text, now);
    return { kind: 'failover', reason: 'rate_limit', ...(retryAt === undefined ? {} : { retryAt }) };
  }
  if (SERVER_ERROR_PATTERN.test(text)) {
    const retryAt = retryAtOf(text, now);
    return { kind: 'failover', reason: 'server_error', ...(retryAt === undefined ? {} : { retryAt }) };
  }
  return undefined;
};

/** Deterministic fingerprint of an open login's credentials and wiring. */
const fingerprintOf = (
  env: Record<string, string>,
  authenticate: { methodId: string } | undefined,
  preset: string | undefined,
): string => {
  const sorted = Object.keys(env).sort().map((key) => [key, env[key]]);
  return createHash('sha256')
    .update(JSON.stringify({ env: sorted, authenticate: authenticate ?? null, preset: preset ?? null }))
    .digest('hex');
};

/**
 * Validate and resolve an `acp-login` connector's configuration, enforcing the
 * owner security boundary (non-host owners may only set `KEY_VARIABLES` via
 * `variable` + `value` and never arbitrary `env`).
 */
export const parseLoginConfig = (connector: Connector): OpenLogin => {
  const config = connector.config;
  const variableRaw = config['variable'];
  const valueRaw = config['value'];
  const envRaw = config['env'];
  const authRaw = config['authenticateMethodId'];
  const presetRaw = config['preset'];

  const variable = typeof variableRaw === 'string' && variableRaw.trim() !== '' ? variableRaw.trim() : undefined;
  const value = typeof valueRaw === 'string' && valueRaw !== '' ? valueRaw : undefined;
  if (variableRaw !== undefined && typeof variableRaw !== 'string') {
    throw new Error(`${connector.id}.variable must be a string`);
  }
  if (valueRaw !== undefined && typeof valueRaw !== 'string') {
    throw new Error(`${connector.id}.value must be a string`);
  }
  if (variable !== undefined && !ENV_NAME.test(variable)) {
    throw new Error(`${connector.id}.variable is not a valid environment variable name`);
  }
  if (variable !== undefined && value === undefined) {
    throw new Error(`${connector.id} sets variable ${variable} without a value`);
  }
  if (value !== undefined && variable === undefined) {
    throw new Error(`${connector.id} sets value without naming variable`);
  }

  const extraEnv: Record<string, string> = {};
  if (envRaw !== undefined) {
    if (!isRecord(envRaw)) throw new Error(`${connector.id}.env must be an object of strings`);
    for (const [key, val] of Object.entries(envRaw)) {
      if (!ENV_NAME.test(key)) throw new Error(`${connector.id}.env.${key} is not a valid environment variable name`);
      if (typeof val !== 'string') throw new Error(`${connector.id}.env.${key} must be a string`);
      if (val !== '') extraEnv[key] = val;
    }
  }

  // Match the `acp` engine's `hostOnly` / `keyVariables` security rule:
  // a non-host connector may only supply vendor key variables, never free env
  // variables such as PATH, HOME or LD_PRELOAD.
  if (connector.owner !== 'host') {
    if (Object.keys(extraEnv).length > 0) {
      throw new Error(`${connector.id}: only host connectors may set env on ${LOGIN_ADAPTER}`);
    }
    if (variable !== undefined && !KEY_VARIABLES.includes(variable)) {
      throw new Error(`${connector.id}: ${variable} is host-only on ${LOGIN_ADAPTER}; allowed key variables are: ${KEY_VARIABLES.join(', ')}`);
    }
  }

  const env: Record<string, string> = {
    ...extraEnv,
    ...(variable !== undefined && value !== undefined ? { [variable]: value } : {}),
  };
  if (Object.keys(env).length === 0) {
    throw new Error(`${connector.id} configures neither a credential variable nor env`);
  }

  if (authRaw !== undefined && typeof authRaw !== 'string') {
    throw new Error(`${connector.id}.authenticateMethodId must be a string`);
  }
  const authenticate = typeof authRaw === 'string' && authRaw.trim() !== '' ? { methodId: authRaw.trim() } : undefined;

  if (presetRaw !== undefined && typeof presetRaw !== 'string') {
    throw new Error(`${connector.id}.preset must be a string`);
  }
  const preset = typeof presetRaw === 'string' && presetRaw.trim() !== '' ? presetRaw.trim() : undefined;
  if (preset !== undefined && shipped[preset] === undefined) {
    throw new Error(`${connector.id}.preset names a row this plugin does not ship; the shipped rows are: ${Object.keys(shipped).join(', ')}`);
  }

  return {
    owner: connector.owner,
    env,
    ...(value === undefined ? {} : { secret: value }),
    ...(authenticate === undefined ? {} : { authenticate }),
    ...(preset === undefined ? {} : { preset }),
    fingerprint: fingerprintOf(env, authenticate, preset),
  };
};

/**
 * The logins resting now, and until when.
 *
 * Mirrors `Rests` in `packages/agent-claude/src/logins.ts`: kept in memory per
 * connector id, taking the later time if two failures overlap, with an
 * injectable clock for deterministic tests.
 */
export class Rests {
  private readonly marks = new Map<string, number>();

  /** The clock the rests are read against, in epoch milliseconds. */
  readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** Rest a login until `until`, in epoch milliseconds. */
  mark(id: string, until: number): void {
    const held = this.marks.get(id);
    if (held !== undefined && held >= until) return;
    this.marks.set(id, until);
  }

  /** When a login's rest ends, or nothing for a login that is not resting. */
  until(id: string): number | undefined {
    const held = this.marks.get(id);
    if (held === undefined) return undefined;
    if (held <= this.now()) {
      this.marks.delete(id);
      return undefined;
    }
    return held;
  }

  /** Forget a login's rest. */
  clear(id: string): void {
    this.marks.delete(id);
  }
}

/**
 * The open ACP logins of one load of this plugin, by connector id, and the
 * open agents that draw them.
 */
export class OpenLogins {
  private readonly open = new Map<string, OpenLogin>();

  /** The view handle of each open login, by connector id. */
  private readonly views = new Map<string, ViewHandle>();

  /** The last plan/quota answer of each login, keyed by id and validated by fingerprint. */
  private readonly saids = new Map<string, { fingerprint: string; said: PlanNote }>();

  /** The view handle and live record of each open agent, by agent id. */
  private readonly agents = new Map<string, OpenAgent>();

  /** The rests of the open logins, by connector id. */
  readonly rests: Rests;

  /** What a failure of a login calls, with its id and redacted error text. */
  onFailure: ((id: string, why: string) => void) | undefined;

  /** What a call of a login calls, with its id and outcome for `x-ahpd/connectors/note`. */
  onCall: ((id: string, outcome: CallNote) => void) | undefined;

  /**
   * What one agent record's program is, where the record runs its row's
   * command: the facts its probe read, its sign-in state and its row's reads.
   * Asked each time the agent's data is made, never to read anything.
   */
  programOf: ((record: AgentView) => ProgramInput | undefined) | undefined;

  /**
   * Hear each move of what `programOf` answers, asked once, when the first
   * agent view opens; the function it returns is never called, as a load
   * keeps its views until it goes.
   */
  watchPrograms: ((onChange: () => void) => () => void) | undefined;

  /** Whether `watchPrograms` has been asked. */
  private watching = false;

  constructor(now: () => number = Date.now) {
    this.rests = new Rests(now);
  }

  /** Keep one connector's resolved login and view handle, returning its close callback. */
  opened(connector: Connector, view?: ViewHandle): () => void {
    const parsed = parseLoginConfig(connector);
    this.rests.clear(connector.id);
    this.open.set(connector.id, parsed);
    if (this.saids.get(connector.id)?.fingerprint !== parsed.fingerprint) {
      this.saids.delete(connector.id);
    }
    if (view === undefined) this.views.delete(connector.id);
    else {
      this.views.set(connector.id, view);
      view.showView({ ...LOGIN_VIEW, dataModel: loginDataOf(this.noteOf(connector.id), this.rests.now()) });
    }
    this.refreshAgents();
    return () => {
      this.open.delete(connector.id);
      this.views.delete(connector.id);
      this.refreshAgents();
    };
  }

  /** Keep one agent's view handle and record, and show its view immediately. */
  agentOpened(record: AgentView, view: ViewHandle | undefined): void {
    if (view === undefined) return;
    this.agents.set(record.id, { view, record });
    view.showView({ ...AGENT_VIEW, dataModel: this.agentData(record) });
    if (!this.watching && this.watchPrograms !== undefined) {
      this.watching = true;
      this.watchPrograms(() => { this.programsMoved(); });
    }
  }

  /** One agent's whole data: its program, where it runs its row's command, and its logins. */
  private agentData(record: AgentView): AgentData {
    let program: ProgramInput | undefined;
    try { program = this.programOf?.(record); }
    catch { program = undefined; }
    return agentDataOf(this.agentLogins(record), this.rests.now(), program);
  }

  /** Set every open agent view's whole data again, once a program's facts or sign-in moved. */
  programsMoved(): void {
    for (const agent of this.agents.values()) agent.view.setViewData('/', this.agentData(agent.record));
  }

  /** Update every open agent view after login state changes. */
  private refreshAgents(): void {
    for (const agentId of this.agents.keys()) this.showAgent(agentId);
  }

  /** Set one open agent's logins to what its record names now. */
  private showAgent(id: string): void {
    const agent = this.agents.get(id);
    if (agent === undefined) return;
    agent.view.setViewData('/logins', agentDataOf(this.agentLogins(agent.record), this.rests.now()).logins);
  }

  /** The logins one agent record names now, each with what its account last said. */
  private agentLogins(record: AgentView): { id: string; said?: PlanNote }[] {
    const values = record.config['logins'];
    const out: { id: string; said?: PlanNote }[] = [];
    for (const one of Array.isArray(values) ? values : []) {
      const id = typeof one === 'string' ? one : '';
      if (id === '' || this.usable(id, record.owner) === undefined) continue;
      if (out.some((login) => login.id === id)) continue;
      const said = this.noteOf(id);
      out.push({ id, ...(said === undefined ? {} : { said }) });
    }
    return out;
  }

  /** The open login for `id`, or nothing if not open. */
  held(id: string): OpenLogin | undefined {
    return this.open.get(id);
  }

  /**
   * The usable login an agent of `owner` may run on: the owner's own, or the
   * host's, enforcing `sameOwnerOrHost`.
   */
  usable(id: string, owner: ConnectorOwner): Login | undefined {
    const held = this.open.get(id);
    if (held === undefined) return undefined;
    if (!sameOwnerOrHost(held.owner, owner === 'host' ? undefined : owner)) return undefined;
    return {
      id,
      env: { ...held.env },
      ...(held.secret === undefined ? {} : { secret: held.secret }),
      ...(held.authenticate === undefined ? {} : { authenticate: { ...held.authenticate } }),
      ...(held.preset === undefined ? {} : { preset: held.preset }),
      fingerprint: held.fingerprint,
    };
  }

  /** Rest an open login until `until`, ignoring stale fingerprints after an edit. */
  rest(id: string, fingerprint: string, until: number): void {
    if (this.open.get(id)?.fingerprint === fingerprint) this.rests.mark(id, until);
  }

  /** Report a failure of a login to the host logger. */
  failed(id: string, why: string): void {
    this.onFailure?.(id, why);
  }

  /** Report how one call of an open login went to `x-ahpd/connectors/note`. */
  called(id: string, fingerprint: string, outcome: CallNote): void {
    if (this.open.get(id)?.fingerprint === fingerprint) this.onCall?.(id, outcome);
  }

  /** Record plan/account metadata reported by a session on an open login. */
  noted(id: string, fingerprint: string, said: PlanNote): void {
    if (this.open.get(id)?.fingerprint !== fingerprint) return;
    const kept = this.saids.get(id);
    const prev = kept !== undefined && kept.fingerprint === fingerprint ? kept.said : {};
    const email = said.email === undefined ? prev.email : (maskedEmail(said.email) ?? said.email);
    const account = said.account === undefined ? prev.account : { ...prev.account, ...said.account };
    const quotaSnapshots = said.quotaSnapshots ?? prev.quotaSnapshots;
    const next: PlanNote = {
      ...(quotaSnapshots === undefined ? {} : { quotaSnapshots }),
      ...(account === undefined ? {} : { account }),
      ...(email === undefined ? {} : { email }),
    };
    this.saids.set(id, { fingerprint, said: next });
    noteLoginPlan(id, fingerprint, next);
    this.shown(id);
  }

  /** Record out-of-band quota snapshots measured for an open login. */
  measured(id: string, fingerprint: string, snapshots: QuotaSnapshots): void {
    if (this.open.get(id)?.fingerprint !== fingerprint) return;
    const kept = this.saids.get(id);
    const prev = kept !== undefined && kept.fingerprint === fingerprint ? kept.said : {};
    this.saids.set(id, { fingerprint, said: { ...prev, quotaSnapshots: snapshots } });
    noteLoginMeasured(id, fingerprint, snapshots, this.rests.now());
    this.shown(id);
  }

  /** Current plan note for an open login. */
  private noteOf(id: string): PlanNote | undefined {
    const held = this.open.get(id);
    const kept = this.saids.get(id);
    return held !== undefined && kept !== undefined && kept.fingerprint === held.fingerprint ? kept.said : undefined;
  }

  /** Push updated view data to the login's connector view and every referencing agent view. */
  private shown(id: string): void {
    const now = this.rests.now();
    this.views.get(id)?.setViewData('/', loginDataOf(this.noteOf(id), now));
    for (const [agentId, agent] of this.agents) {
      if (!this.agentLogins(agent.record).some((login) => login.id === id)) continue;
      this.showAgent(agentId);
    }
  }
}

/**
 * Resolve a record's `logins` list into usable open logins in priority order,
 * deduplicated and filtered by owner visibility.
 */
export const loginsOf = (ids: readonly string[] | undefined, logins: AgentLogins | undefined): Login[] => {
  const out: Login[] = [];
  if (logins === undefined || ids === undefined) return out;
  for (const one of ids) {
    const id = str(one);
    if (id === undefined || id === '' || out.some((login) => login.id === id)) continue;
    const found = logins.open.usable(id, logins.owner());
    if (found !== undefined) out.push(found);
  }
  return out;
};
