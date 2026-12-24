import type { CreateElicitationResponse, PromptCapabilities, SessionModeState, SessionUpdate } from '@agentclientprotocol/sdk';
import type { Bag, BoundTool, Chosen, ConnectorAccount, Emit, MessageAttachment, MessageFrom, OpenedTerminal, ProxyEndpoint, QuotaSnapshots, Start, TurnOptions } from '@ahpd/sdk';
import type { AntigravityCapabilities } from '../antigravity.js';
import type { TypedAnswer } from '../mapping.js';
import type { AcpConnection, AcpOptions, AcpTurn, ConfirmationOption, PermissionAnswer, WatchedSession, WatchedTurn } from '../types.js';
import type { ClientCalls } from './clientcalls.js';
import type { Choice, Config } from './config.js';
import type { Handlers } from './handlers.js';
import type { SessionLogins } from './logins.js';
import type { Opening } from './opening.js';
import type { Turn } from './turn.js';

/** Whether a session was offered the host's own tools, and why not when it was not. */
export type HostToolsAnswer = { available: true } | { available: false; reason: string };

/** A turn handed while the server ran another: what `sendMessage` was handed. */
export interface PendingTurn {
  turnId: string;
  text: string;
  model?: Chosen | undefined;
  from?: MessageFrom | undefined;
  attachments?: MessageAttachment[] | undefined;
  options?: TurnOptions | undefined;
  /**
   * Settled once the server holds the session for this turn: resolved when the
   * turn's open answered, rejected with the turn's own failure when the turn
   * ended before its server had it. A turn a stop dropped before it ran is
   * never settled, as the one it waited behind says whether the session is up.
   * What `sendMessage` returned.
   */
  handed?: { resolve: () => void; reject: (error: Error) => void } | undefined;
}

/**
 * One terminal this session opened for the server.
 *
 * A terminal outlives the call that made it - an agent starts a server or a
 * watch and goes on - which is what makes it background work once the call has
 * ended. A row says when the work started and the line it runs, so both are
 * kept beside the handle rather than read back from the host's channel.
 */
export interface HeldTerminal {
  handle: OpenedTerminal;
  /** The most bytes of output a read hands back, as the request that opened it asked. */
  outputByteLimit?: number;
  /** Whether the process has exited. */
  exited?: boolean;
  /** When the host opened it, as the row's `startedAt`. */
  openedAt: string;
  /** The command and its arguments, as one line. */
  command: string;
  /**
   * The id its row was reported under, while the row stands.
   *
   * Also what makes a removal happen once: an exit and a release can both come,
   * and the second one finds nothing left to remove.
   */
  listed?: string;
}

/**
 * Everything an area of a session reaches for, in one object.
 *
 * Built once in `acpSession` and handed to every area's factory, the way the
 * host hands one to its own. A `let` in the closure that crosses into another
 * file is a field here, and it is read as `ctx.<name>` where it is used rather
 * than copied onto a factory's own scope at construction - so the order the
 * areas are built in never matters and nothing is frozen.
 */
export interface SessionContext extends Config, Handlers, Opening, Turn, ClientCalls, SessionLogins {
  /** The backend's identity and wiring. */
  options: AcpOptions;
  /** What this particular session was told. */
  start: Start;
  /** One-shot first-prompt provenance; never restored after prompt dispatch, rewind or backend death. */
  neverSpoken: boolean;
  /**
   * How this session tells its agent the modes the server named.
   *
   * The agent's schema lists a preset's modes until a session of it hears the
   * server's own, so this is where the next session a client sets up for the
   * same agent reads the list the server last gave.
   */
  heardModes: ((modes: { id: string; name: string }[]) => void) | undefined;
  /**
   * The thinking levels each model offers, by model id, as the sessions of
   * this agent heard them from their servers.
   *
   * The agent's, shared by its sessions: a server names the levels of the model
   * in force, so the levels of a model are known once a session has run on it,
   * and every session lists them on that model from then on.
   */
  levels: Map<string, Choice[]>;
  /** Models whose levels have already been heard from a live server, so a later probe does not overwrite them. */
  liveLevels: Set<string>;
  /** The provider id this session reports, the backend's own or `acp`. */
  provider: string;
  /**
   * The tools this session may offer, the host's own and its clients'.
   *
   * What the host handed at the session's start, and what it replaces whole
   * whenever a client announces what it provides or stops being active. A
   * client's tool carries an owner, which is what a call the agent reports for
   * one is recognised by.
   */
  offering: BoundTool[];
  /** Say one thing on one channel, to every client watching it. */
  emit: Emit;
  /** The directory the server works in, ACP's `cwd`. */
  cwd: string;
  /** Whether a path is one this session was given to work in. */
  inside: (path: string) => boolean;
  /**
   * Set the chat's `modifiedAt`, and its record's with it.
   *
   * Set where the protocol's reducer sets it and nowhere else: to a turn's
   * start as it starts, and to its start plus its duration as it ends.
   */
  setModifiedAt: (at: string) => void;
  /** `SessionStatus`: 8 is in progress, 4 waits on a person and 1 is idle. */
  status: () => number;
  /** The config values in force, by key. `session/configChanged` merges into this. */
  values: Record<string, unknown>;
  /** Finished turns. The running one is `active` and is deliberately not here. */
  turns: Bag[];
  /** What the host offered until the server reports its own. */
  seeds: Bag[];
  /** The commands the server last advertised, as the built-in skills container a client draws. */
  commands: Bag[];
  /**
   * The MCP servers the host configured for this session, as the customizations
   * a client reads, so a targeted token can name one. Their state is what this
   * bridge knows: ACP reports nothing about a server once a session opened.
   */
  servers: Bag[];
  /** Everything this session publishes as its customizations: seeds, servers, then commands. */
  published: () => Bag[];
  /**
   * The pass-through each configured HTTP server is reached by, by name: opened
   * once and kept across a server that died, so the agent's URL stays good.
   */
  proxies: Map<string, ProxyEndpoint>;
  /** The token a client aimed at each server, by name, which its proxy sends upstream. */
  serverTokens: Map<string, string>;
  /** Managed Hightea credentials by server and turn, private to this session's proxy. */
  managedServerTokens: Map<string, Map<string, { token: string; deliveryId: string; expiresAt: number }>>;
  /**
   * The held pass-through calls waiting on a token for each server, by name.
   *
   * A token that arrives for a server wakes every call holding on it, and each
   * one answers the pass-through with the token so its request goes again.
   * A hold that is ended instead wakes with nothing, and its request is
   * answered the 401 it was refused with.
   */
  holdWaiters: Map<string, Set<(token: string | undefined) => void>>;
  /** Each server's RFC 9728 metadata, found once on its first refusal, by name. */
  resources: Map<string, Bag>;
  /**
   * The modes the server named, once it has.
   *
   * ACP only names them on `session/new` and `session/load`, so a session that
   * has not opened yet cannot honestly report an enum for them; the agent's
   * own schema carries the property without one.
   */
  modes: SessionModeState | undefined;
  active: Bag | undefined;
  /**
   * #38705: whether the running turn's prompt has actually begun.
   *
   * `active` is taken the moment the host says a turn - before the server is
   * even brought up - so a server that never comes up leaves a turn every
   * client is shown as running and nothing can end. What a client is shown as
   * `activeTurn` is this flag beside it, never the claim alone.
   */
  promptBegun: boolean;
  /**
   * The turns handed while the server ran another, in the order they came,
   * each prompted once the turn in front of it is over: a session runs one
   * prompt at a time, as the reference agent runs each send after the one
   * before it. The host said each start, so the turn it took the place of in
   * every client's state runs on here.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L1810-L1814
   * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-chat/reducer.ts#L358-L387
   */
  pendingTurns: PendingTurn[];
  /** The turns a later one took the place of, which run on and end in no history. */
  replaced: Set<string>;
  /** The running turn's mapping, so an update knows what it belongs to. */
  mapping: AcpTurn | undefined;
  /**
   * The id of the running turn when the server started it itself, which its
   * updates mark with `_meta['ahpd/agentTurn']`; undefined for a turn the
   * host sent and when nothing runs.
   */
  agentTurnId: string | undefined;
  /**
   * How many of the server's updates arrived outside every turn and outside a
   * load, which no client can be shown: counted and logged, never dropped
   * without a word.
   */
  outsideTurn: number;
  /** How many of those the next prompted turn has already told the person, so each is said once (#41364). */
  outsideTurnShown: number;
  /** When an update outside every turn was last logged: logged at most once a minute, with the running count. */
  outsideTurnWarnedAt: number | undefined;
  /**
   * Turns the server started itself while a turn the host sent was still
   * ending here, which the server had already answered, in the order they
   * started: each one's updates are held, in order, and said once the turn
   * before it has ended, so none is mapped into a turn that is not its own.
   * `ended` says its own end is among them.
   */
  heldAgentTurns: { turnId: string; updates: (() => void)[]; ended: boolean }[];
  /** The server's own turns this bridge ended, the latest few: a late update or end for one is expected, not unknown. */
  endedAgentTurns: Set<string>;
  /**
   * The server's updates waiting behind content the host is keeping, in the
   * order they came, and how many wait: a chunk that carries bytes is kept
   * through the host's port before its part is said, and every update after
   * it waits its turn. A turn ends, and a load's record is made, once it has
   * settled.
   */
  keeping: Promise<void>;
  waiting: number;
  /** How many contents this session has had the host keep, which names each. */
  keptCount: number;
  /**
   * The session's cumulative cost as of the last `usage_update` read, which is
   * what the next turn counts from.
   *
   * ACP reports a cost for the whole session rather than for a turn, so a turn
   * can only be told what it spent by the change since it opened.
   */
  cumulative: number | undefined;
  /** The connection this session spawned, once it has one. */
  live: AcpConnection | undefined;
  /** Current successful opening only; the native ID itself may survive a failed replacement. */
  successfulOpening: { connection: AcpConnection; opening: Promise<{ connection: AcpConnection; sessionId: string }> } | undefined;
  /** The server's own id for this conversation, once `session/new` answered. */
  acpSessionId: string | undefined;
  /**
   * The `_meta` the server put on its answer to opening that conversation
   * (`session/new`, `session/load` or `session/resume`), kept whole.
   *
   * Only the server knows what it did on opening: a bridge that resumed a
   * transcript it already held on `session/new` says so here, and a client
   * moving a conversation onto this host reads it off the session's state as
   * the proof the move carried (#37272).
   */
  openedMeta: Record<string, unknown> | undefined;
  /**
   * Whether this session was offered the host's own tools, as the last opening
   * decided it, with the reason when it was not. Published in the summary's
   * `_meta` as `ahpd.hostTools` and the fork's existing `ahpd/hostTools`.
   * It is absent when the host offers its sessions no tools.
   */
  hostTools: HostToolsAnswer | undefined;
  /**
   * How many ACP updates this bridge dropped since the server process started.
   *
   * An update for another ACP session id and one from a server the session let
   * go of are dropped with nothing else to show for it.
   */
  droppedUpdates: number;
  /** Whether the server said it can be asked to close that conversation. */
  closes: boolean;
  /**
   * Whether the server said it can be handed a conversation back by its id.
   *
   * The handshake's `loadSession`, kept because a chat is offered as movable
   * only where a move would work: a server without it holds its conversations
   * in the process, so one here could not be picked up again.
   */
  loads: boolean;
  /**
   * Whether the server said it can take a conversation back without replaying it.
   *
   * The handshake's `sessionCapabilities.resume`. A server with it is asked for
   * the session rather than handed the whole conversation again, which is what
   * a client that already holds the turns wants - and the only way to continue
   * a conversation on a server that has no `loadSession` at all.
   */
  resumes: boolean;
  /**
   * Whether the server said it can copy a conversation into a new one.
   *
   * The handshake's `sessionCapabilities.fork`, which is UNSTABLE in ACP and
   * absent from most servers. Read per session because it is the server's own
   * answer, and what decides whether a turn has a fork point at all.
   */
  forks: boolean;
  /**
   * Whether the server's `initialize` response advertised the ACP v1
   * pre-standard `_session/steering` extension (`_meta.steering.supported`).
   * `undefined` until the first `initialize` answers.
   */
  steers: boolean | undefined;
  /** What the server said it can take in a prompt, once its `initialize` answer has said it. */
  promptCapabilities: PromptCapabilities | undefined;
  /** Vendor-specific `_meta.antigravity` capabilities learned on `initialize`. */
  antigravity: AntigravityCapabilities;
  /**
   * Leading Antigravity `⚠ agent executor error:` text chunks held until
   * `end_turn` (or flushed immediately if normal output/tool calls follow), so
   * live clients and snapshots never disagree on synthetic error prose.
   */
  heldExecutorChunks: { update: SessionUpdate; at: number; text: string }[];
  /**
   * The updates a server replayed while this session was opening.
   *
   * A `session/load` answers with the whole conversation before its response,
   * and those updates are earlier turns rather than part of whichever turn
   * happened to ask for the server.
   */
  replay: SessionUpdate[];
  /** Whether the session is opening, so an update it sends is replay. */
  loading: boolean;
  /**
   * Whether the current open is reopening after failing over to another login.
   *
   * Two logins may hold isolated profile stores (e.g. separate `HOME` folders),
   * so a `NOT_FOUND` on `session/resume` or `session/load` — or a server that
   * cannot resume — falls back cleanly to `session/new` while preserving prior
   * host turns on screen.
   */
  switchingLogin: boolean;
  /** The one opening, shared by every caller, so one server is spawned. */
  opening: Promise<{ connection: AcpConnection; sessionId: string }> | undefined;
  /**
   * The server the last failed open spawned, the command it ran and the PATH
   * it ran with, absent for a server in a machine, kept until the turn that met
   * the failure has said them: an open that fails is let go of before the turn
   * hears of it, and a server
   * that could not find what it runs is answered by its command, its PATH and
   * its trace.
   */
  failedOpen: { connection: AcpConnection; command: string; path: string | undefined } | undefined;
  /**
   * What the record said when this session's server was last spawned, as one
   * string to compare.
   *
   * Read as the session is created, which is when its first server is built,
   * and empty for a backend that has no record behind it.
   */
  startedWith: string;
  /** Whether a client asked to stop, read when the prompt settles. */
  cancelRequested: boolean;
  /**
   * The clock a stop armed for the turn the server was told to stop, while it
   * waits for the server's own answer to end that turn (#38889).
   */
  stopBound: { turnId: string; timer: ReturnType<typeof setTimeout> } | undefined;
  /** Whether the session was disposed, after which no turn starts. */
  disposed: boolean;
  /** Why the last turn failed, or nothing. Cleared when a turn starts. */
  error: string | undefined;
  title: string;
  /**
   * Whether a person named this session themselves.
   *
   * An agent may call a conversation what it likes until somebody says
   * otherwise; after that the name is theirs, and the agent's next idea for it
   * is read as nothing to do.
   */
  renamed: boolean;
  /** Whether the title is one a local command suggested, which the first real message replaces. */
  provisional: boolean;
  /** The catalogue's record of this session, once the server has named it. */
  record: WatchedSession | undefined;
  /** The turn being watched, while one runs. Kept for the transcript. */
  watchedTurn: WatchedTurn | undefined;
  /**
   * The permissions the server is waiting on a person for, by tool call id.
   *
   * Held because the ACP request is answered from here: `confirm` settles the
   * promise the request is awaiting, which is what sends the reply back.
   */
  permissions: Map<string, {
    /** The input-needed entry id a client answers by. */
    requestId: string;
    /** The option an approval with no option picked selects, when the server offered a once option. */
    allow?: string;
    /** The option a refusal with no option picked selects, when it offered a once option. */
    reject?: string;
    /** The options the call offers of its own, a mode switch's buttons. */
    offered: ConfirmationOption[];
    /** Whether the call was said running before its question, which a refusal puts back. */
    readied: boolean;
    /** The input-needed entry said for it, which the session's state lists while it stands. */
    entry?: Bag;
    settle(answer: PermissionAnswer): void;
  }>;
  /**
   * The terminals this session opened for the server, by the server's own id,
   * and whether each one's process has exited.
   */
  terminals: Map<string, HeldTerminal>;
  /**
   * The questions the server is waiting on a person for, by the request id.
   *
   * Held the way `permissions` is, and for the same reason: the ACP request is
   * answered from here. What is a person's here is the form's own fields, so
   * only the answers they name are handed back as content.
   */
  /** The questions the server is waiting on a person for, by the request id. */
  elicitations: Map<string, {
    /** The fields the server asked for, so an answer carries nothing else. */
    fields: Set<string>;
    /** Where each question open to an answer of its own takes a typed one, and whether it offers `None of the above`. */
    typed: Map<string, TypedAnswer>;
    /** The input-needed entry said for it, which the session's state lists while it stands. */
    entry?: Bag;
    settle(answer: CreateElicitationResponse): void;
  }>;
  /** The last context-window report heard from `usage_update`, mirrored into `sessionState._meta['ahpd.context']`. */
  context: Bag | undefined;
  /** The last model reported via `PromptResponse._meta.quota.model_usage`, used when the server exposes no model config. */
  reportedModel: string | undefined;
  /** Record a new `ahpd.context` figure on the session and emit `session/metaChanged` if it moved. */
  noteContext: (context: Bag) => void;
  /** The active model id of this session (configured model, or last model reported by `_meta.quota`). */
  activeModel: () => string | undefined;
  /** The quota snapshots currently known for this session's account, or nothing. */
  planSnapshots: () => QuotaSnapshots | undefined;
  /** The account metadata currently known for this session's account, or nothing. */
  planAccount: () => ConnectorAccount | undefined;
  /** Emit `session/metaChanged` if this session's plan/account metadata moved. */
  sayMeta: () => void;
  /** Keep this session's watched registration aligned when `ctx.login` changes. */
  syncPlanKey: () => void;
  /** Read this session's account plan through the row's usage command, at most once a minute per account. */
  readAccountPlan: () => Promise<void>;
}
