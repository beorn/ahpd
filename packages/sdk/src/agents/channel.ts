/**
 * `x-ahpd-agents`: the agents made from the engines a host serves.
 *
 * One row for each stored record, keyed by the agent's id, holding the record
 * as it is kept, a `state` and its `alerts`. The state is `ready`, `failed` when
 * the engine could not open it, `invalid` when its config does not fit the
 * engine's schema, `unavailable` when no plugin registers its engine any more
 * or its agent names a program this host cannot find, `paused` when its record
 * says `mode: paused`, or `disabled` when its record says `mode: disabled`.
 * Each alert names one problem a person has to fix: an `env:` or a `secret:` a
 * record is missing, an `open` that failed, a `probe` that did not answer, or a
 * `program` that is not installed. The engines themselves are listed on
 * `x-ahpd-engines`, built in `agents/engines.ts`.
 *
 * The program is asked of the open agent's `missingProgram` each time a row is
 * sent, which is each read, each check and each refresh. While one record's
 * program is missing, the channel asks again every `recheckMs`, and refreshes
 * when one is found, so an install shows without a restart. A record whose
 * program is found is not polled.
 *
 * A row carries `views`, by surface, when the plugin that opened the agent
 * showed one: each a view with its data model, as a plugin's own row carries
 * its page. The views are in memory only, as the alerts are, and a close, a
 * removal or an unloaded plugin takes them away. A change to one value of a
 * view's data is sent as `x-ahpd-agents/viewData` `{ id, surface, path, value }`
 * to each reader of the agent, and the row is not sent again.
 *
 * Where an engine's schema marks a field `secret`, or names an `env` variable
 * in `keyVariables`, the value is a secret. A put moves it to the vault under
 * `agent/<id>/<field>` in the owner's scope and keeps a
 * `{ "$secret": "<name>" }` in the record instead, so a listing, a snapshot, an
 * answer and the log never carry it. A field sent empty keeps the secret the
 * record already had, because a client is never given one to send back. A host
 * record's field may hold `{ "fromEnv": "<NAME>" }` instead, which the host
 * reads from its own environment when it opens the record; a team's or a
 * person's record that names one is refused.
 *
 * A field the engine's schema marks `x-ahpd-connector`, or a list whose items
 * it marks, names connectors by id, as a trigger's field does. A put is refused
 * when one names no connector of the adapter the mark asks for, or one whose
 * owner is neither the record's nor the host. A record a start reads back is
 * not checked: the agents open before the connectors do.
 *
 * Six commands serve an agent. `x-ahpd/agents/put` takes
 * `{ id, engine, owner, name, description?, icon?, tags?, model?, mcpServers?, config }`,
 * checks `config` against the engine's schema, writes the record, calls the
 * engine's `open` with each secret read back, and folds the new agent list into
 * the running host. `mcpServers` names the host's own MCP servers the agent's
 * sessions are offered, and a record without it is offered every one.
 * `x-ahpd/agents/remove` takes `{ id }`, ends the sessions that
 * run on it, takes its secrets out of the vault and takes the record out. Both
 * answer the row a client now holds. `x-ahpd/agents/check` takes `{ id }`,
 * builds the backend again, asks its probe and answers the row with its alerts.
 * `x-ahpd/agents/disable` takes `{ id }` and writes `mode: disabled`, so the
 * record is no longer opened, its sessions are kept, and the row reads
 * `disabled`; the host's `agentOffSessions` says whether its running sessions
 * sleep at once or finish what they run. `x-ahpd/agents/enable` writes
 * `mode: enabled` and opens it again.
 * `x-ahpd/agents/pause` writes `mode: paused`: the record stays open and its
 * sessions and alerts are kept, and the host starts nothing new on it. All
 * three answer the row.
 *
 * A record a person owns may name `delegates`, the plugins allowed to write it.
 * Only the owner writes that list, as itself — a plugin's put never changes it —
 * and every write a plugin makes under it keeps the owner and is said on the
 * host's problem log with both identities. Taking a name out is the whole of
 * revoking it, and the next request is the one refused. A plugin writing a
 * person's record without being listed is refused by name.
 *
 * An edit keeps the agent and its sessions: the view `open` was handed is
 * updated in place, so a running session reads the new record at its next
 * turn. A record's id is unique across every owner, and it is also the agent's
 * `provider`: an engine that opens a backend under another id is refused rather
 * than served under a name no row has, and a put never takes an id the daemon
 * or a plugin already serves. A record of an engine no plugin registers stays on
 * disk and is served as `unavailable`: a disabled plugin keeps its agents. The
 * commands run one at a time, so two puts of one id cannot both find it free.
 *
 * Every row also carries `revision`, the number of writes the record has taken.
 * The host writes it and never a caller, and `put`, `remove` and the three mode
 * commands take an optional `ifRevision` beside their params: the number the
 * caller read. A write whose number disagrees is refused by name, with
 * `staleRevision` and the current row in the error's data, so a form that lost a
 * race redraws from the answer instead of reading again. Omitted is
 * last-writer-wins, which is what every caller written before the count was is;
 * `ifRevision: 0` is "only if the id holds nothing", which is create-or-fail.
 *
 * `x-ahpd/agents/install` takes `{ id }` and runs, once, the line the agent's
 * own `installer` ships for a program it cannot find, then checks the record
 * again. It needs `config:change`, because it runs a vendor's script from the
 * internet on the host, and it is offered only while the program is missing
 * and the agent ships a line; a record's own `install` text is never run. It
 * runs outside the command queue, one at a time for each record.
 *
 * The line runs in a host terminal the caller owns, which only they, the root
 * connection and a holder of `*:*` may see, and which stays once the line
 * exits so what it wrote can be read. While it runs, the row carries
 * `operation: { id: 'install', status: 'running' }`, and the caller is sent
 * `root/progress` under a token of the run's own: "Installing <name>" first,
 * then the line the install last wrote with every secret replaced, and a last
 * frame with `total` whether it worked or not. Each frame names the terminal
 * in `_meta`. A host with no terminals runs the installer's own `run`.
 *
 * `x-ahpd/agents/login` takes `{ id }` and runs, in a host terminal the caller
 * owns, the sign-in the agent's `loginer` names: the program it found, with
 * its shipped row's arguments and never the record's text. It needs
 * `config:change`, because it signs in the daemon's own user for every
 * session of the program, and it is offered while the record is on, its
 * program is found, its row names a login and the host has terminals. The
 * login runs with the terminal's echo off. Its answer comes once the program
 * prints a sign-in link at a host its row allows, exits, or 30 seconds pass:
 * the terminal, the token, the link where one was read, and whether it waits
 * for a code. Its frames are an install's, and name the link in `_meta`.
 * `x-ahpd/agents/loginCode` takes `{ id, code }` from the person who started
 * that login, and nobody else, and types the code and Enter into it. The
 * terminal writes `<secret>` wherever its output holds the code, and the code
 * is never logged, kept or answered. A zero exit drops the `login` alert and
 * checks the agent again; a failure raises it with the last line.
 *
 * Beside the commands, the channel lists the same operations for
 * `x-ahpd/invokeOperation`, and each row carries `operations`, the ids it
 * offers now.
 */

import { INVALID_PARAMS, INTERNAL_ERROR, ownerRefusal, RpcError } from '../rpc.js';
import { connectorRefusal } from '../connectors/fields.js';
import type { ConnectorOwner } from '../types/connectors.js';
import type { OwnerVerb } from '../channels/owners.js';
import {
  AGENT_SECRETS,
  asOwner,
  checkedConfig,
  forgetAll as forgetRecordSecrets,
  heldAgainst,
  moveSecrets as moveRecordSecrets,
  onTeam,
  ownerAllows,
  refuseOwner,
  withoutSecrets,
  resolved as resolvedRecord,
  secretPaths,
  DENIED,
} from '../channels/owners.js';
import { isRecordSlug } from '../resources/records.js';
import { recordsChannel, type RecordsChannel } from '../resources/recordschannel.js';
import { recordViews } from '../plugins/views.js';
import { createHash } from 'node:crypto';
import { prepareProfileHandoff, profileHandoffComplete, profileHandoffKey, stageProfileHandoff } from './profile-handoff.js';
import type { ProfileHandoff } from './profile-handoff.js';
import { alertList, dropOpenAlerts, raiseOpenAlerts } from '../plugins/alerts.js';
import { bag, isRecord, reason } from '../utils/values.js';
import { notInstalled } from '../machines/agents.js';
import { childEnvironment } from '../machines/childenv.js';
import { looksLikeCredentialName } from '../access/vault.js';
import { commandLine, shellOf } from '../machines/terminals.js';
import { ownerKey } from '../host/terminals.js';
import { removeAnsiEscapeCodes } from '../host/shellcommand.js';
import { tagsOf, tagsProblem } from '../utils/tags.js';
import type { Icon } from '@microsoft/agent-host-protocol';
import { hostOperationText, withOperations, type OperationCaller, type OperationChannel } from '../kinds/operations.js';
import type { Agent, AgentInstall, AgentInstaller, AgentLogin, AgentSignIn, AgentSignInState, AgentSignOut, AgentVerifier } from '../types/agent.js';
import { linkAt } from './links.js';
import type { AgentMode, AgentOwner, AgentState, AgentTemplate, ServedEngine } from '../types/agents.js';
import type { HandedAgent } from '../types/computers.js';
import type { OwnedTerminal, OwnedTerminalOptions, ProgressFrame } from '../types/host.js';
import type { ConnectorRef } from '../types/connectors.js';
import type { Operation } from '../types/kinds.js';
import type { PluginMethod, ViewHandle } from '../types/plugin.js';
import type { AlertList } from '../plugins/alerts.js';
import type { RecordCollection, StoredRecord } from '../types/records.js';
import type { Grant, Principal } from '../types/users.js';
import type { Vault } from '../types/vault.js';

/** The channel's scheme, and the domain its commands are named under. */
const SCHEME = 'x-ahpd-agents';
const URI = `${SCHEME}://`;
const DOMAIN = 'x-ahpd/agents';
const PUT = `${DOMAIN}/put`;
const REMOVE = `${DOMAIN}/remove`;
const CHECK = `${DOMAIN}/check`;
const ENABLE = `${DOMAIN}/enable`;
const PAUSE = `${DOMAIN}/pause`;
const DISABLE = `${DOMAIN}/disable`;
const INSTALL = `${DOMAIN}/install`;
const LOGIN = `${DOMAIN}/login`;
const LOGIN_CODE = `${DOMAIN}/loginCode`;
const VERIFY = `${DOMAIN}/verify`;
const LOGOUT = `${DOMAIN}/logout`;

/** The grant an install needs: it runs a vendor's script on the whole host. */
const INSTALL_GRANT = 'config:change' as Grant;

/** How long a probe may take before its agent is called `unreachable`. */
const CHECK_LIMIT_MS = 10_000;

/** The most alerts one agent's row holds, as a plugin's row holds. */
const MAX_ALERTS = 50;

/** How often a record whose program is missing is asked again, by default. */
export const RECHECK_MS = 30_000;

/** How long one install may run before its process tree is ended. */
export const INSTALL_LIMIT_MS = 10 * 60_000;

/** How much of what an install wrote is answered, from its end. */
export const INSTALL_OUTPUT_CHARS = 8000;

/** How long one sign-in may run before its process tree is ended. */
export const LOGIN_LIMIT_MS = 10 * 60_000;

/** How long a sign-in that names a link is waited on to print one before it is answered without. */
const LINK_WAIT_MS = 30_000;

/** The longest code a sign-in is typed: a pasted full address fits. */
const CODE_MAX_CHARS = 8192;

/** The least time between two progress frames of one install that say a new line. */
const PROGRESS_EVERY_MS = 500;

/** How long an install ended at its limit is waited on to say it exited. */
const END_GRACE_MS = 5_000;

/** How a agents channel reads its store, and what it asks the host to take. */
export interface AgentsChannelOptions {
  /** The `agents` collection: one JSON record for each agent. */
  collection: RecordCollection;
  /**
   * The engines the plugins registered, read at each call.
   *
   * Read through a function because the engines are known only after the load,
   * and a channel built before it would hold none.
   */
  engines(): Record<string, ServedEngine>;
  /** The vault a secret is written to, and read back from when an engine opens. */
  vault(): Vault | undefined;
  /**
   * Check one value against an engine's schema, throwing the first finding.
   *
   * Taken as an option rather than imported: the sdk takes no third-party
   * runtime, and the schema checker the daemon uses belongs to the server.
   */
  check(value: unknown, schema: Record<string, unknown>, label: string): void;
  /**
   * Fold these agents into the running host, and answer the ids it now serves.
   *
   * Called with every record's agent after a put or a remove, and by `openAll`
   * at a start. A refusal throws, and the host keeps the list it had.
   */
  refold(agents: Agent[]): Promise<ReadonlySet<string>>;
  /** End every session running on one agent, before its record is removed. */
  endSessionsOf(id: string): Promise<void>;
  /**
   * Told of one agent turned off, before the fold that drops it: the host does
   * with its running sessions what its `agentOffSessions` says. Absent on an
   * embedder that lets them finish.
   */
  turnedOff?(id: string): Promise<void>;
  /**
   * Told of one agent turned on again, from off or from paused, after the
   * fold that serves it: the host keeps awake the sessions a disable had left
   * to sleep after their turns, and runs the messages queued on them. Absent
   * on an embedder that defers no sleep.
   */
  turnedOn?(id: string): Promise<void>;
  /**
   * Ask the host to probe one served agent again and publish its answer: the
   * host's `probeAgain`. Called after a sign-in or an install that ended
   * well, because the check those run builds a backend of its own, and the
   * one the host serves would otherwise keep what it answered before.
   */
  probeAgain?(id: string): void;
  /**
   * What already serves an agent id this store does not hold, if anything.
   *
   * Answers the daemon, or the plugin that brought the agent, so a put can
   * refuse an id before writing a record the fold would then drop. Read only
   * for a record the store does not already hold.
   */
  holderOf?(id: string): string | undefined;
  /**
   * The connectors this host serves, read at each put.
   *
   * A field of an engine's schema marked `x-ahpd-connector` names one of these.
   * Absent on an embedder with no connectors, which checks no such field, as
   * an automations store with none checks no trigger.
   */
  connectors?(): readonly ConnectorRef[];
  /** Where a record that could not be opened is said. */
  onProblem?(message: string): void;
  /**
   * How often, in milliseconds, a record whose program is missing is asked
   * again while one is. `RECHECK_MS` when absent.
   */
  recheckMs?: number;
  /**
   * Open a host terminal one person owns, for an install line: the host's
   * `ownedTerminal`. Absent, or answering nothing, an install runs its
   * installer's own `run` and shows no terminal.
   */
  terminal?(asked: OwnedTerminalOptions): OwnedTerminal | undefined;
  /** Send one `root/progress` frame to who may see `owner`'s terminals: the host's `progress`. */
  progress?(owner: Principal | undefined, frame: ProgressFrame): void;
  /** How long an install in a terminal may run. `INSTALL_LIMIT_MS` when absent. */
  installLimitMs?: number;
  /** How long a sign-in may run. `LOGIN_LIMIT_MS` when absent. */
  loginLimitMs?: number;
  /** How long a sign-in is waited on to print its link before it is answered without. 30 seconds when absent. */
  linkWaitMs?: number;
}

/** The live values one opened record is read through. */
interface OpenView {
  id: string;
  engine: string;
  owner: AgentOwner;
  name: string;
  description: string | undefined;
  icon: Icon | undefined;
  tags: string[];
  model: string | undefined;
  mcpServers: string[] | undefined;
  config: Record<string, unknown>;
}

/** One open agent: what built it, and the view a running session reads. */
interface Opened {
  /**
   * The engine object that built it, kept rather than its name: a plugin reload
   * brings a new object for the same name, and a record left on the old one
   * would keep a backend the unloaded module built.
   */
  engine: ServedEngine;
  /** The values `open` was handed, updated in place on an edit. */
  view: OpenView;
  /** The backend, which a session holds and reads at its next turn. */
  agent: Agent;
  /**
   * What the host asked to hear through the backend's `probeChanged`, called
   * when an edit moves the record: what the backend offers is read from it.
   */
  edits: Set<() => void>;
}

/**
 * The line a sign-in runs: its program by its absolute path and its row's
 * arguments, quoted as the store quotes them for `shell`. On POSIX the
 * terminal's echo is turned off first, so a code typed into it is not written
 * back; Windows has no switch for another program's console.
 */
export const loginLine = (shell: string, login: Pick<AgentLogin, 'program' | 'args'>, platform: string = process.platform): string => {
  const program = commandLine(shell, [login.program, ...login.args]);
  return platform === 'win32' ? program : `stty -echo 2>/dev/null; exec ${program}`;
};

/** One sign-in running on a record. */
interface SigningIn {
  /** Who started it, as an owned terminal names its owner: the one caller who may send its code. */
  owner: string | undefined;
  terminal: OwnedTerminal;
  /** Every value its output must never show; a code sent is added. */
  secrets: string[];
  /** Whether its row says it reads a code. */
  code: boolean;
}

/** An agents channel, the commands beside it, and the agents it has open. */
export interface AgentsChannel {
  /** What `servedRecords` takes. */
  channel: RecordsChannel;
  /** `x-ahpd/agents/put`, `remove`, `check`, `enable`, `pause`, `disable`, `install`, `login` and `loginCode`, by name. */
  methods: Record<string, PluginMethod>;
  /** The `x-ahpd-agents://` side of `x-ahpd/invokeOperation`. */
  operations: OperationChannel;
  /**
   * Every stored record as an agent, without taking a fold.
   *
   * The records not open are opened, and the ones open have their views
   * refreshed from disk; the same backend object is answered for a record that
   * is already open, because a session holds it. A record whose engine is not
   * loaded, or whose secrets could not be read, is left out and said.
   */
  agents(): Promise<Agent[]>;
  /** Open every stored record, fold the list into the host, and refresh the channel. */
  openAll(): Promise<void>;
  /** Send every reader what the agents are now. */
  refresh(): Promise<void>;
  /**
   * The owner of each stored agent, as the last read of the collection found it.
   *
   * An id with no entry is not a record, and so a host agent. What the host
   * reads to decide which agents one caller is told about.
   */
  owners(): ReadonlyMap<string, AgentOwner | undefined>;
  /** The tags of an open agent, read live, so an edit counts from the next record written; empty for any other id. */
  tagsOf(id: string): readonly string[];
  /**
   * The names of the host's `mcpServers` an open agent's sessions are offered,
   * read live, so an edit reaches the next session started.
   *
   * `undefined` for a record that lists none, which is offered every one, and
   * for any id that is not an open record.
   */
  mcpServersOf(id: string): readonly string[] | undefined;
  /**
   * The ids of the stored records whose mode is `disabled`, as the last read
   * of the collection found them.
   *
   * A disabled record is not opened, so it is not in the agents the host folds;
   * this is what the host reads to refuse a new session on it and to leave it
   * out of the root's agent list.
   */
  disabled(): ReadonlySet<string>;
  /**
   * The ids of the stored records whose mode is `paused`, as the last read of
   * the collection found them.
   *
   * A paused record is opened and folded, so the host holds its agent and its
   * sessions keep their history; this is what the host reads to refuse a new
   * session on it, to leave it out of the root's agent list, and to answer its
   * refusals with the paused sentence.
   */
  paused(): ReadonlySet<string>;
  /**
   * The plugin and the record one open agent runs on inside a machine.
   *
   * Nothing for an id that is not an open record.
   */
  handed(id: string): Promise<HandedAgent | undefined>;
}

export function agentsChannel(options: AgentsChannelOptions): AgentsChannel {
  /**
   * The owner of each stored agent, as the last read of the collection found
   * it.
   *
   * A read builds the next map and swaps it in rather than clearing this one:
   * a caller holding the map it was given keeps what it read, instead of
   * watching an id no record holds yet fall through to the host's rule.
   */
  let owners = new Map<string, AgentOwner | undefined>();
  /**
   * The ids whose stored record says `mode: disabled`.
   *
   * Built by the same read as `owners` and swapped in whole, for the same
   * reason: a caller holding the set it was given keeps what it read.
   */
  let disabledIds = new Set<string>();
  /**
   * The ids whose stored record says `mode: paused`.
   *
   * Built beside `disabledIds`, from the same read.
   */
  let pausedIds = new Set<string>();
  /** The ids a read found on again after they were off or paused, until the fold that serves them tells the host. */
  const onAgain = new Set<string>();
  const profileOf = (config: Record<string, unknown>): { key: string; path: string } | undefined => {
    const env = bag(config.env);
    for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR']) {
      const path = env[key];
      if (typeof path === 'string' && path !== '') return { key, path };
    }
    return undefined;
  };

  const profileLabel = (profile: { key: string; path: string }): string =>
    `${profile.key} ${JSON.stringify(profile.path.split(/[\\/]/).filter(Boolean).at(-1) ?? '/')}`;

  const fingerprint = (profile: { key: string; path: string }): string =>
    createHash('sha256').update(JSON.stringify([profile.key, profile.path])).digest('hex');

  type HandoffMarker = ProfileHandoff & { fingerprint: string; replace: boolean };
  const handoffOf = (value: unknown): HandoffMarker | undefined => {
    if (!isRecord(value) || typeof value.id !== 'string' || value.id === '' || !Array.isArray(value.sessions)) return undefined;
    if (typeof value.fingerprint !== 'string' || !/^[0-9a-f]{64}$/u.test(value.fingerprint)) return undefined;
    if (!value.sessions.every((uri): uri is string => typeof uri === 'string' && uri !== '')) return undefined;
    if (new Set(value.sessions).size !== value.sessions.length) return undefined;
    return { id: value.id, sessions: value.sessions as string[], fingerprint: value.fingerprint, replace: value.replace !== false };
  };

  const handoffKey = (handoff: HandoffMarker): string => `${handoff.id}:${handoff.fingerprint}`;
  const enabledHandoffs = new Map<string, string>();
  const recoveringHandoffs = new Map<string, HandoffMarker>();
  const pausing = new Set<string>();
  const modeFor = (record: StoredRecord): AgentMode => {
    const mode = modeOf(record);
    if (mode !== 'enabled' || record.engine !== 'acp' || record.profileHandoff === undefined) return mode;
    const handoff = handoffOf(record.profileHandoff);
    return handoff !== undefined && enabledHandoffs.get(record.id) === handoffKey(handoff) ? 'enabled' : 'paused';
  };

  /** Fixed host refusal reasons safe to surface directly in RPC checkpoint errors. */
  const SAFE_CHECKPOINT_REFUSALS = new Set([
    'The session store cannot keep a profile handoff',
    'A current chat has no matching resumable backend',
    'A retained chat has no matching resumable backend',
    'A retained queue has no recorded chat',
    'Steering remains pending',
    'The host cannot verify a pending input sender',
    'The pending input is not a message',
  ]);

  const handoffComplete = (id: string, handoff: ProfileHandoff): boolean => {
    const serving = open.get(id);
    const check = serving === undefined ? undefined : profileHandoffComplete.get(profileHandoffKey(serving.agent));
    return check?.(handoff) === true;
  };

  const failedHandoff = (
    id: string,
    stage: string,
    state: AgentState,
    profile?: string,
    detail?: string,
  ): RpcError => new RpcError(
    INTERNAL_ERROR,
    detail === undefined
      ? `${id} remains ${state}: account handoff failed during ${stage}`
      : `${id} remains ${state}: ${detail}`,
    { reason: 'ACCOUNT_HANDOFF_FAILED', stage, state, ...(profile === undefined ? {} : { profile }) },
  );

  const stageHandoff = async (
    id: string,
    profile: { key: string; path: string },
    replace: boolean,
    state: AgentState,
  ) => {
    const label = profileLabel(profile);
    const serving = open.get(id);
    if (serving === undefined) {
      problem(`${id}: account handoff hook unavailable during checkpoint (record is not open on this host)`);
      throw failedHandoff(id, 'checkpoint', state, label, 'account handoff hook unavailable during checkpoint (record is not open on this host)');
    }
    const stage = stageProfileHandoff.get(profileHandoffKey(serving.agent));
    if (stage === undefined) {
      problem(`${id}: account handoff hook unavailable during checkpoint (host registered no handoff hook for this agent)`);
      throw failedHandoff(id, 'checkpoint', state, label, 'account handoff hook unavailable during checkpoint (host registered no handoff hook for this agent)');
    }
    try {
      return { ...await stage(), fingerprint: fingerprint(profile), replace };
    } catch (error) {
      const safe = error instanceof Error && SAFE_CHECKPOINT_REFUSALS.has(error.message)
        ? `account handoff failed during checkpoint: ${error.message}`
        : 'account handoff failed during checkpoint (unexpected error)';
      problem(`${id}: ${safe}`);
      throw failedHandoff(id, 'checkpoint', state, label, safe);
    }
  };
  /**
   * The ids a removal is taking out right now.
   *
   * A record is taken out of the store before the fold that drops it, and the
   * owner entry is kept until that fold is taken, so a caller that reads the
   * map between the two sees an id the store no longer holds. The marker is
   * what keeps it closed in that window: `ownersFor` answers it as a record
   * whose owner nobody can read, which every caller, its owner included, is
   * refused. It is cleared once the fold is taken, and stays when the fold
   * fails.
   */
  const removing = new Set<string>();
  /**
   * The owners map as the host reads it, with the removals in flight closed.
   *
   * An id being removed is answered with an entry that names no owner, so
   * `ownershipOf` reads it as a record nobody may use rather than as an id no
   * record holds - which is a host agent, and open to anyone who may start a
   * session at all.
   */
  const ownersFor = (): ReadonlyMap<string, AgentOwner | undefined> => {
    if (removing.size === 0) return owners;
    const shown = new Map(owners);
    for (const id of removing) shown.set(id, undefined);
    return shown;
  };
  /** The open agents, by id. An id in the map has a backend a session can hold. */
  const open = new Map<string, Opened>();
  /** What the host knows of each agent's alerts, by id, in memory only. */
  const alerts = new Map<string, AlertList>();
  /** The ids whose open failed, which a record reads `failed` for. */
  const openFailures = new Set<string>();
  /**
   * The ids whose open agent names a program this host cannot find, with the
   * sentence their `program` alert says. A record reads `unavailable` while
   * its id is here.
   */
  const missing = new Map<string, string>();
  /** The ids an install is running for, so a second request is refused rather than run beside it. */
  const installing = new Set<string>();
  /**
   * The terminal of each record's last install, kept so what it wrote can be
   * read, until the next install of the record or its removal.
   */
  const installTerminals = new Map<string, OwnedTerminal>();
  /** The sign-ins running, by record id: one at a time for each record. */
  const signingIn = new Map<string, SigningIn>();
  /** The ids a sign-out is running for, so a second request is refused rather than run beside it. */
  const loggingOut = new Set<string>();
  /**
   * The terminal of each record's last sign-in, kept so what it wrote can be
   * read, until the next sign-in of the record or its removal.
   */
  const loginTerminals = new Map<string, OwnedTerminal>();
  /**
   * The sentence each record's `verify` alert says, by id, while its agent's
   * program says its account waits on a verification. Never the link.
   */
  const verifying = new Map<string, string>();
  /** The timer that asks the missing records again, running while any is. */
  let recheck: ReturnType<typeof setInterval> | undefined;
  /**
   * The ids the host serves, as of the last fold.
   *
   * Absent until the first fold, so a channel that has not folded yet trusts
   * the engine and the schema rather than calling every record invalid.
   */
  let served: ReadonlySet<string> | undefined;

  const problem = (message: string): void => { options.onProblem?.(`${SCHEME}: ${message}`); };

  /** The ids whose stored `mcpServers` was already said to be unreadable. */
  const badServersSaid = new Set<string>();

  /** The alert list of one record, made on the first alert it raises. */
  const alertsOf = (id: string): AlertList => {
    let list = alerts.get(id);
    if (list === undefined) {
      list = alertList(MAX_ALERTS);
      alerts.set(id, list);
    }
    return list;
  };

  /** Drop a record's list once it holds nothing. */
  const settle = (id: string): void => {
    if (alerts.get(id)?.list().length === 0) alerts.delete(id);
  };

  /** Raise a record's open alerts in place of the last open's: one per gap it is missing, or one `open`. */
  const raiseOpen = (id: string, error: unknown): void => {
    raiseOpenAlerts(alertsOf(id), error, 'the record could not be opened');
  };

  /** Clear what an open that worked leaves: the `open` alert and every gap alert. */
  const clearOpen = (id: string): void => {
    openFailures.delete(id);
    const list = alerts.get(id);
    if (list === undefined) return;
    dropOpenAlerts(list);
    settle(id);
  };

  /** Raise or clear the `probe` alert of one agent. */
  const noteProbe = (id: string, result: 'ok' | 'unreachable' | 'failed', message?: string): void => {
    const list = alerts.get(id);
    if (result === 'ok') {
      list?.drop('probe');
      settle(id);
      return;
    }
    alertsOf(id).add({
      level: 'warning',
      text: message ?? (result === 'unreachable' ? 'the probe did not answer in time' : 'the probe failed'),
      ref: 'probe',
    });
  };

  /**
   * The program one agent cannot find, with the sentence for it, or nothing.
   *
   * An agent that throws when asked, as one whose record no longer reads may,
   * is said once by its own open and is not called missing here.
   */
  const askProgram = (agent: Agent | undefined): string | undefined => {
    if (agent === undefined) return undefined;
    try {
      const program = agent.missingProgram?.();
      if (program === undefined || program === '') return undefined;
      return notInstalled(program, agent.installHint?.());
    } catch {
      return undefined;
    }
  };

  /** The installer one open agent ships, while its program is missing; nothing when it throws. */
  const installerOf = (id: string): AgentInstaller | undefined => {
    if (!missing.has(id)) return undefined;
    try { return open.get(id)?.agent.installer?.(); }
    catch { return undefined; }
  };

  /** The sign-in one open agent's row names, while its program is found; nothing when it throws. */
  const loginerOf = (id: string): AgentLogin | undefined => {
    if (missing.has(id)) return undefined;
    try { return open.get(id)?.agent.loginer?.(); }
    catch { return undefined; }
  };

  /** The verification one open agent's row names, while its program is found; nothing when it throws. */
  const verifierOf = (id: string): AgentVerifier | undefined => {
    if (missing.has(id)) return undefined;
    try { return open.get(id)?.agent.verifier?.(); }
    catch { return undefined; }
  };

  /** Where the sign-in of one open agent's row stands, and a way to note it, while it names a login; nothing when it throws. */
  const signInHookOf = (id: string): AgentSignIn | undefined => {
    if (loginerOf(id) === undefined) return undefined;
    try { return open.get(id)?.agent.signIn?.(); }
    catch { return undefined; }
  };

  /** The sign-out one open agent's program takes, while its program is found; nothing when it throws. */
  const signOutHookOf = (id: string): AgentSignOut | undefined => {
    if (missing.has(id)) return undefined;
    try { return open.get(id)?.agent.signOut?.(); }
    catch { return undefined; }
  };

  /**
   * Where one record's sign-in stands, as its row says it: `verify` while
   * its `verify` alert stands, and otherwise its agent's word, for a record
   * whose row names a login. Nothing for any other record, or while nothing is
   * known. Asked after `verificationOf`, which keeps `verifying` current, so
   * the row's `signIn` and its `verify` operation stay one fact.
   */
  const signInOf = (record: StoredRecord): AgentSignInState | undefined => {
    if (loginerOf(record.id) === undefined) return undefined;
    if (verifying.has(record.id)) return 'verify';
    const state = signInHookOf(record.id)?.state;
    return state === 'verify' ? undefined : state;
  };

  /** Note what a sign-in of one record found, on its agent; an agent that cannot be told is left as it is. */
  const noteSignIn = (id: string, state: 'required' | 'ready'): void => {
    try { signInHookOf(id)?.note(state); }
    catch (error) { problem(`${id}'s sign-in state could not be noted: ${reason(error)}`); }
  };

  /**
   * Ask one record's open agent whether its account waits on a verification,
   * and raise or drop the `verify` alert. The alert names the `verify`
   * operation and never the link, because the row goes to every reader of
   * the agent and the link only to who may run that operation. It is raised
   * again only when its sentence moves, so a read does not restamp it.
   */
  const verificationOf = (record: StoredRecord): void => {
    const sentence = modeOf(record) === 'disabled' ? undefined : verifierOf(record.id)?.pending;
    if (sentence === undefined || sentence === '') {
      if (!verifying.delete(record.id)) return;
      if (alerts.get(record.id)?.drop('verify') === true) settle(record.id);
      return;
    }
    if (verifying.get(record.id) === sentence) return;
    verifying.set(record.id, sentence);
    alertsOf(record.id).add({ level: 'warning', text: sentence, ref: 'verify', operation: 'verify' });
  };

  /** Forget one id's program, and its alert. */
  const forgetProgram = (id: string): void => {
    missing.delete(id);
    const list = alerts.get(id);
    if (list?.drop('program') === true) settle(id);
    pace();
  };

  /**
   * Ask one record's open agent for its program, and raise or drop the
   * `program` alert. The alert is raised again only when its sentence moves,
   * so a read does not restamp it.
   */
  const programOf = (record: StoredRecord): void => {
    const sentence = modeOf(record) === 'disabled' ? undefined : askProgram(open.get(record.id)?.agent);
    if (sentence === undefined) {
      if (missing.has(record.id) || alerts.get(record.id) !== undefined) forgetProgram(record.id);
      return;
    }
    if (missing.get(record.id) !== sentence) {
      missing.set(record.id, sentence);
      alertsOf(record.id).add({ level: 'error', text: sentence, ref: 'program' });
    }
    pace();
  };

  /**
   * Run the timer while a record is missing its program, and stop it when
   * none is. Each tick asks only those records, and refreshes the channel when
   * one is found or no longer open, which sends every row again.
   */
  const pace = (): void => {
    if (missing.size === 0) {
      if (recheck !== undefined) clearInterval(recheck);
      recheck = undefined;
      return;
    }
    if (recheck !== undefined) return;
    recheck = setInterval(() => {
      const found = [...missing.keys()].some((id) => askProgram(open.get(id)?.agent) === undefined);
      if (found) void channel.refresh().catch(() => {});
    }, options.recheckMs ?? RECHECK_MS);
    recheck.unref?.();
  };

  /**
   * What each open agent shows, by id and surface.
   *
   * A whole view sends the row again; one value of its data goes to the
   * agent's readers alone, and the last row sent takes the same change.
   */
  const views = recordViews({
    problem,
    changed: () => { void channel.refresh().catch(() => {}); },
    data: (id, surface, path, value) => {
      void channel.notify(id, { type: `${SCHEME}/viewData`, surface, path, value }, (record) => ({ ...record, views: views.of(id) ?? {} }));
    },
  });

  /** The config a stored record holds, as an object. */
  const configOf = (record: StoredRecord): Record<string, unknown> => bag(record.config);

  /** The engine a stored record names, when this host serves one. */
  const engineOf = (record: StoredRecord): ServedEngine | undefined => options.engines()[String(record.engine)];

  /**
   * The fields an engine keeps secret in a put: its vault values at any
   * depth, in what is sent and what was kept, and its `keyVariables`.
   */
  const secretFields = (engine: ServedEngine, config: Record<string, unknown>, kept: Record<string, unknown>): string[] => {
    const fields = new Set(secretPaths(engine.schema, kept, config));
    for (const variable of engine.keyVariables ?? []) fields.add(`env.${variable}`);
    return [...fields];
  };

  /** Whether a stored config is still one the engine's schema describes. */
  const fits = (config: Record<string, unknown>, schema: Record<string, unknown>): boolean => {
    try {
      options.check(heldAgainst(config, AGENT_SECRETS), schema, 'config');
      return true;
    } catch {
      return false;
    }
  };

  /** The mode a stored record names; a record that names none is enabled. */
  const modeOf = (record: StoredRecord): AgentMode =>
    record.mode === 'paused' || record.mode === 'disabled' ? record.mode : 'enabled';

  /**
   * The ids of the operations one record offers now, in the list's own order.
   *
   * A record is turned on unless it is on, paused only while it is on, and
   * turned off unless it is already off. Check is for a record the host serves,
   * and Remove is on every record.
   */
  const offersOn = (mode: AgentMode): string[] => {
    const ids: string[] = [];
    if (mode !== 'enabled') ids.push('enable');
    if (mode === 'enabled') ids.push('pause');
    if (mode !== 'disabled') ids.push('disable');
    if (mode === 'enabled') ids.push('check');
    ids.push('remove');
    return ids;
  };

  /**
   * The ids the operations one record offers now: what its mode offers,
   * `install` while it is on, its program is missing and its agent ships a
   * line, `login` while it is on, its program is found, its row names a login
   * and the host has terminals, `loginCode` while a sign-in of it reads a
   * code, `verify` while its `verify` alert stands, which on a record whose
   * row names a login is while its `signIn` is `verify`, and `logout` while
   * its program takes a sign-out and its `signIn` is `ready` or `verify`.
   * Asked after `programOf` and `verificationOf`, which keep `missing` and
   * `verifying` current.
   */
  const offersOf = (record: StoredRecord): string[] => {
    // `modeFor`, not `modeOf`: a record waiting on a profile handoff reads as
    // paused, and offers the same operations its row's `state` says it is in.
    const mode = modeFor(record);
    const ids = offersOn(mode);
    if (mode === 'enabled' && installerOf(record.id) !== undefined) ids.splice(ids.indexOf('remove'), 0, 'install');
    if (mode === 'enabled' && options.terminal !== undefined && loginerOf(record.id) !== undefined) ids.splice(ids.indexOf('remove'), 0, 'login');
    if (signingIn.get(record.id)?.code === true) ids.splice(ids.indexOf('remove'), 0, 'loginCode');
    const verifies = verifying.has(record.id) && (loginerOf(record.id) === undefined || signInOf(record) === 'verify');
    if (mode === 'enabled' && verifies) ids.splice(ids.indexOf('remove'), 0, 'verify');
    const state = signInOf(record);
    if (mode === 'enabled' && signOutHookOf(record.id) !== undefined && (state === 'ready' || state === 'verify')) {
      ids.splice(ids.indexOf('remove'), 0, 'logout');
    }
    return ids;
  };

  /** The state a stored record is in now. */
  const stateOf = (record: StoredRecord): AgentState => {
    const mode = modeFor(record);
    // A record that is off is not opened or checked: that it is off is the one
    // thing its row says, whatever its engine or its config would say.
    if (mode === 'disabled') return 'disabled';
    // A paused record is opened, probed and shown like one that is on, so its
    // row keeps its alerts and says `paused` rather than what the open says.
    if (mode === 'paused') return 'paused';
    const engine = engineOf(record);
    if (engine === undefined) return 'unavailable';
    if (!fits(configOf(record), engine.schema)) return 'invalid';
    if (openFailures.has(record.id)) return 'failed';
    if (served !== undefined && !served.has(record.id)) return 'invalid';
    if (missing.has(record.id)) return 'unavailable';
    return 'ready';
  };

  /** The template a record was made from: the engine's answer, else the one whose `command` is the record's. */
  const templateOf = (record: StoredRecord, engine: ServedEngine): AgentTemplate | undefined => {
    const templates = engine.templates ?? [];
    const config = configOf(record);
    if (engine.templateOf !== undefined) return engine.templateOf({ id: record.id, config }, templates);
    const command = config['command'];
    if (typeof command !== 'string') return undefined;
    return templates.find((one) => one.config?.['command'] === command);
  };

  /**
   * A record's own icon, unless it names a host mark.
   *
   * `mark:<name>` is a name the host resolves into a `data:` icon when it loads
   * a template, so a client reads the resolved icons and never the name. A
   * record made from a template by a client that copied the template's `icon`
   * holds the name, which no client can draw: it is read as no icon of its own,
   * so the record shows its template's icons instead.
   */
  const ownIconOf = (record: StoredRecord): Icon | undefined => {
    if (!isRecord(record.icon)) return undefined;
    const src = record.icon['src'];
    if (typeof src === 'string' && /^mark:/i.test(src)) return undefined;
    return record.icon as unknown as Icon;
  };

  /** The icons a client draws for a record: its own, else its template's. */
  const iconsOf = (record: StoredRecord): Icon[] => {
    const own = ownIconOf(record);
    if (own !== undefined) return [own];
    const engine = engineOf(record);
    if (engine === undefined) return [];
    return templateOf(record, engine)?.icons ?? [];
  };

  /**
   * The conversation a record runs, as its engine reads it off the stored record.
   *
   * The engine is handed the record as kept, never what the vault holds, so a
   * vaulted value is a reference and a listing still carries no secret
   * (hh #43361). Its answer is spread over the record, so it is what the row says.
   */
  const sessionOf = (record: StoredRecord): { key: string; uri: string } | undefined => {
    const engine = engineOf(record);
    if (engine?.publishedSessionOf === undefined) return undefined;
    try {
      const session = engine.publishedSessionOf({ id: record.id, config: configOf(record) });
      return session !== undefined && typeof session.key === 'string' && typeof session.uri === 'string' && session.uri !== ''
        ? { key: session.key, uri: session.uri }
        : undefined;
    } catch (error) {
      problem(`${record.id}: its engine could not say which conversation it runs: ${reason(error)}`);
      return undefined;
    }
  };

  /** One stored record as a client is shown it: its record, its state, its operations and its alerts where it has some. */
  const row = (record: StoredRecord): Record<string, unknown> => {
    programOf(record);
    verificationOf(record);
    const held = alerts.get(record.id)?.list() ?? [];
    const icons = iconsOf(record);
    const shows = views.of(record.id);
    const session = sessionOf(record);
    const signIn = signInOf(record);
    const out: Record<string, unknown> = {
      ...record,
      ...(session === undefined ? {} : { session }),
      // A row always says which write it is, even one read from a file written
      // before the host counted: 0 is "no write yet" and the first edit is 1.
      revision: revisionOf(record),
      state: stateOf(record),
      // Where its sign-in stands, on a record whose row names a login, once anything is known.
      ...(signIn === undefined ? {} : { signIn }),
      operations: offersOf(record),
      // The call running on it, as a list's row says one.
      ...(installing.has(record.id)
        ? { operation: { id: 'install', status: 'running' } }
        : signingIn.has(record.id) ? { operation: { id: 'login', status: 'running' } } : {}),
      ...(icons.length === 0 ? {} : { icons }),
      ...(shows === undefined ? {} : { views: shows }),
      ...(held.length === 0 ? {} : { alerts: held }),
    };
    // The stored `icon` is sent as it is, except a host mark: the name is not an icon a client can draw.
    if (isRecord(record.icon) && ownIconOf(record) === undefined) delete out['icon'];
    return out;
  };

  /**
   * The server names a stored record lists, or `undefined` when it lists none.
   *
   * A put refuses anything but a list of names, so a value of another shape was
   * written by hand: it is read as no server at all, and the record is said
   * once, because a record that offers nothing says why. A record that lists no
   * `mcpServers` is offered every server, which is what `undefined` answers.
   */
  const serverNamesOf = (record: StoredRecord): string[] | undefined => {
    const value = record.mcpServers;
    if (value === undefined) return undefined;
    const bad = !Array.isArray(value) || value.some((one) => typeof one !== 'string' || one === '');
    if (bad) {
      if (!badServersSaid.has(record.id)) {
        badServersSaid.add(record.id);
        problem(`${record.id} has an mcpServers value that is not a list of names, so it is offered no server`);
      }
      return [];
    }
    return value as string[];
  };

  /**
   * How many writes a record has taken.
   *
   * The host's to count and nobody else's, because a client that could set it
   * could make a stale write look current. A record written before the host
   * counted reads as 0, so the first edit it takes is 1.
   */
  const revisionOf = (record: StoredRecord | undefined): number =>
    record !== undefined && typeof record.revision === 'number' && Number.isSafeInteger(record.revision) && record.revision >= 0
      ? record.revision
      : 0;

  /**
   * The version a write says it read, checked as a whole number of writes.
   *
   * `0` is the one number that can be right about a record that is not there,
   * which is what makes a create-or-fail form expressible without a second
   * command.
   */
  const ifRevisionOf = (command: string, params: Record<string, unknown>): number | undefined => {
    const held = params.ifRevision;
    if (held === undefined) return undefined;
    if (typeof held !== 'number' || !Number.isSafeInteger(held) || held < 0) {
      throw new RpcError(INVALID_PARAMS, `${command} takes ifRevision as a whole number of writes, and ${JSON.stringify(held)} is not one`);
    }
    return held;
  };

  /**
   * Refuse a write whose version is not the record's, in words that name both.
   *
   * The row goes back with the refusal, so a form that was editing an agent
   * somebody else changed draws again from the answer rather than reading a
   * second time. A record that is not there is refused as not there, and says
   * so with the same field, so a client branches on one value and not two: a
   * `staleRevision` of 0 means nothing holds the id, and anything else comes
   * with the current row beside it.
   */
  const refuseStale = (id: string, ifRevision: number, before: StoredRecord | undefined): void => {
    const now = revisionOf(before);
    if (now === ifRevision) return;
    if (before === undefined) {
      throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}, so it is not at revision ${ifRevision}`, { staleRevision: 0 });
    }
    throw new RpcError(INVALID_PARAMS, `${id} is at revision ${now}, not ${ifRevision}: re-read the agent and try again`, { staleRevision: now, row: row(before) });
  };

  /** The values a record is read through, before any secret is read back. */
  const blankView = (record: StoredRecord, owner: AgentOwner): OpenView => ({
    id: record.id,
    engine: String(record.engine),
    owner,
    name: typeof record.name === 'string' ? record.name : record.id,
    description: typeof record.description === 'string' ? record.description : undefined,
    icon: ownIconOf(record),
    tags: tagsOf(record.tags),
    model: typeof record.model === 'string' ? record.model : undefined,
    mcpServers: serverNamesOf(record),
    config: {},
  });

  /**
   * Put one record's values on one view.
   *
   * The view is the same object `open` was handed, so a running session reads
   * an edit at its next turn: `open` is not called again, and the backend a
   * session holds is not swapped.
   */
  const fill = (view: OpenView, record: StoredRecord, owner: AgentOwner, config: Record<string, unknown>): void => {
    view.id = record.id;
    view.engine = String(record.engine);
    view.owner = owner;
    view.name = typeof record.name === 'string' ? record.name : record.id;
    view.description = typeof record.description === 'string' ? record.description : undefined;
    view.icon = ownIconOf(record);
    view.tags = tagsOf(record.tags);
    view.model = typeof record.model === 'string' ? record.model : undefined;
    view.mcpServers = serverNamesOf(record);
    view.config = config;
  };

  /**
   * Build one record's backend, with each secret read back from the vault.
   *
   * The agent is named by its record: the fold and the served set key on
   * `provider`, while a client names a record by its id, so a backend under
   * another id is refused here rather than served under an id no row has.
   */
  const opened = async (record: StoredRecord, owner: AgentOwner, engine: ServedEngine, handle?: ViewHandle): Promise<Opened> => {
    const config = await resolvedRecord(configOf(record), owner, options.vault(), AGENT_SECRETS);
    const view = blankView(record, owner);
    fill(view, record, owner, config);
    const agent = engine.open(view, handle);
    if (agent.provider !== record.id) {
      throw new Error(`${engine.name} opened ${record.id} as ${agent.provider}, and an agent is served by the id of its record`);
    }
    /*
     * An edit keeps this backend, so the host would never ask it again what it
     * offers. Its `probeChanged` also hears each edit, beside whatever the
     * engine's own watch hears.
     */
    const edits = new Set<() => void>();
    const own = agent.probeChanged?.bind(agent);
    agent.probeChanged = (onChange) => {
      edits.add(onChange);
      // The backend's own notice also sends the rows again, since a row asks the agent what it shows: its verification.
      const stop = own?.(() => {
        onChange();
        void channel.refresh().catch(() => {});
      });
      return () => {
        edits.delete(onChange);
        stop?.();
      };
    };
    return { engine, view, agent, edits };
  };

  /**
   * Build one record's backend with a view handle of its own.
   *
   * The views are kept only when the engine opened the record, so a backend
   * that failed shows nothing.
   */
  const openRecord = async (record: StoredRecord, owner: AgentOwner, engine: ServedEngine): Promise<Opened> => {
    const handle = views.open({
      id: record.id,
      from: engine.name,
      by: engine.by,
      surfaces: (engine.capabilities ?? []).filter((one) => one.type === 'view').map((one) => one.name),
      methods: engine.methods ?? {},
    });
    try {
      return await opened(record, owner, engine, handle);
    } catch (error) {
      views.drop(record.id);
      throw error;
    }
  };

  /**
   * The plugin of one open record's engine, and the record twice: as its
   * engine opened it, each secret read back, and as it is stored with each
   * secret field left out.
   */
  const handed = async (id: string): Promise<HandedAgent | undefined> => {
    const entry = open.get(id);
    const stored = entry === undefined ? undefined : await options.collection.get(id);
    if (entry === undefined || stored === undefined) return undefined;
    const { view } = entry;
    const shown = {
      id: view.id,
      engine: view.engine,
      owner: view.owner,
      name: view.name,
      ...(view.description === undefined ? {} : { description: view.description }),
      ...(view.icon === undefined ? {} : { icon: view.icon }),
      ...(view.tags.length === 0 ? {} : { tags: [...view.tags] }),
      ...(view.model === undefined ? {} : { model: view.model }),
    };
    return {
      plugin: entry.engine.spec ?? entry.engine.by,
      record: {
        whole: { ...shown, config: { ...view.config } },
        bare: { ...shown, config: withoutSecrets(configOf(stored), AGENT_SECRETS) },
      },
    };
  };

  /** The agent records the store holds, and the owner each names. */
  const stored = async (): Promise<StoredRecord[]> => {
    const records = await options.collection.list();
    /*
     * A record is in the map even where its owner cannot be read: the entry
     * with `undefined` is what tells an id a record holds, which nobody may
     * use, from an id no record holds, which is the host's own agent.
     */
    const read = new Map<string, AgentOwner | undefined>();
    const off = new Set<string>();
    const paused = new Set<string>();
    for (const one of records) {
      read.set(one.id, asOwner(one.owner));
      const mode = modeFor(one);
      if (mode === 'disabled') off.add(one.id);
      if (mode === 'paused') paused.add(one.id);
      if (mode === 'paused' && modeOf(one) === 'enabled') {
        const handoff = handoffOf(one.profileHandoff);
        if (handoff !== undefined) recoveringHandoffs.set(one.id, handoff);
      } else {
        recoveringHandoffs.delete(one.id);
      }
    }
    owners = read;
    disabledIds = off;
    pausedIds = paused;
    return records;
  };

  /**
   * Every stored record as an agent, opening what is not open and refreshing
   * the views of what is.
   *
   * A record already open keeps its backend object, which is what a running
   * session holds: only the view is updated, so an edit reaches the next turn.
   */
  const sync = async (): Promise<Agent[]> => {
    const before = new Map(open);
    // The ids that were off or paused before this read, so one on again is seen.
    const wasOff = disabledIds;
    const wasPaused = pausedIds;
    const records = await stored();
    const engines = options.engines();
    const agents: Agent[] = [];
    const live = new Set<string>();
    for (const record of records) {
      /*
       * A record that is off is not opened, so no key is read and no backend
       * is built for it. What it showed is taken away, and its sessions are
       * kept: the host still holds the backend they run on.
       */
      if (modeOf(record) === 'disabled') {
        open.delete(record.id);
        views.drop(record.id);
        alerts.delete(record.id);
        openFailures.delete(record.id);
        verifying.delete(record.id);
        forgetProgram(record.id);
        continue;
      }
      const owner = asOwner(record.owner);
      if (owner === undefined) {
        problem(`${record.id} names no owner, so it is not served`);
        open.delete(record.id);
        views.drop(record.id);
        continue;
      }
      if (typeof record.engine !== 'string') {
        problem(`${record.id} names no engine, so it is unavailable`);
        open.delete(record.id);
        views.drop(record.id);
        continue;
      }
      const engine = engines[record.engine];
      // An engine nobody registers keeps its records on disk, served as `unavailable`.
      if (engine === undefined) {
        open.delete(record.id);
        views.drop(record.id);
        continue;
      }
      const entry = open.get(record.id);
      // The engine object, not its name: a reload brings a new object, and the
      // backend the old module built would otherwise serve on.
      if (entry !== undefined && entry.engine === engine) {
        try {
          const was = JSON.stringify([entry.view.model, entry.view.config]);
          fill(entry.view, record, owner, await resolvedRecord(configOf(record), owner, options.vault(), AGENT_SECRETS));
          if (JSON.stringify([entry.view.model, entry.view.config]) !== was) {
            for (const onChange of [...entry.edits]) {
              try { onChange(); }
              catch (error) { problem(`${record.id} was edited, and the host was not told: ${reason(error)}`); }
            }
          }
        } catch (error) {
          /*
           * The vault was unreadable, which says nothing about the record: the
           * last good view and the backend a session holds are kept, and the
           * record stays served. Ending its sessions over a vault hiccup would
           * take a working agent away for a failure that may pass.
           */
          problem(`${record.id} could not be read, and its last good record is still served: ${reason(error)}`);
        }
        agents.push(entry.agent);
        live.add(record.id);
        continue;
      }
      try {
        const one = await openRecord(record, owner, engine);
        open.set(record.id, one);
        agents.push(one.agent);
        live.add(record.id);
        clearOpen(record.id);
      } catch (error) {
        const message = reason(error);
        problem(`${record.id} could not be opened: ${message}`);
        open.delete(record.id);
        views.drop(record.id);
        // The row lists why, as a failed check does, so a client shows it.
        raiseOpen(record.id, error);
        openFailures.add(record.id);
      }
    }
    for (const id of [...open.keys()]) {
      if (live.has(id)) continue;
      open.delete(id);
      views.drop(id);
    }
    /*
     * An agent that is gone, or whose engine changed under it, ends its sessions
     * first: the host keeps a backend that still has one open, so a session on
     * an agent this list no longer holds would run on until the daemon stops.
     * An edit of the same engine keeps its agent, and its sessions.
     */
    for (const [id, was] of before) {
      if (open.get(id) === was) continue;
      /*
       * A record turned off or paused leaves the open list, and keeps its
       * sessions: the host holds their backend until the last one ends. One
       * turned off has the host told first, which may put them to sleep.
       */
      if (disabledIds.has(id)) {
        try {
          await options.turnedOff?.(id);
        } catch (error) {
          problem(`${id}'s sessions could not be put to sleep: ${reason(error)}`);
        }
        continue;
      }
      if (pausedIds.has(id)) continue;
      try {
        await options.endSessionsOf(id);
      } catch (error) {
        problem(`${id}'s sessions could not be ended: ${reason(error)}`);
      }
    }
    // A record that was off and is open again, or was paused and is not now,
    // is told the host once it is folded.
    for (const id of wasOff) if (open.has(id)) onAgain.add(id);
    for (const id of wasPaused) if (open.has(id) && !pausedIds.has(id)) onAgain.add(id);
    return agents;
  };

  /**
   * Take a record list as the host's agents, and keep the ids it serves. Each
   * record that is on again, from off or from paused, then has the host told,
   * which wakes a session on it only once the host serves the agent.
   */
  const take = async (agents: Agent[]): Promise<void> => {
    served = await options.refold(agents);
    for (const [id, handoff] of recoveringHandoffs) {
      if (!handoffComplete(id, handoff)) continue;
      enabledHandoffs.set(id, handoffKey(handoff));
      pausedIds.delete(id);
      recoveringHandoffs.delete(id);
    }
    const told = [...onAgain];
    onAgain.clear();
    for (const id of told) {
      try {
        await options.turnedOn?.(id);
      } catch (error) {
        problem(`${id}'s sessions could not be kept awake: ${reason(error)}`);
      }
    }
  };

  const source = {
    ids: async (): Promise<string[]> => (await stored()).map((one) => one.id).sort(),
    find: async (id: string): Promise<Record<string, unknown> | undefined> => {
      const record = await options.collection.get(id);
      owners.set(id, record === undefined ? undefined : asOwner(record.owner));
      return record === undefined ? undefined : row(record);
    },
  };

  /**
   * Whether this reader sees this row.
   *
   * `agent:all` reads every row, whoever owns it. `agent:list` reads the ones
   * the caller owns, the ones their teams own and the host's. A reader with
   * neither sees nothing, its own agent included.
   */
  const mayRead = (id: string, reader: Principal): boolean => {
    if (reader.can('agent:all' as Grant)) return true;
    if (!reader.can('agent:list' as Grant)) return false;
    const owner = owners.get(id);
    if (owner === undefined) return false;
    if (owner === 'host') return true;
    if (owner.startsWith('user:')) return reader.plugin === undefined && reader.id === owner.slice('user:'.length);
    return onTeam(reader, owner.slice('team:'.length));
  };

  /**
   * The plugins this record's owner has listed, in the order they were named.
   *
   * Written by the owner alone, so a plugin can never add itself: the list is a
   * local act by the person the record belongs to, and taking a name out is the
   * whole of revoking it.
   */
  const delegatesOf = (record: StoredRecord | undefined): string[] => {
    const held = record === undefined ? undefined : record.delegates;
    return Array.isArray(held) ? held.filter((one): one is string => typeof one === 'string') : [];
  };

  /**
   * Whether this write is one the record's owner delegated, and it is allowed.
   *
   * A plugin principal may write a `user:`-owned record only while that owner
   * listed it there, and the write keeps the owner. Every delegated write names
   * both identities on the host's problem log: a plugin writing somebody else's
   * agent is the one event a person has to be able to find later.
   *
   * Answers the line the log carries once the write lands, or nothing when the
   * caller has to be judged by the ordinary owner rule instead. It is answered
   * here and written by the caller after the write commits, never before: a put
   * that is refused for being stale, for moving the owner or for a bad secret
   * must not leave a line saying a write happened.
   */
  const tookDelegation = (
    doing: string,
    owner: ConnectorOwner | undefined,
    reader: Principal | undefined,
    verb: OwnerVerb,
    id: string,
    before: StoredRecord | undefined,
  ): string | undefined => {
    if (owner === undefined || !owner.startsWith('user:') || reader?.plugin === undefined) return undefined;
    if (!delegatesOf(before).includes(reader.plugin)) {
      throw new RpcError(DENIED, `${owner} is not ${reader.id}'s to ${doing}: its owner has not delegated ${id} to plugin:${reader.plugin}`);
    }
    if (!reader.can(`agent:${verb}` as Grant)) throw new RpcError(DENIED, `${owner} is not ${reader.id}'s to ${doing}`);
    return `delegated write: plugin:${reader.plugin} ${doing} ${id}, owned by ${owner}`;
  };

  /** The line a committed delegated write leaves; nothing for any other write. */
  const noteDelegated = (line: string | undefined): void => {
    if (line !== undefined) problem(line);
  };

  /**
   * The `delegates` a put names, or nothing when it says nothing.
   *
   * Refused for a record that is not a person's: only a person delegates, and a
   * host record belongs to everyone.
   */
  /** The list a record keeps when the put that rewrites it does not name one. */
  const keptDelegates = (before: StoredRecord | undefined, was: ConnectorOwner | undefined): Record<string, unknown> => {
    const held = before !== undefined && was !== undefined ? delegatesOf(before) : [];
    return held.length === 0 ? {} : { delegates: held };
  };

  const delegatesParam = (params: Record<string, unknown>, command: string, owner: ConnectorOwner): string[] | undefined => {
    const held = params.delegates;
    if (held === undefined) return undefined;
    if (owner === 'host') throw new RpcError(INVALID_PARAMS, `${command} takes delegates only for a person's record; ${owner} is not one`);
    if (!Array.isArray(held) || held.some((one) => typeof one !== 'string' || one === '')) {
      throw new RpcError(INVALID_PARAMS, `${command} takes delegates as a list of plugin names`);
    }
    return [...new Set(held)];
  };

  const channel = recordsChannel(SCHEME, source, {
    grant: 'agent:list' as Grant,
    alsoGrant: 'agent:all' as Grant,
    mayRead,
    mayReadEveryReader: true,
    /*
     * A host agent belongs to everyone and to nobody, so the filter leaves it
     * out and `?owner=me` is the caller's own agents.
     */
    ownerOf: (id, record) => {
      const owner = asOwner(record.owner);
      return owner === undefined || owner === 'host' ? undefined : owner;
    },
    describe: () => ({
      title: 'Agents',
      description: 'The agents this host serves, each a record of an engine.',
    }),
    onProblem: problem,
  });

  /** A string param that names one agent, or a refusal saying what the command needs. */
  const idParam = (command: string, params: Record<string, unknown>): string => {
    const id = params.id;
    if (typeof id !== 'string' || !isRecordSlug(id)) {
      throw new RpcError(INVALID_PARAMS, `${command} needs id, the agent's id, a slug such as build`);
    }
    return id;
  };

  /** The agent's name, which the channel owns rather than the engine's schema. */
  const nameParam = (params: Record<string, unknown>, command: string): string => {
    const name = params.name;
    if (typeof name !== 'string' || name.trim() === '') {
      throw new RpcError(INVALID_PARAMS, `${command} needs name, what a client prints for the agent`);
    }
    return name;
  };

  /** One optional string the channel owns, such as the description or the model. */
  const optionalString = (params: Record<string, unknown>, member: string, command: string): string | undefined => {
    const value = params[member];
    if (value !== undefined && typeof value !== 'string') {
      throw new RpcError(INVALID_PARAMS, `${command} takes ${member} as a string`);
    }
    return value as string | undefined;
  };

  /** One optional icon, which is an `Icon` with a source a client can read. */
  const iconParam = (params: Record<string, unknown>, command: string): Icon | undefined => {
    const value = params.icon;
    if (value === undefined) return undefined;
    if (!isRecord(value) || typeof value['src'] !== 'string' || value['src'] === '') {
      throw new RpcError(INVALID_PARAMS, `${command} takes icon as an object with a src, or nothing`);
    }
    return value as unknown as Icon;
  };

  /** The optional tags, each once, refused when one is not fit to keep. */
  const tagsParam = (params: Record<string, unknown>, command: string): string[] | undefined => {
    const value = params.tags;
    if (value === undefined) return undefined;
    const problem = tagsProblem(value);
    if (problem !== undefined) throw new RpcError(INVALID_PARAMS, `${command} takes ${problem}`);
    return tagsOf(value);
  };

  /** The optional server names, each once, refused when one is not a name. */
  const mcpServersParam = (params: Record<string, unknown>, command: string): string[] | undefined => {
    const value = params.mcpServers;
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.some((one) => typeof one !== 'string' || one === '')) {
      throw new RpcError(INVALID_PARAMS, `${command} takes mcpServers as a list of server names, or nothing`);
    }
    return [...new Set(value as string[])];
  };

  /**
   * Refuse a team's or a person's record that sets a field only the host may.
   *
   * A `hostOnly` field is where a dangerous setting lives, such as a command a
   * backend runs, and the host's own record is the only one whose person is the
   * daemon's.
   */
  const refuseHostOnly = (config: Record<string, unknown>, owner: AgentOwner, engine: ServedEngine): void => {
    if (owner === 'host') return;
    for (const field of engine.hostOnly ?? []) {
      if (config[field] !== undefined) {
        throw new RpcError(INVALID_PARAMS, `${field} is a host-only field of ${engine.name}, so only a host agent may set it`);
      }
    }
  };

  /**
   * Refuse a team's or a person's record that sets an `env` variable the engine
   * does not name as a key.
   *
   * A free environment can run a program - `NODE_OPTIONS` is enough - so only
   * the variables an engine lists as key fields may be set by anyone but the host.
   * The key fields themselves are secrets, and the vault keeps their values.
   */
  const refuseEnv = (config: Record<string, unknown>, owner: AgentOwner, engine: ServedEngine): void => {
    const env = config.env;
    if (env === undefined) return;
    if (!isRecord(env)) {
      throw new RpcError(INVALID_PARAMS, `${PUT} takes env as an object of variables, or nothing`);
    }
    if (owner === 'host') return;
    const allowed = new Set(engine.keyVariables ?? []);
    for (const [name, value] of Object.entries(env)) {
      if (value === undefined) continue;
      if (!allowed.has(name)) {
        throw new RpcError(INVALID_PARAMS, `${name} is not a key variable of ${engine.name}, so only a host agent may set it`);
      }
    }
  };

  /**
   * Refuse a record whose field names a connector its owner may not use.
   *
   * The check an automation's save and a session's bindings make: a field the
   * engine's schema marks, or a list whose items it marks, names connectors of
   * the adapter the mark says, and each has to be one this host serves of that
   * adapter, and the record owner's own or the host's. A host record is host
   * work, which reaches the host's connectors and no person's.
   */
  const refuseConnectors = (config: Record<string, unknown>, owner: AgentOwner, engine: ServedEngine): void => {
    const served = options.connectors?.();
    if (served === undefined) return;
    const refused = connectorRefusal(config, engine.schema, served, owner === 'host' ? undefined : owner);
    if (refused === undefined) return;
    const { field, id, adapter, found } = refused;
    if (found === undefined) {
      throw new RpcError(INVALID_PARAMS, `${field} names ${id}, and this host serves no ${adapter} connector with that id`);
    }
    throw ownerRefusal(`${field} names ${id}, which belongs to ${found.owner ?? 'nobody'}, so ${owner} may not use it`, id);
  };

  /**
   * The commands run one at a time, in the order they arrived.
   *
   * A put reads whether an id is free before it writes, so two of them run
   * together would both find it free and the second would take the first
   * owner's record. A remove, a check and `openAll` rewrite or read the same
   * open list, so they queue behind a put rather than beside it.
   */
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    // The chain moves even when this turn failed, or one refusal would stop
    // every command after it.
    queue = next.then(() => undefined, () => undefined);
    return next;
  };

  const put: PluginMethod = {
    grant: 'agent:put' as Grant,
    describe: () => ({ title: 'Make an agent', description: 'Makes or changes one agent record, and serves it.' }),
    authorize: async (params, reader) => ownerAllows('agent', asOwner(params.owner), reader, 'put'),
    handle: (params, reader) => inTurn(() => putOne(params, reader)),
  };

  /** The mode a stored record keeps through a put, so an edit never turns the agent on, off or paused. */
  const keptMode = (before: StoredRecord | undefined): Partial<StoredRecord> =>
    before?.mode === undefined ? {} : { mode: before.mode };

  /**
   * Make or change one record, once its turn comes.
   *
   * A new record is opened before it is written: an engine that cannot make a
   * backend of it, or makes one under another id, leaves the store and the
   * vault as they were and the answer says why. An edit is left to `sync`,
   * which updates the view `open` was already handed and keeps the backend its
   * sessions hold.
   */
  const putOne = async (params: Record<string, unknown>, reader: Principal | undefined): Promise<unknown> => {
    const id = idParam(PUT, params);
    // What the caller read, if it says: a put that omits it is last-writer-wins,
    // which is what every caller written before this was.
    const ifRevision = ifRevisionOf(PUT, params);
    // An edit is not a toggle: the record keeps the mode it has, and a client
    // turns it off, on or paused through the commands that say so.
    if (params.mode !== undefined) {
      throw new RpcError(INVALID_PARAMS, `${PUT} does not take mode; use ${ENABLE}, ${PAUSE} or ${DISABLE}`);
    }
    const engineName = params.engine;
    if (typeof engineName !== 'string' || engineName === '') {
      throw new RpcError(INVALID_PARAMS, `${PUT} needs engine, the name of an engine`);
    }
    const engine = options.engines()[engineName];
    if (engine === undefined) {
      throw new RpcError(INVALID_PARAMS, `${engineName} is not an engine this host serves`);
    }
    const owner = asOwner(params.owner);
    if (owner === undefined) {
      throw new RpcError(INVALID_PARAMS, `${PUT} needs owner, one of host, team:<team> or user:<id>`);
    }
    const before = await options.collection.get(id);
    // A person's record may be written by a plugin they listed, and the write
    // keeps the owner: the delegation is a widening of the owner rule, not a
    // way to move a record. Anything else is the owner's own rule.
    const delegated = tookDelegation('make', owner, reader, 'put', id, before);
    if (delegated === undefined) refuseOwner('agent', 'make', owner, reader, 'put');
    if (reader?.plugin !== undefined && params.delegates !== undefined) {
      throw new RpcError(INVALID_PARAMS, `${PUT} does not take delegates; only ${owner}'s owner lists the plugins that may write it`);
    }
    const delegates = delegatesParam(params, PUT, owner);
    const config = params.config ?? {};
    if (!isRecord(config)) {
      throw new RpcError(INVALID_PARAMS, "An agent's config is a JSON object, and that is not one");
    }
    const name = nameParam(params, PUT);
    const description = optionalString(params, 'description', PUT);
    const model = optionalString(params, 'model', PUT);
    const icon = iconParam(params, PUT);
    const tags = tagsParam(params, PUT);
    const mcpServers = mcpServersParam(params, PUT);
    // Before anything of this write is prepared: a stale put has no business
    // moving secrets or opening a backend.
    if (ifRevision !== undefined) refuseStale(id, ifRevision, before);
    const profile = before !== undefined && modeFor(before) === 'paused' && engineName === 'acp' ? profileOf(config) : undefined;
    const previousProfile = profileOf(open.get(id)?.view.config ?? (before === undefined ? {} : configOf(before)));
    const changedProfile = profile !== undefined && (profile.key !== previousProfile?.key || profile.path !== previousProfile?.path)
      ? profile : undefined;
    if (changedProfile !== undefined && ifRevision === undefined) {
      throw new RpcError(INVALID_PARAMS, `${PUT} needs ifRevision to change the profile of paused agent ${id}`);
    }
    const was = before === undefined ? undefined : asOwner(before.owner);
    /*
     * An id is unique across every agent, not only across the records: the
     * daemon's own backends and the plugins' keep theirs, and a record under
     * one of those ids would be folded away while its row stayed here. A new
     * record is refused before anything is written.
     */
    if (before === undefined) {
      const holder = options.holderOf?.(id);
      if (holder !== undefined) {
        throw new RpcError(DENIED, `${id} is served by ${holder}, and an agent id is unique`);
      }
    }
    /*
     * An id is unique across every owner, because a client names an agent by
     * it alone: a put never takes one another record holds, and a record
     * written by hand is no exception. Removing that owner's record is the
     * only way to use the id.
     */
    if (before !== undefined && was !== owner) {
      const held = was === undefined ? 'a record written by hand' : `${was}'s`;
      throw new RpcError(DENIED, `${id} is ${held}, and an agent id is unique`);
    }
    refuseHostOnly(config, owner, engine);
    refuseEnv(config, owner, engine);
    // Nothing of another owner's is kept; only the same record's own secrets are.
    const kept = before !== undefined && was === owner ? configOf(before) : {};
    const fields = secretFields(engine, config, kept);
    try {
      options.check(checkedConfig(config, AGENT_SECRETS, fields, kept), engine.schema, `agent ${id}`);
    } catch (error) {
      throw new RpcError(INVALID_PARAMS, reason(error));
    }
    refuseConnectors(config, owner, engine);
    // Check custody before moving any launch secrets. A refused checkpoint
    // must leave the old record's resolved launch inputs alone.
    let checkpoint: unknown = before?.profileHandoff;
    if (before !== undefined && before.engine !== engineName && checkpoint !== undefined) {
      const retained = handoffOf(checkpoint);
      if (retained === undefined || !handoffComplete(id, retained)) throw failedHandoff(id, 'admission', stateOf(before));
      checkpoint = undefined;
    }
    if (changedProfile !== undefined) {
      const currentState = before === undefined ? 'paused' : stateOf(before);
      let retained = handoffOf(checkpoint);
      if (retained === undefined) {
        if (checkpoint !== undefined) throw failedHandoff(id, 'checkpoint', currentState, profileLabel(changedProfile));
        retained = await stageHandoff(id, changedProfile, true, currentState);
      }
      checkpoint = { ...retained, fingerprint: fingerprint(changedProfile), replace: true };
    }
    const moved = await moveRecordSecrets({
      rules: AGENT_SECRETS,
      fields,
      config,
      held: kept,
      owner,
      id,
      vault: options.vault(),
      problem,
    });
    const record: StoredRecord = {
      id,
      engine: engineName,
      owner,
      name,
      ...(description === undefined ? {} : { description }),
      ...(icon === undefined ? {} : { icon }),
      ...(tags === undefined || tags.length === 0 ? {} : { tags }),
      ...(model === undefined ? {} : { model }),
      ...(delegates === undefined ? keptDelegates(before, was) : delegates.length === 0 ? {} : { delegates }),
      ...(mcpServers === undefined ? {} : { mcpServers }),
      ...keptMode(before),
      ...(checkpoint === undefined ? {} : { profileHandoff: checkpoint }),
      ...(changedProfile === undefined ? {} : { mode: 'paused' }),
      config: moved,
      // Every write counts, and the caller's number is never what is written:
      // it said what it read, and this is what it is now.
      revision: revisionOf(before) + 1,
    };
    let built: Opened | undefined;
    if (before === undefined) {
      try {
        built = await openRecord(record, owner, engine);
      } catch (error) {
        // The record was not written, so the secrets moved for it go back out:
        // a vault entry no record names would outlive the refusal.
        await forgetRecordSecrets(moved, owner, id, AGENT_SECRETS, options.vault(), problem);
        const why = reason(error);
        problem(`${id} was not stored: ${why}`);
        throw new RpcError(INTERNAL_ERROR, `${id} was not stored: ${why}`);
      }
    }
    await options.collection.put(record);
    noteDelegated(delegated);
    owners.set(id, owner);
    if (built !== undefined) open.set(id, built);
    try {
      await take(await sync());
    } catch (error) {
      await channel.refresh();
      throw new RpcError(INTERNAL_ERROR, `${id} is stored, but the host did not take it: ${reason(error)}`);
    }
    /*
     * A record written again under an id a failed removal left refused is a
     * new record, and one the store holds: the marker that closed the old one
     * goes out with it.
     */
    removing.delete(id);
    await channel.refresh();
    return row(record);
  };

  /**
   * Take one record and its sessions out, once its turn comes.
   *
   * The fixed command and the record's own `remove` operation both run this.
   */
  const removeOne = async (params: Record<string, unknown>, reader: Principal | undefined): Promise<unknown> => {
    const id = idParam(REMOVE, params);
    const ifRevision = ifRevisionOf(REMOVE, params);
    const before = await options.collection.get(id);
    if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
    if (ifRevision !== undefined) refuseStale(id, ifRevision, before);
    const owner = asOwner(before.owner);
    /*
     * A record naming no scope is one written by hand, and only a caller the
     * gate let through with `agent:remove` reaches it; a record that names one
     * is the owner's, and the gate's grant does not widen that. `agent:all`
     * is the one grant that does: it reads and removes any agent, whoever
     * owns it, which is what an operator's role is given.
     */
    let delegated: string | undefined;
    if (owner !== undefined && reader?.can('agent:all' as Grant) !== true) {
      delegated = tookDelegation('remove', owner, reader, 'remove', id, before);
      if (delegated === undefined) refuseOwner('agent', 'remove', owner, reader, 'remove');
    }
    /*
     * The id is refused to everyone from here on, its owner included: it is
     * not an agent to start on while it is going out. A removal that stops
     * before the record is taken out puts the agent back as it was; one whose
     * record is out stays refused even if the fold fails, because the host
     * still holds the backend and the store no longer says whose it was.
     */
    removing.add(id);
    try {
      /*
       * The sessions go first: `host.replace` keeps a backend that still has
       * a session open, and a record removed beside a live session would come
       * back the moment the fold was taken.
       */
      await options.endSessionsOf(id);
      await forgetRecordSecrets(configOf(before), owner, id, AGENT_SECRETS, options.vault(), problem);
      await options.collection.remove(id);
      noteDelegated(delegated);
    } catch (error) {
      removing.delete(id);
      throw error;
    }
    open.delete(id);
    alerts.delete(id);
    openFailures.delete(id);
    verifying.delete(id);
    forgetProgram(id);
    views.drop(id);
    installTerminals.get(id)?.dispose();
    installTerminals.delete(id);
    loginTerminals.get(id)?.dispose();
    loginTerminals.delete(id);
    try {
      await take(await sync());
    } catch (error) {
      await channel.refresh();
      throw new RpcError(INTERNAL_ERROR, `${id} is removed, but the host did not take the new list: ${reason(error)}`);
    }
    /*
     * The owner entry is dropped only once the fold has dropped the record:
     * taken away sooner, a caller reading the map in between finds the id
     * without an owner and takes it for a host agent.
     */
    owners.delete(id);
    removing.delete(id);
    await channel.refresh();
    return {};
  };

  const remove: PluginMethod = {
    grant: 'agent:remove' as Grant,
    describe: () => ({ title: 'Remove an agent', description: 'Ends the sessions on one agent and takes its record out.' }),
    authorize: async (params, reader) => {
      const id = params.id;
      if (typeof id !== 'string') return false;
      if (reader?.can('agent:all' as Grant) === true) return true;
      const before = await options.collection.get(id);
      return before !== undefined && ownerAllows('agent', asOwner(before.owner), reader, 'remove');
    },
    handle: (params, reader) => inTurn(() => removeOne(params, reader)),
  };

  /** One probe, or `unreachable` when it takes more than the limit to answer. */
  const within = async (probe: Promise<unknown>): Promise<'ok' | 'unreachable'> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'unreachable'>((done) => {
      timer = setTimeout(() => { done('unreachable'); }, CHECK_LIMIT_MS);
      timer.unref?.();
    });
    try {
      return await Promise.race([probe.then(() => 'ok' as const), late]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  /*
   * The check command takes what a put takes: who may change an agent may test
   * it. The owner's rule is asked here, as a put asks it, because a grant that
   * reads the channel says nothing about another person's agent.
   */
  /**
   * Build one record's backend again and ask its probe, once its turn comes.
   *
   * The fixed command and the record's own `check` operation both run this.
   */
  const checkOne = async (params: Record<string, unknown>, reader: Principal | undefined): Promise<unknown> => {
    const id = idParam(CHECK, params);
    const before = await options.collection.get(id);
    if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
    // A record that is off shows no alerts, so there is nothing to build or probe.
    if (modeOf(before) === 'disabled') throw new RpcError(INVALID_PARAMS, `${id} is turned off.`);
    const owner = asOwner(before.owner);
    if (owner !== undefined) refuseOwner('agent', 'check', owner, reader, 'put');
    const engine = engineOf(before);
    if (engine === undefined) {
      throw new RpcError(INVALID_PARAMS, `${id} is a ${String(before.engine)}, and this host serves no such engine`);
    }
    if (owner === undefined) {
      throw new RpcError(INVALID_PARAMS, `${id} names no owner, so it cannot be opened`);
    }
    return buildAndProbe(before, owner, engine);
  };

  /**
   * Build one record's backend again, ask its probe and answer its row. The
   * caller has asked the owner rule, or holds a grant over the whole host.
   */
  const buildAndProbe = async (before: StoredRecord, owner: AgentOwner, engine: ServedEngine): Promise<unknown> => {
    const id = before.id;
    let built: Opened;
    try {
      built = await opened(before, owner, engine);
    } catch (error) {
      raiseOpen(id, error);
      openFailures.add(id);
      await channel.refresh();
      return row(before);
    }
    clearOpen(id);
    const probe = built.agent.probe;
    if (typeof probe !== 'function') noteProbe(id, 'ok');
    else {
      try {
        noteProbe(id, await within(probe.call(built.agent)));
      } catch (error) {
        const message = reason(error);
        noteProbe(id, 'failed', message === '' ? undefined : message);
      }
    }
    await channel.refresh();
    return row(before);
  };

  const check: PluginMethod = {
    grant: 'agent:put' as Grant,
    describe: () => ({ title: 'Check an agent', description: "Builds one agent's backend and asks its probe, then answers the row." }),
    authorize: async (params, reader) => {
      const id = params.id;
      if (typeof id !== 'string') return false;
      const before = await options.collection.get(id);
      return before !== undefined && ownerAllows('agent', asOwner(before.owner), reader, 'put');
    },
    handle: (params, reader) => inTurn(() => checkOne(params, reader)),
  };

  /** Have the host probe the agent it serves for one record again; a host that cannot is said once per call. */
  const probeAgain = (id: string): void => {
    try { options.probeAgain?.(id); }
    catch (error) { problem(`${id} could not be probed again: ${reason(error)}`); }
  };

  /** The last line a run wrote, cut short, for an alert that says one sentence. */
  const lastLine = (output: string): string => {
    const lines = output.split(/\r\n|\r|\n/).map((one) => one.trim()).filter((one) => one !== '');
    const last = lines[lines.length - 1] ?? '';
    return last.length > 300 ? `${last.slice(0, 300)}...` : last;
  };

  /** Every value a run's output must never show: credential values of its environment, and the secrets it names. */
  const secretsOf = (installer: Pick<AgentInstaller, 'env' | 'secrets'>): string[] => {
    const credentials = (env: Readonly<Record<string, string>>): string[] =>
      Object.entries(env).filter(([name, value]) => looksLikeCredentialName(name) && value !== '').map(([, value]) => value);
    return [
      ...credentials(childEnvironment(process.env).env),
      ...credentials(installer.env ?? {}),
      ...(installer.secrets ?? []).filter((one) => one !== ''),
    ];
  };

  /** Text with every secret replaced, the longest first, so a secret that holds another is replaced whole. */
  const secretsReplaced = (text: string, secrets: readonly string[]): string => {
    let said = text;
    for (const secret of [...secrets].sort((a, b) => b.length - a.length)) said = said.split(secret).join('<secret>');
    return said;
  };

  /** What a terminal wrote, as text: no escape sequences, and each line ended by a newline. */
  const plainOf = (raw: string): string => removeAnsiEscapeCodes(raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  /**
   * Run an install line, or a sign-in, in a terminal the caller owns, once.
   *
   * Says each new last line through `said`, at most each `PROGRESS_EVERY_MS`,
   * and hands `heard` the whole output so far, as text, on each piece. The
   * secrets are read at each use, so one added while it runs is replaced from
   * then on. Never rejects: a run past the limit is ended with its whole
   * group, and answers `ok: false` with no exit code.
   */
  const runInTerminal = async (
    opened: OwnedTerminal,
    secrets: readonly string[],
    said: (line: string) => void,
    run: { limitMs: number; noun: string; heard?: (text: string) => void } = { limitMs: options.installLimitMs ?? INSTALL_LIMIT_MS, noun: 'install' },
  ): Promise<AgentInstall> => {
    const { limitMs } = run;
    // Kept a little past the cut, so a secret split at the edge is still whole when replaced.
    let raw = '';
    let sent = '';
    let sentAt = 0;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const latest = (): string => secretsReplaced(lastLine(plainOf(raw)), secrets);
    const say = (): void => {
      pending = undefined;
      if (over) return;
      const line = latest();
      if (line === '' || line === sent) return;
      sent = line;
      sentAt = Date.now();
      said(line);
    };
    opened.onData((data) => {
      raw = (raw + data).slice(-INSTALL_OUTPUT_CHARS * 2);
      run.heard?.(plainOf(raw));
      if (pending !== undefined) return;
      const wait = PROGRESS_EVERY_MS - (Date.now() - sentAt);
      if (wait <= 0) say();
      else pending = setTimeout(say, wait);
    });
    let timedOut = false;
    /*
     * At the limit the group is ended, and the exit it causes is waited on for
     * a few seconds more: a terminal that never says it exited does not hold
     * the call for ever.
     */
    let gaveUp: () => void = () => {};
    const givenUp = new Promise<undefined>((done) => { gaveUp = () => { done(undefined); }; });
    let grace: ReturnType<typeof setTimeout> | undefined;
    const limit = setTimeout(() => {
      timedOut = true;
      opened.end();
      grace = setTimeout(gaveUp, END_GRACE_MS);
    }, limitMs);
    let code: number | undefined;
    try {
      code = await Promise.race([opened.exited, givenUp]);
    } finally {
      over = true;
      clearTimeout(limit);
      if (grace !== undefined) clearTimeout(grace);
      if (pending !== undefined) clearTimeout(pending);
    }
    const ended = timedOut ? `\nThe ${run.noun} ran past ${String(Math.round(limitMs / 1000))} s and was ended.` : '';
    const text = secretsReplaced(plainOf(raw) + ended, secrets);
    return {
      ok: code === 0 && !timedOut,
      exitCode: timedOut ? null : code ?? null,
      output: text.length > INSTALL_OUTPUT_CHARS ? text.slice(-INSTALL_OUTPUT_CHARS) : text,
    };
  };

  /** The shell an install line runs in: POSIX `sh`, as the vendors write their lines, or PowerShell on Windows. */
  const installShell = (): string => (process.platform === 'win32' ? shellOf() : '/bin/sh');

  /**
   * Run one record's install once, then check it again.
   *
   * Not queued with the other commands: an install may take minutes, and a put
   * or a check must not wait behind it. A second install of the same record
   * while one runs is refused. The line runs in a terminal the caller owns,
   * which replaces the record's last install terminal, and the caller is sent
   * `root/progress` while it runs. A run that fails raises an `install` alert
   * with the last line it wrote; one that works drops it. Either way the record
   * is asked for its program again, so an install that put the program where
   * the daemon finds it reads `ready`. The answer is the run, the row, the
   * terminal and the token.
   */
  const installOne = async (params: Record<string, unknown>, reader: Principal | undefined, client: string): Promise<unknown> => {
    const id = idParam(INSTALL, params);
    const before = await options.collection.get(id);
    if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
    const mode = modeOf(before);
    if (mode !== 'enabled') throw new RpcError(INVALID_PARAMS, `${id} is ${mode === 'disabled' ? 'turned off' : 'paused'}, so nothing is installed for it.`);
    programOf(before);
    if (!missing.has(id)) throw new RpcError(INVALID_PARAMS, `${id} finds its program, so there is nothing to install.`);
    const installer = installerOf(id);
    if (installer === undefined) {
      throw new RpcError(INVALID_PARAMS, `${id} has no install line this host ships, so its program is installed by hand: ${missing.get(id) ?? ''}`);
    }
    if (installing.has(id)) throw new RpcError(INVALID_PARAMS, `An install of ${id} is already running.`);
    installing.add(id);
    const name = typeof before.name === 'string' && before.name !== '' ? before.name : id;
    const title = `Installing ${name}`;
    const token = `${SCHEME}/install/${id}/${crypto.randomUUID()}`;
    const secrets = secretsOf(installer);
    let step = 0;
    let terminal: string | undefined;
    const frame = (message: string, last = false): void => {
      step += 1;
      try {
        options.progress?.(reader, {
          progressToken: token,
          progress: step,
          ...(last ? { total: step } : {}),
          message,
          _meta: { 'x-ahpd.agent': id, 'x-ahpd.title': title, ...(terminal === undefined ? {} : { 'x-ahpd.terminal': terminal }) },
        });
      } catch (error) {
        problem(`a progress frame of ${id}'s install could not be sent: ${reason(error)}`);
      }
    };
    let ran: AgentInstall;
    try {
      let opened: OwnedTerminal | undefined;
      try {
        opened = options.terminal?.({ name: `Install ${name}`, command: installer.line, shell: installShell(), ...(installer.env === undefined ? {} : { env: installer.env }), owner: reader, client });
      } catch (error) {
        problem(`${id}'s install terminal could not be opened, so it runs without one: ${reason(error)}`);
      }
      if (opened !== undefined) {
        installTerminals.get(id)?.dispose();
        installTerminals.set(id, opened);
        terminal = opened.uri;
      }
      frame(title);
      // The row says the install runs; a refresh that fails leaves the run to finish.
      await channel.refresh().catch(() => {});
      try {
        ran = opened === undefined
          ? await installer.run()
          : await runInTerminal(opened, secrets, (line) => { frame(line); });
      } catch (error) {
        ran = { ok: false, exitCode: null, output: secretsReplaced(reason(error), secrets) };
      }
    } finally {
      installing.delete(id);
    }
    frame(ran.ok ? `Installed ${name}` : `The install of ${name} failed`, true);
    if (ran.ok) {
      if (alerts.get(id)?.drop('install') === true) settle(id);
      probeAgain(id);
    } else {
      const code = ran.exitCode === null ? '' : ` with exit code ${String(ran.exitCode)}`;
      const said = lastLine(ran.output);
      alertsOf(id).add({ level: 'error', ref: 'install', text: `The install failed${code}${said === '' ? '.' : `: ${said}`}` });
    }
    const after = await options.collection.get(id) ?? before;
    const shown = row(after);
    await channel.refresh();
    return {
      ok: ran.ok,
      exitCode: ran.exitCode,
      output: ran.output,
      line: installer.line,
      progressToken: token,
      ...(terminal === undefined ? {} : { terminal }),
      row: shown,
    };
  };

  const install: PluginMethod = {
    grant: INSTALL_GRANT,
    describe: () => ({
      title: "Install an agent's program",
      description: "Runs the vendor's install line for one agent whose program this host cannot find, which downloads and runs a script from the internet on this host, then checks the agent again.",
    }),
    handle: (params, reader, client) => installOne(params, reader, client),
  };

  /**
   * Start one record's sign-in, and answer once it says where to sign in.
   *
   * Not queued with the other commands: a sign-in waits on a person. A second
   * sign-in of the same record while one runs is refused. The program runs
   * in a terminal the caller owns, which replaces the record's last sign-in
   * terminal, and the caller is sent `root/progress` while it runs. The
   * answer comes once a link at a host the row allows is read, the program
   * exits, or `linkWaitMs` passes, at once for a row that names no link. The
   * run goes on after it: a zero exit drops the `login` alert and checks the
   * agent again, a failure raises it, and the last frame closes the token.
   */
  const loginOne = async (params: Record<string, unknown>, reader: Principal | undefined, client: string): Promise<unknown> => {
    const id = idParam(LOGIN, params);
    const before = await options.collection.get(id);
    if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
    const mode = modeOf(before);
    if (mode !== 'enabled') throw new RpcError(INVALID_PARAMS, `${id} is ${mode === 'disabled' ? 'turned off' : 'paused'}, so it does not sign in.`);
    programOf(before);
    if (missing.has(id)) throw new RpcError(INVALID_PARAMS, `${id} cannot sign in until its program is found: ${missing.get(id) ?? ''}`);
    const login = loginerOf(id);
    if (login === undefined) throw new RpcError(INVALID_PARAMS, `${id} names no sign-in this host runs, so it signs in by hand.`);
    if (options.terminal === undefined) throw new RpcError(INVALID_PARAMS, 'This host has no terminal to run a sign-in in.');
    if (signingIn.has(id)) throw new RpcError(INVALID_PARAMS, `A sign-in of ${id} is already running.`);
    const name = typeof before.name === 'string' && before.name !== '' ? before.name : id;
    const title = `Signing in to ${name}`;
    let opened: OwnedTerminal | undefined;
    try {
      opened = options.terminal({ name: `Log in to ${name}`, command: loginLine(installShell(), login), shell: installShell(), ...(login.env === undefined ? {} : { env: login.env }), owner: reader, client });
    } catch (error) {
      throw new RpcError(INTERNAL_ERROR, `${id}'s sign-in terminal could not be opened: ${reason(error)}`);
    }
    if (opened === undefined) throw new RpcError(INVALID_PARAMS, 'This host has no terminal to run a sign-in in.');
    const terminal = opened;
    loginTerminals.get(id)?.dispose();
    loginTerminals.set(id, terminal);
    const running: SigningIn = { owner: ownerKey(reader), terminal, secrets: secretsOf(login), code: login.code === true };
    signingIn.set(id, running);
    const token = `${SCHEME}/login/${id}/${crypto.randomUUID()}`;
    let link: string | undefined;
    let ended: AgentInstall | undefined;
    let step = 0;
    const frame = (message: string, last = false): void => {
      step += 1;
      try {
        options.progress?.(reader, {
          progressToken: token,
          progress: step,
          ...(last ? { total: step } : {}),
          message,
          _meta: {
            'x-ahpd.agent': id,
            'x-ahpd.title': title,
            'x-ahpd.terminal': terminal.uri,
            ...(link === undefined ? {} : { 'x-ahpd.link': link }),
            ...(running.code && !last ? { 'x-ahpd.code': true } : {}),
          },
        });
      } catch (error) {
        problem(`a progress frame of ${id}'s sign-in could not be sent: ${reason(error)}`);
      }
    };
    let answerNow: () => void = () => {};
    const answerable = new Promise<void>((done) => { answerNow = done; });
    if (login.link === undefined) answerNow();
    frame(title);
    // The row says the sign-in runs; a refresh that fails leaves the run to go on.
    await channel.refresh().catch(() => {});
    const heard = (text: string): void => {
      if (link !== undefined || login.link === undefined) return;
      link = linkAt(text, login.link.hosts, running.secrets);
      if (link === undefined) return;
      frame(`Open the sign-in page for ${name}`);
      answerNow();
    };
    const finished = (async (): Promise<void> => {
      let ran: AgentInstall;
      try {
        ran = await runInTerminal(terminal, running.secrets, (line) => { frame(line); }, {
          limitMs: options.loginLimitMs ?? LOGIN_LIMIT_MS,
          noun: 'sign-in',
          heard,
        });
      } catch (error) {
        ran = { ok: false, exitCode: null, output: secretsReplaced(reason(error), running.secrets) };
      } finally {
        signingIn.delete(id);
      }
      ended = ran;
      answerNow();
      frame(ran.ok ? `Signed in to ${name}` : `The sign-in to ${name} failed`, true);
      try {
        const after = await options.collection.get(id);
        // A record removed while it signed in keeps nothing of it.
        if (after === undefined) return;
        if (ran.ok) {
          if (alerts.get(id)?.drop('login') === true) settle(id);
          // Signed in; the check below reads the account, and may find a verification it waits on.
          noteSignIn(id, 'ready');
          const owner = asOwner(after.owner);
          const engine = engineOf(after);
          if (owner !== undefined && engine !== undefined && modeOf(after) !== 'disabled') await inTurn(() => buildAndProbe(after, owner, engine));
          probeAgain(id);
        } else {
          const code = ran.exitCode === null ? '' : ` with exit code ${String(ran.exitCode)}`;
          const said = lastLine(ran.output);
          alertsOf(id).add({ level: 'error', ref: 'login', text: `The sign-in failed${code}${said === '' ? '.' : `: ${said}`}` });
          noteSignIn(id, 'required');
        }
        await channel.refresh();
      } catch (error) {
        problem(`${id}'s sign-in ended, but the record could not be checked again: ${reason(error)}`);
      }
    })();
    const waited = new Promise<void>((done) => {
      const timer = setTimeout(done, options.linkWaitMs ?? LINK_WAIT_MS);
      timer.unref?.();
      void answerable.then(() => { clearTimeout(timer); });
    });
    await Promise.race([answerable, waited, finished]);
    const now = ended;
    return {
      terminal: terminal.uri,
      progressToken: token,
      ...(link === undefined ? {} : { link }),
      code: running.code && now === undefined,
      running: now === undefined,
      ...(now === undefined ? {} : { ok: now.ok, exitCode: now.exitCode, output: now.output }),
      row: row(await options.collection.get(id) ?? before),
    };
  };

  const login: PluginMethod = {
    grant: INSTALL_GRANT,
    describe: () => ({
      title: "Sign an agent's program in",
      description: "Runs the sign-in an agent's row names, in a terminal only the caller may open, and answers its sign-in link. It signs in the daemon's own user, for every session of the program.",
    }),
    handle: (params, reader, client) => loginOne(params, reader, client),
  };

  /**
   * Type the code a sign-in page showed into the sign-in its caller started.
   *
   * Only who started that sign-in may send its code, whatever else they hold.
   * The terminal hides the code before it is typed, the code joins the
   * sign-in's secrets, and nothing that says it is written: no log line, no
   * refusal that quotes it, and an answer of `{ sent: true }`.
   */
  const loginCodeOne = async (params: Record<string, unknown>, reader: Principal | undefined): Promise<unknown> => {
    const id = idParam(LOGIN_CODE, params);
    const running = signingIn.get(id);
    if (running === undefined) throw new RpcError(INVALID_PARAMS, `No sign-in of ${id} is running.`);
    if (ownerKey(reader) !== running.owner) {
      throw new RpcError(-32009, `Only who started the sign-in of ${id} may send its code.`, {});
    }
    if (!running.code) throw new RpcError(INVALID_PARAMS, `The sign-in of ${id} reads no code.`);
    const code = typeof params.code === 'string' ? params.code.trim() : '';
    if (code === '') throw new RpcError(INVALID_PARAMS, `${LOGIN_CODE} needs code, the code the sign-in page shows.`);
    if (code.length > CODE_MAX_CHARS) throw new RpcError(INVALID_PARAMS, `The code is longer than ${String(CODE_MAX_CHARS)} characters, so it was not sent.`);
    if (/[\u0000-\u001f\u007f]/.test(code)) throw new RpcError(INVALID_PARAMS, 'The code holds a line break or another control character, so it was not sent.');
    // A secret before it is typed, so a frame of what the program says next never shows it.
    running.secrets.push(code);
    try {
      running.terminal.typeHidden(code);
    } catch (error) {
      throw new RpcError(INVALID_PARAMS, `The code could not be typed into the sign-in: ${reason(error)}`);
    }
    return { sent: true };
  };

  const loginCode: PluginMethod = {
    grant: INSTALL_GRANT,
    describe: () => ({
      title: 'Send a sign-in code',
      description: 'Types the code a sign-in page showed into the sign-in the caller started, and never shows it.',
    }),
    handle: (params, reader) => loginCodeOne(params, reader),
  };

  /**
   * Read one record's verification again, and answer the page to open.
   *
   * Not queued with the other commands: the read runs the program. The link
   * is answered to this caller alone, who holds `config:change`, and kept
   * nowhere. A read that says the account waits on nothing drops the
   * `verify` alert and has the host probe the agent again.
   */
  const verifyOne = async (params: Record<string, unknown>): Promise<unknown> => {
    const id = idParam(VERIFY, params);
    const before = await options.collection.get(id);
    if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
    const mode = modeOf(before);
    if (mode !== 'enabled') throw new RpcError(INVALID_PARAMS, `${id} is ${mode === 'disabled' ? 'turned off' : 'paused'}, so nothing is verified for it.`);
    programOf(before);
    const verifier = verifierOf(id);
    if (verifier === undefined) throw new RpcError(INVALID_PARAMS, `${id} names no verification this host reads.`);
    let read: Awaited<ReturnType<AgentVerifier['read']>>;
    try { read = await verifier.read(); }
    catch { read = { verified: false }; }
    if (read.verified) {
      verifying.delete(id);
      if (alerts.get(id)?.drop('verify') === true) settle(id);
      probeAgain(id);
    }
    const after = await options.collection.get(id) ?? before;
    const shown = row(after);
    await channel.refresh().catch(() => {});
    return {
      verified: read.verified,
      ...(read.verified || read.link === undefined ? {} : { link: read.link }),
      row: shown,
    };
  };

  const verify: PluginMethod = {
    grant: INSTALL_GRANT,
    describe: () => ({
      title: "Read an agent's verification page",
      description: "Asks an agent's program again whether the account it signs in as waits on a verification, and answers the page to open while it does.",
    }),
    handle: (params) => verifyOne(params),
  };

  /**
   * Sign the daemon user out of one record's program, and answer whether it
   * did.
   *
   * A run spawns the row's own program, asks `initialize`, sends ACP `logout`
   * and closes it, which takes time, so it is not queued with the other
   * commands. A success drops the `verify` and `logout` alerts, notes the
   * sign-in `required` and has the host probe the agent again. A failure
   * raises the `logout` alert with the host's short reason, never the
   * program's words, and leaves the sign-in as it was.
   */
  const logoutOne = async (params: Record<string, unknown>): Promise<unknown> => {
    const id = idParam(LOGOUT, params);
    const before = await options.collection.get(id);
    if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
    const mode = modeOf(before);
    if (mode !== 'enabled') throw new RpcError(INVALID_PARAMS, `${id} is ${mode === 'disabled' ? 'turned off' : 'paused'}, so nothing signs out for it.`);
    programOf(before);
    if (missing.has(id)) throw new RpcError(INVALID_PARAMS, `${id} cannot sign out until its program is found: ${missing.get(id) ?? ''}`);
    const signOut = signOutHookOf(id);
    if (signOut === undefined) throw new RpcError(INVALID_PARAMS, `${id}'s program says it takes no sign-out.`);
    const state = signInOf(before);
    if (state !== 'ready' && state !== 'verify') throw new RpcError(INVALID_PARAMS, `${id}'s program is not signed in, so there is nothing to sign out.`);
    if (loggingOut.has(id)) throw new RpcError(INVALID_PARAMS, `A sign-out of ${id} is already running.`);
    loggingOut.add(id);
    let read: Awaited<ReturnType<AgentSignOut['run']>>;
    try { read = await signOut.run(); }
    catch { read = { ok: false, reason: 'refused' }; }
    finally { loggingOut.delete(id); }
    try {
      if (read.ok) {
        verifying.delete(id);
        if (alerts.get(id)?.drop('verify') === true) settle(id);
        if (alerts.get(id)?.drop('logout') === true) settle(id);
        noteSignIn(id, 'required');
        probeAgain(id);
      } else {
        alertsOf(id).add({ level: 'error', ref: 'logout', text: `The sign-out failed: ${read.reason}` });
      }
    } catch (error) {
      problem(`${id}'s sign-out ended, but the record could not be updated: ${reason(error)}`);
    }
    await channel.refresh().catch(() => {});
    const after = await options.collection.get(id) ?? before;
    return {
      ...(read.ok ? { ok: true } : { ok: false, reason: read.reason }),
      row: row(after),
    };
  };

  const logout: PluginMethod = {
    grant: INSTALL_GRANT,
    describe: () => ({
      title: "Sign an agent's program out",
      description: "Asks the agent's program for ACP logout, then checks the agent again. It signs out the daemon's own user, never a login connector's profile.",
    }),
    handle: (params) => logoutOne(params),
  };

  /**
   * Put one record in one mode, once its turn comes.
   *
   * A record that is off is not opened, so turning one off leaves the backend a
   * running session holds to the host, which sleeps the session or lets it
   * finish, and ends nothing; turning it on or paused opens
   * it again, or keeps it open. The record keeps every other field it held. The
   * answer is the record's row.
   */
  const toggleOne = async (
    command: string,
    mode: AgentMode,
    params: Record<string, unknown>,
    reader: Principal | undefined,
  ): Promise<unknown> => {
    const id = idParam(command, params);
    const ifRevision = ifRevisionOf(command, params);
    const before = await options.collection.get(id);
    if (before === undefined) throw new RpcError(INVALID_PARAMS, `${SCHEME} holds no ${id}`);
    if (ifRevision !== undefined) refuseStale(id, ifRevision, before);
    const owner = asOwner(before.owner);
    const doing = mode === 'enabled' ? 'enable' : mode === 'paused' ? 'pause' : 'disable';
    const delegated = owner === undefined ? undefined : tookDelegation(doing, owner, reader, 'put', id, before);
    if (owner !== undefined && delegated === undefined) {
      refuseOwner('agent', doing, owner, reader, 'put');
    }
    if (owner === undefined) {
      throw new RpcError(INVALID_PARAMS, `${id} names no owner, so it cannot be served`);
    }
    const handoff = handoffOf(before.profileHandoff);
    const oldMode = modeFor(before);
    const currentState = stateOf(before);
    if (mode === 'disabled' && before.profileHandoff !== undefined && (handoff === undefined || !handoffComplete(id, handoff))) {
      throw failedHandoff(id, 'admission', currentState);
    }
    if (mode === 'enabled' && oldMode === 'paused' && before.engine === 'acp') {
      const served = open.get(id);
      const profile = profileOf(served?.view.config ?? configOf(before));
      if (before.profileHandoff !== undefined && handoff === undefined) throw failedHandoff(id, 'checkpoint', currentState);
      if (handoff !== undefined && (profile === undefined || fingerprint(profile) !== handoff.fingerprint)) {
        throw failedHandoff(id, 'profile', currentState, profile === undefined ? undefined : profileLabel(profile));
      }
      const label = profile === undefined ? undefined : profileLabel(profile);
      if (label !== undefined) {
        const prepare = served === undefined ? undefined : prepareProfileHandoff.get(profileHandoffKey(served.agent));
        if (prepare !== undefined) await prepare(label, handoff?.replace === true, handoff);
        else if (handoff !== undefined) {
          throw new RpcError(INTERNAL_ERROR, `${id} remains ${currentState}: no host can resume profile ${label}`, {
            reason: 'ACCOUNT_HANDOFF_FAILED', stage: 'resume', state: currentState, profile: label,
          });
        }
      }
    }
    // A toggle is a write like any other: a form that turns an agent off from a
    // row it read is exactly as able to be stale as one that edits it.
    const record: StoredRecord = { ...before, mode, revision: revisionOf(before) + 1 };
    const tracksPause = mode === 'paused' && oldMode === 'enabled' && before.engine === 'acp';
    if (tracksPause) pausing.add(id);
    try {
      if (tracksPause && (handoff === undefined || handoffComplete(id, handoff))) {
        const profile = profileOf(open.get(id)?.view.config ?? configOf(before));
        if (profile !== undefined) record.profileHandoff = await stageHandoff(id, profile, false, currentState);
      }
      if (mode === 'disabled') delete record.profileHandoff;
      await options.collection.put(record);
      if (mode === 'enabled' && handoff !== undefined) enabledHandoffs.set(id, handoffKey(handoff));
      if (mode !== 'enabled') enabledHandoffs.delete(id);
      noteDelegated(delegated);
      try {
        await take(await sync());
      } catch (error) {
        await channel.refresh();
        throw new RpcError(INTERNAL_ERROR, `${id} is ${mode}, but the host did not take the new list: ${reason(error)}`);
      }
    } finally {
      if (tracksPause) pausing.delete(id);
    }
    await channel.refresh();
    return row(record);
  };

  /** One toggle as a method: who may change an agent may turn it off, on or paused, as `check` asks. */
  const toggle = (command: string, mode: AgentMode): PluginMethod => ({
    grant: 'agent:put' as Grant,
    describe: () => {
      if (mode === 'enabled') return { title: 'Turn an agent on', description: 'Writes mode: enabled, opens the record again and answers its row.' };
      if (mode === 'paused') return { title: 'Pause an agent', description: 'Writes mode: paused, so the record stays open and its sessions are kept, and answers its row.' };
      return { title: 'Turn an agent off', description: 'Writes mode: disabled, so the record is not opened or served, and answers its row.' };
    },
    authorize: async (params, reader) => {
      const id = params.id;
      if (typeof id !== 'string') return false;
      const before = await options.collection.get(id);
      return before !== undefined && ownerAllows('agent', asOwner(before.owner), reader, 'put');
    },
    handle: (params, reader) => inTurn(() => toggleOne(command, mode, params, reader)),
  });

  const methods: Record<string, PluginMethod> = {
    [PUT]: put,
    [REMOVE]: remove,
    [CHECK]: check,
    [ENABLE]: toggle(ENABLE, 'enabled'),
    [PAUSE]: toggle(PAUSE, 'paused'),
    [DISABLE]: toggle(DISABLE, 'disabled'),
    [INSTALL]: install,
    [LOGIN]: login,
    [LOGIN_CODE]: loginCode,
    [VERIFY]: verify,
    [LOGOUT]: logout,
  };

  /** The operations the list offers now, which the fixed commands serve. */
  const operationsOf = (): Operation[] => [
    { id: 'enable', kind: 'host', label: 'Enable', description: 'Turns the agent on again.', scopes: ['agent'], grant: 'agent:put', status: 'idle' },
    { id: 'pause', kind: 'host', label: 'Pause', description: 'Stops new sessions and new messages on this agent.', scopes: ['agent'], grant: 'agent:put', status: 'idle' },
    { id: 'disable', kind: 'host', label: 'Disable', description: 'Turns the agent off. Nobody can use it until it is on again.', scopes: ['agent'], grant: 'agent:put', status: 'idle' },
    { id: 'check', kind: 'host', label: 'Check', description: 'Checks that the agent can run on this host.', scopes: ['agent'], grant: 'agent:put', status: 'idle' },
    {
      id: 'install',
      kind: 'host',
      label: 'Install',
      description: "Runs the vendor's install line for the agent's missing program on this host, then checks the agent again.",
      confirmation: "Install this agent's program on this host? This downloads the vendor's install script from the internet and runs it as the daemon's user.",
      scopes: ['agent'],
      grant: INSTALL_GRANT,
      status: 'idle',
    },
    {
      id: 'login',
      kind: 'host',
      label: 'Log in',
      description: "Runs the agent's own sign-in on this host, in a terminal only you can open, and answers the page to sign in on.",
      confirmation: "Sign this agent's program in on this host? The sign-in is the daemon user's, so every session of this agent that runs on no login connector uses it.",
      scopes: ['agent'],
      grant: INSTALL_GRANT,
      status: 'idle',
    },
    {
      id: 'loginCode',
      kind: 'host',
      label: 'Send code',
      description: 'Types the code the sign-in page shows into the sign-in you started.',
      input: {
        type: 'object',
        properties: {
          code: {
            type: 'string',
            title: 'Code',
            description: 'The code the sign-in page shows, or the full address of the page you land on.',
            secret: true,
            writeOnly: true,
          },
        },
        required: ['code'],
      },
      scopes: ['agent'],
      grant: INSTALL_GRANT,
      status: 'idle',
    },
    {
      id: 'verify',
      kind: 'host',
      label: 'Open verification page',
      description: "Answers the page where the account this agent's program signs in as is verified, while it waits on one.",
      scopes: ['agent'],
      grant: INSTALL_GRANT,
      status: 'idle',
    },
    {
      id: 'logout',
      kind: 'host',
      label: 'Sign out',
      description: "Asks the agent's program to sign the daemon user out, then checks the agent again.",
      confirmation: "Sign this agent's program out on this host? It signs out the daemon user's sign-in, so every session of this agent that runs on no login connector stops being signed in.",
      scopes: ['agent'],
      grant: INSTALL_GRANT,
      status: 'idle',
    },
    { id: 'remove', kind: 'host', label: 'Remove', description: "Ends the agent's sessions and deletes the agent.", confirmation: 'Remove this agent? Its sessions end, and the agent is deleted.', scopes: ['agent'], grant: 'agent:remove', status: 'idle' },
  ];

  /** Whether one record offers an operation now. */
  const offers = async (target: string, operationId: string): Promise<boolean> => {
    const record = await options.collection.get(target);
    if (record === undefined) return false;
    programOf(record);
    return offersOf(record).includes(operationId);
  };

  /**
   * Run one operation through the same code as its fixed command.
   *
   * The target names the record, so the command's params are made from it and
   * the work is queued in the same turn the fixed commands queue in.
   */
  const run = async (
    operation: Operation,
    target: string | undefined,
    input: Record<string, unknown> | undefined,
    reader: Principal | undefined,
    caller?: OperationCaller,
  ): Promise<unknown> => {
    if (target === undefined) throw new RpcError(INVALID_PARAMS, `${operation.id} runs on one agent, so it needs a target`);
    const params = { id: target };
    if (operation.id === 'enable') return await inTurn(() => toggleOne(ENABLE, 'enabled', params, reader));
    if (operation.id === 'pause') return await inTurn(() => toggleOne(PAUSE, 'paused', params, reader));
    if (operation.id === 'disable') return await inTurn(() => toggleOne(DISABLE, 'disabled', params, reader));
    if (operation.id === 'check') return await inTurn(() => checkOne(params, reader));
    // Outside the queue: an install may take minutes.
    if (operation.id === 'install') return await installOne(params, reader, caller?.client ?? '');
    // Outside the queue too: a sign-in waits on a person.
    if (operation.id === 'login') return await loginOne(params, reader, caller?.client ?? '');
    if (operation.id === 'loginCode') return await loginCodeOne({ ...params, code: input?.['code'] }, reader);
    // Outside the queue: the read runs the program.
    if (operation.id === 'verify') return await verifyOne(params);
    // Outside the queue too: the sign-out spawns the program.
    if (operation.id === 'logout') return await logoutOne(params);
    if (operation.id === 'remove') return await inTurn(() => removeOne(params, reader));
    throw new RpcError(INVALID_PARAMS, `${operation.id} is not an operation of ${URI}`);
  };

  const operations: OperationChannel = {
    uri: URI,
    operations: operationsOf,
    // A row says its state; a call in flight is not a state a client draws.
    begin: () => {},
    settle: () => {},
    offers,
    run,
  };

  return {
    channel: withOperations(channel, operationsOf, hostOperationText('agent')),
    methods,
    operations,
    agents: () => inTurn(() => sync()),
    openAll: () => inTurn(async () => {
      /*
       * A start does not wait for a record it cannot serve: the host serves
       * what opened, and the record stays on disk with the failure said.
       */
      try {
        await take(await sync());
      } catch (error) {
        problem(`the agent records could not be served: ${reason(error)}`);
      }
      await channel.refresh();
    }),
    refresh: () => {
      const engines = options.engines();
      views.dropUnless((name) => engines[name] !== undefined);
      return channel.refresh();
    },
    owners: ownersFor,
    tagsOf: (id) => open.get(id)?.view.tags ?? [],
    mcpServersOf: (id) => open.get(id)?.view.mcpServers,
    disabled: () => disabledIds,
    paused: () => pausing.size === 0 ? pausedIds : new Set([...pausedIds, ...pausing]),
    handed,
  };
}
