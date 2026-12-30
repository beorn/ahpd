/**
 * The catalogue: what the server lists, and what this bridge watched itself.
 *
 * ACP grew a `session/list`, and where a server advertises it that list is the
 * authority on which sessions exist. Where it does not, the only honest answer
 * is the sessions this process opened and watched - not a guess at what a
 * server might have on disk somewhere. Both paths end in the same `Listed` row,
 * so a client cannot tell which one answered except by what it says.
 *
 * The registry is process-wide and keyed by provider and the server's own
 * session id, because `list()` and `transcript()` are asked on the agent, which
 * has no handle on the session `create` returned. A session is never removed
 * when it closes: the ACP server still holds the conversation and the
 * catalogue row still needs its transcript, so only the live connection goes.
 */

import { isAbsolute } from 'node:path';
import { RequestError } from '@agentclientprotocol/sdk';
import type { AgentCapabilities, SessionInfo, SessionUpdate } from '@agentclientprotocol/sdk';
import { bag, childEnvironment, machineBase, str, uriOf } from '@ahpd/sdk';
import type { Bag, Listed, SessionAt, SessionMachine } from '@ahpd/sdk';
import { connectAcp } from './connection.js';
import { connectEmbeddedClaude, embeddedClaudeEntry } from './embedded-claude.js';
import { replayedTurns } from './transcript.js';
import type { AcpConnection, AcpConnectionOptions, AcpHandlers, AcpOptions, WatchedSession } from './types.js';

/**
 * The sessions this process watched, by provider and the server's own id.
 *
 * Keyed on both because one host serves several providers and two servers are
 * free to name a session the same thing; the pair is what the bridge actually
 * knows. A resumed session keeps whatever it already recorded rather than
 * starting the transcript over, which is why `watchSession` returns the
 * existing record when there is one.
 */
const watched = new Map<string, WatchedSession>();

/**
 * The rows of the chats this process read and did not watch, by provider and
 * the server's own id.
 *
 * A read answers one caller and keeps no turns, but a server that cannot list
 * its own sessions answers a listing from `watchedRows`, and a chat opened from
 * that listing must not vanish from it after the read (#45969).
 */
const readRows = new Map<string, { provider: string; row: Listed }>();

/**
 * Where the server last said each of its sessions lives.
 *
 * A `session/list` carries a `cwd` for every conversation it names, and some
 * servers find a conversation by it: asked to load a session with a folder the
 * conversation never had, one of them finds nothing and replays nothing, so a
 * read that used the daemon's own folder would answer blank. Remembering what the
 * server said is what lets the read ask the way the server can answer.
 */
const placeOf = new Map<string, string>();

/**
 * Where each session the server listed ran, by provider and the server's id.
 *
 * A listing reads one server per machine, and a session that ran in a machine
 * is loaded and deleted there too: a `session/load` that reached this host
 * would find nothing, because the conversation is the store of the server
 * inside the machine. What a listing learned is kept until a delete forgets
 * it, so a replay or a find of a listed row reaches the machine the same way
 * the listing did.
 */
const machineOf = new Map<string, SessionMachine>();

/**
 * The machines and host the last listing of one record was asked for.
 *
 * A find is the same listing a call to `list` is, and it is not handed the
 * machines itself. Kept here by the record that asked, so a find reads where
 * the listing read, and answers the row that listing would have answered.
 */
const locations = new WeakMap<AcpOptions, { machines?: SessionMachine[]; host?: boolean }>();

/**
 * The records whose host listing failed, with what the server was spawned
 * from and when to spawn it again: one retry policy for every failure.
 *
 * A record that keeps no session has its listing fail for any reason here: its
 * command may exist only in a machine, so a host listing of one is a failure
 * that says nothing about the server, and while it waits it answers from the
 * watched rows. A record that keeps sessions is the host's to list at every
 * pass, so only a server that died before it answered the handshake waits -
 * its env file gone, its command exiting at once (#37753) - and a read while
 * it waits is answered with the same failure. A server that answered the
 * handshake and then failed its listing waits too (#40013): nearly always the
 * same death, only one the race below saw settle too late to name, and with a
 * machine scope to answer the read it cost a spawn of a dead server at every
 * read - ten thousand exits an hour across a dozen backends - for nothing.
 *
 * Asked again at every read, either would spawn and fail a subprocess each
 * time, with a line each. A read before `retryAt` spawns nothing; the wait
 * doubles from a minute up to fifteen with each failure, one line per spawn,
 * so a failure that heals - a command back after a switch, a token file
 * minted again at the same path - heals by itself rather than leaving the
 * record on stale rows. A changed input or a listing that answers clears it.
 * The inputs are compared rather than the record itself, because an edit
 * updates the record `open` was handed in place (`sdk/src/agents/channel.ts`).
 */
const hostRetry = new WeakMap<AcpOptions, { inputs: string; error: unknown; failures: number; retryAt: number }>();

/** The first wait after a host listing failed, doubled at each failure after it. */
const HOST_RETRY_FIRST_MS = 60_000;
/** The longest wait between spawns of a host listing that keeps failing. */
const HOST_RETRY_MOST_MS = 15 * 60_000;

/** The listing connections whose server answered the handshake, so a later failure is not taken for a death before it. */
const handshaken = new WeakSet<AcpConnection>();

/** The reasons a record could not be used that were said already, as the lines about its machines are. */
const saidUnusable = new WeakMap<AcpOptions, Set<string>>();

/**
 * What the record behind these options says now, for the server a read is about to spawn (hh #43443).
 *
 * The host keeps an agent when its record is rewritten, and a session's turn reads the record again (`presetOf`). After an
 * account move, a server spawned for a read from the options of the opening would still open the old account, where codex
 * also writes to the copy of the conversation left behind. Only what is spawned on this host follows the record: what
 * this file remembers stays with the options of the opening, which the agent's sessions share, and a read that is out
 * during a rewrite ends on the server it began on. A server in a machine starts from the options of the opening, as ever.
 *
 * A record that cannot be used refuses the read, and the log says why once until it can be used again: the server it
 * named before would answer for the wrong account.
 */
const recordNow = (options: AcpOptions): AcpOptions => {
  try {
    const now = options.presetOf?.() ?? options;
    saidUnusable.delete(options);
    return now;
  }
  catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    if (firstWordOn(saidUnusable, options, why)) {
      options.log?.(`${options.provider ?? 'acp'}: its record cannot be used (${why}), so no server is asked for its sessions`, 'error');
    }
    throw error;
  }
};

/**
 * A run of finds can visit hundreds of sessions on one record before yielding (#48826).
 * Read the record every time for account moves, but build and sort the host environment once.
 * Neither string may be logged, since `env` may hold a secret.
 */
const listingInputs = new WeakMap<AcpOptions, { record: string; childEnv: AcpOptions['childEnv']; inputs: string }>();

const spawnInputsOf = (opened: AcpOptions): string => {
  const options = recordNow(opened);
  const command = [options.command, options.args ?? [], options.cwd ?? process.cwd(), process.env.AHPD_PLUGIN_ROOT];
  const env = catalogueEnvironment(options.env, options.sessionIdEnv).env;
  const record = JSON.stringify([...command, env]);
  const known = listingInputs.get(opened);
  if (known?.record === record && known.childEnv === options.childEnv) return known.inputs;
  const base = options.childEnv?.() ?? childEnvironment(process.env).env;
  const inputs = JSON.stringify([...command, Object.entries({ ...base, ...env }).sort()]);
  listingInputs.set(opened, { record, childEnv: options.childEnv, inputs });
  if (known === undefined) setImmediate(() => listingInputs.delete(opened));
  return inputs;
};

/**
 * The machine lines one record has already said.
 *
 * A listing runs at every client connect, while a machine that is stopped,
 * suspended or gone stays so for as long as the record lives. Kept per record
 * and machine, as the host failure above is, so each line is said once rather
 * than at every listing. A new record is a new object and says it again, which
 * is what a machine started or made since the last record needs.
 *
 * `saidOnMachine` holds the line about a machine that cannot be listed, and
 * `failedOnMachine` the line about a listing that failed. Two sets, so a
 * machine that starts later still says why its listing fails.
 */
const saidOnMachine = new WeakMap<AcpOptions, Set<string>>();
const failedOnMachine = new WeakMap<AcpOptions, Set<string>>();

/** Whether this record has not yet said a line of this kind about this machine. */
const firstWordOn = (said: WeakMap<AcpOptions, Set<string>>, options: AcpOptions, machine: string): boolean => {
  const machines = said.get(options) ?? new Set<string>();
  said.set(options, machines);
  if (machines.has(machine)) return false;
  machines.add(machine);
  return true;
};

const keyOf = (provider: string, id: string): string => `${provider}\n${id}`;

/**
 * The JSON-RPC code the protocol's own `RequestError.resourceNotFound` carries.
 *
 * Which is how a server says a session is not there. Spelled here rather than
 * taken off the class because the bridge talks to a server over the wire and
 * only ever sees a code, and this one is the protocol's to mean that by.
 */
const NOT_FOUND = -32002;

/**
 * Only the requested native thread's unmaterialized rollout, never a generic internal error.
 *
 * Codex 2.8.0 says it in JSON-RPC `data.details` and leaves the message the generic "Internal error", so the cause
 * is read from both places (#42317).
 */
export function isNoRollout(error: unknown, id: string): boolean {
  const value = bag(error);
  if (value.code !== -32603) return false;
  const said = `no rollout found for thread id ${id}`;
  const message = str(value.message);
  if (message !== undefined && message.endsWith(said)) return true;
  const details = str(bag(value.data).details);
  return details !== undefined && details.includes(said);
}

/** The listing connection a provider holds, by the options that opened it. */
const listings = new WeakMap<AcpOptions, Listing>();

/**
 * How long a provider's listing connection waits after its last read before it
 * goes, unless the record's `listingIdleMs` says otherwise: no time at all,
 * the connection closed once the read is done, as VS Code's Codex disposes of
 * the connection it opens for an action when the action ends.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2521-L2550
 */
const IDLE_MS = 0;

/** One provider's held connection to the server that lists its sessions. */
interface Listing {
  connection: AcpConnection;
  inputs: string;
  /** The reads in flight on it. */
  reads: number;
  /** Armed once the last read in flight settles, and disarmed by the next one. */
  idle?: NodeJS.Timeout | undefined;
  /** The server of a rewritten record is held in its place, so the last read still out here closes this one. */
  replaced?: boolean;
}

/**
 * How long one listing answers repeated reads of the same store and folder.
 *
 * ACP 1.6.0 cannot be asked about one session, so every `find` of an id this
 * server does not have is the whole of that server's catalogue, paged to the
 * end. A client opening a run of sessions - a stale list, a link to each of
 * several conversations - asks for one id after another, and each of those is
 * that listing again unless the rows it read are kept a moment.
 *
 * A direct lookup missing from settled rows refreshes them once. A window of 0
 * joins only the listing in flight.
 */
const FIND_FRESH = 30_000;

/** The rows a listing is reading, and the ones it read last. */
interface ListingRows {
  /** The listing in flight, so a find asking now joins it rather than starting one. */
  running: Promise<Listed[] | undefined> | undefined;
  /** When the rows landed, which is what the window above is dated by. */
  at: number;
  rows: Listed[] | undefined;
  expiry?: NodeJS.Timeout;
}

/** Host rows, scoped by record, spawn inputs and the folder sent to ACP. */
const listingRows = new WeakMap<AcpOptions, { inputs: string; records: Map<string | undefined, ListingRows> }>();

/** One row for a session this process watched, in the contract's spelling. */
const listedOf = (session: WatchedSession): Listed => ({
  id: session.id,
  title: session.title,
  createdAt: session.createdAt,
  modifiedAt: session.modifiedAt,
  workingDirectories: [session.cwd, ...session.additional].map((directory) => uriOf(directory)),
});

/**
 * One row for a session the server listed.
 *
 * ACP carries one timestamp, `updatedAt`, where the contract wants a creation
 * and a modification; the same instant answers both rather than a creation
 * invented out of nothing. A session the server gave no time is dated at the
 * epoch, as VS Code's Codex dates a thread with none, so it sorts as the
 * oldest. A session the server never titled is listed with an empty title,
 * which a client draws as an untitled session, as VS Code lists a provider's
 * session that has no summary.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L8202-L8204
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L6141-L6146
 */
const listedFrom = (info: SessionInfo): Listed => {
  const at = info.updatedAt ?? new Date(0).toISOString();
  return {
    id: info.sessionId,
    title: info.title ?? '',
    createdAt: at,
    modifiedAt: at,
    workingDirectories: [info.cwd, ...(info.additionalDirectories ?? [])].map((directory) => uriOf(directory)),
  };
};

/** Whether the handshake advertised the server's own catalogue. */
const listsSessions = (agentCapabilities: AgentCapabilities | undefined): boolean =>
  agentCapabilities?.sessionCapabilities?.list !== undefined && agentCapabilities.sessionCapabilities.list !== null;

/**
 * Whether the handshake advertised `session/delete`, by the options that read it.
 *
 * ACP owns the conversation, so whether there is a delete to send is the
 * server's own answer and only its handshake carries it. The agent's `delete`
 * reads this, which is why it is a getter rather than a property set once:
 * absent once a handshake said the server keeps its sessions, and a delete
 * that reads the handshake itself while none has been read.
 */
const deletesSessions = new WeakMap<AcpOptions, boolean>();

/**
 * Whether the last handshake for these options advertised `session/delete`,
 * and `undefined` while no handshake has been read.
 */
export const deletes = (options: AcpOptions): boolean | undefined => deletesSessions.get(options);

/** Whether these capabilities said the server supports `session/delete`. */
const deletesOf = (agentCapabilities: AgentCapabilities | undefined): boolean =>
  agentCapabilities?.sessionCapabilities?.delete !== undefined && agentCapabilities.sessionCapabilities.delete !== null;

/**
 * Whether the server behind these options advertised `session/fork`, as its
 * last handshake said, a listing's or a session's.
 *
 * What the agent's `chats.fork` is read from, so the host offers a fork only
 * for an agent whose server can make one, as VS Code's agents advertise fork
 * only where they can fork their chats. Nothing until a server has spoken.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgent.ts#L741-L742
 */
const forksSessions = new WeakMap<AcpOptions, boolean>();

/** Whether the last handshake for these options advertised `session/fork`. */
export const forks = (options: AcpOptions): boolean => forksSessions.get(options) === true;

/** Keep what one handshake said the server can do with its sessions. */
export const heardCapabilities = (options: AcpOptions, agentCapabilities: AgentCapabilities | undefined): void => {
  deletesSessions.set(options, deletesOf(agentCapabilities));
  const fork = agentCapabilities?.sessionCapabilities?.fork;
  forksSessions.set(options, fork !== undefined && fork !== null);
};

/** The rows the watched sessions answer with, in the order they were opened. */
export const watchedRows = (provider: string): Listed[] => {
  const rows = [...watched.values()].filter((one) => one.provider === provider).map(listedOf);
  // A chat read and never watched is still a row this process can name, and one
  // watched since is in `rows` already.
  for (const [key, one] of readRows) if (one.provider === provider && !watched.has(key)) rows.push(one.row);
  return rows;
};

/** Watch one session, creating the record or refreshing the one already held. */
export function watchSession(fields: {
  provider: string;
  id: string;
  cwd: string;
  additional: string[];
  title: string;
  /** The updates a load replayed, which are the session's earlier turns. */
  replay?: SessionUpdate[];
  /** The turns the host already held, for a resume no replay was sent for. */
  seed?: Bag[];
}): WatchedSession {
  const at = new Date().toISOString();
  const known = watched.get(keyOf(fields.provider, fields.id));
  /*
   * A watch moves no time of the record: a session opened, resumed or read is
   * not a session changed, as VS Code's Codex keeps a resume from moving its
   * thread's time. A turn moves `modifiedAt` as the reducer moves the chat's.
   */
  if (known !== undefined) {
    known.cwd = fields.cwd;
    known.additional = fields.additional;
    if (fields.title !== '') known.title = fields.title;
    prepend(known, fields.replay ?? [], at);
    hold(known, fields.seed ?? []);
    return known;
  }
  /*
   * A conversation the host already held is dated by its turns, the one
   * account of it that carries times: it began at its first turn's start and
   * last changed at its last turn's end, as the reducer dates a chat. ACP
   * lists one time, `updatedAt`, and a replay's updates carry none, so a
   * session with no held turns is dated by the moment it was made here.
   */
  const first = fields.seed?.[0];
  const last = fields.seed?.at(-1);
  const ended = typeof last?.startedAt === 'string' ? Date.parse(last.startedAt) + (typeof last.duration === 'number' ? last.duration : 0) : Number.NaN;
  const created: WatchedSession = {
    provider: fields.provider,
    id: fields.id,
    cwd: fields.cwd,
    additional: fields.additional,
    title: fields.title,
    createdAt: typeof first?.startedAt === 'string' ? first.startedAt : at,
    modifiedAt: Number.isFinite(ended) ? new Date(ended).toISOString() : at,
    turns: [],
    held: [],
  };
  watched.set(keyOf(fields.provider, fields.id), created);
  // Watched now, so the read row would be the same chat twice.
  readRows.delete(keyOf(fields.provider, fields.id));
  prepend(created, fields.replay ?? [], at);
  hold(created, fields.seed ?? []);
  return created;
}

/**
 * Keep the turns the host already held, when the record has none of its own.
 *
 * A resume is answered without a replay, so this is the only record of the
 * conversation this process will have: what the host held when it asked. A
 * record that already holds turns, watched or replayed, is left alone - a
 * `session/load` replay is the server's own account of the same conversation,
 * and keeping the host's as well would put every turn in twice.
 */
function hold(session: WatchedSession, seed: Bag[]): void {
  if (seed.length === 0 || session.turns.length > 0 || session.held.length > 0) return;
  session.held = [...seed];
}

/**
 * Put a server's replay in front of the turns this process watched.
 *
 * What `session/load` sends is the conversation that was already had, so it
 * belongs ahead of anything watched since. A record that already holds turns is
 * left alone: every one of them came from an earlier replay or from this
 * process watching, so a second load is saying the same conversation again and
 * putting it in would read as one happening twice.
 */
function prepend(session: WatchedSession, replay: SessionUpdate[], at: string): void {
  if (replay.length === 0 || session.turns.length > 0) return;
  session.turns.push(...replayedTurns(replay, at));
}

/**
 * One session's record for a read: what a load replayed, held for the caller
 * that asked and not kept by this process.
 *
 * A read is not a watch. A record in `watched` lives until the chat is deleted,
 * so a chat read once kept its whole replay for the life of the process, and
 * the adapter's share of trial's memory was the chats anyone had ever opened,
 * watched or not (#45969).
 */
function readSession(fields: {
  provider: string;
  id: string;
  cwd: string;
  additional: string[];
  title: string;
  replay?: SessionUpdate[];
}): WatchedSession {
  const at = new Date().toISOString();
  return {
    provider: fields.provider,
    id: fields.id,
    cwd: fields.cwd,
    additional: fields.additional,
    title: fields.title,
    createdAt: at,
    modifiedAt: at,
    turns: replayedTurns(fields.replay ?? [], at),
    held: [],
  };
}

/** One watched session, or nothing when this process never opened it. */
export function watchedSession(provider: string, id: string): WatchedSession | undefined {
  return watched.get(keyOf(provider, id));
}

/**
 * Ask the server to delete a session, and drop what this process knew of it.
 *
 * Only a server whose handshake advertised `sessionCapabilities.delete` can be
 * asked, so the handshake is read first, on the connection the request goes
 * out on, as ACP has a client check the `initialize` answer before
 * `session/delete`. A server it shows keeping its sessions is sent nothing: the
 * delete says in the log that the server keeps its copy, as the host says for
 * an agent with no delete, and resolves, the agent's `delete` absent from then.
 * https://agentclientprotocol.com/protocol/v1/session-delete
 *
 * Both kinds of row go the same way. A session this process watched is the
 * bridge's own, but one the server listed is the server's, and the server is
 * what holds the conversation in either case; a bridge that only deleted what
 * it had opened would leave every listed row behind to be listed again.
 *
 * The record goes with the request, and so does the folder the listing
 * remembered. `catalogue` falls back to this record whenever the server lists
 * nothing, so a delete that removed the conversation but kept the row would
 * leave a catalogue offering a session no server can load - and a later read of
 * the same id would ask a server to load a session that is not there.
 *
 * A session the server says it does not have is deleted: the request refuses
 * with `resourceNotFound`, which is the protocol's own way of saying the thing
 * is not there, and a session deleted twice has to be one the bridge carries
 * out. Anything else is raised, because a conversation that would not go is a
 * delete that did not happen.
 */
export async function forgetSession(options: AcpOptions, provider: string, id: string, machine?: SessionMachine): Promise<void> {
  if (machine !== undefined) {
    await forgetInMachine(options, provider, id, machine);
    return;
  }
  const held = listingFor(options);
  try {
    await deleteThrough(held.connection, options, provider, id);
  }
  finally {
    idleClose(options, held);
  }
}

/**
 * One session deleted from a server that ran in a machine.
 *
 * The conversation is the store of the server inside the machine, so the
 * delete goes to a server spawned there the way the session's own was, rather
 * than to the listing server on this host, which never held it. That server is
 * spawned for this one delete and stopped after it.
 *
 * A machine the port no longer has took the conversation with it, so the
 * delete is done; a port that cannot reach its runtime throws, and so does the
 * delete.
 */
async function forgetInMachine(options: AcpOptions, provider: string, id: string, machine: SessionMachine): Promise<void> {
  const connection = await serverIn(options, machine, { update: () => {} });
  if (connection === undefined) {
    options.log?.(`${provider}: computer://${machine.id} is gone, and ${id} with it`);
    forgotten(options, provider, id);
    return;
  }
  try {
    await deleteThrough(connection, options, provider, id);
  }
  finally {
    await connection.close();
  }
}

const SESSION_AUTHORITY_ENV = new Set([
  'HAB_ACP_PID_PREFIX', 'HAB_ACP_SESSION_ID', 'HAB_ACP_SESSION_URI', 'HAB_ACP_CHAT_URI',
  'HAB_ACP_SPAWN_GUARD', 'HAB_SESSION_LAUNCH_ID', 'HAB_ID_TOKEN', 'HAB_ID_TOKEN_FILE',
  'AHPD_SERVICE_TOKEN_FILE', 'TRIBE_NAME',
]);

/** Catalogue processes read the provider's store without the session's custody or identity. */
const catalogueEnvironment = (env: AcpOptions['env'], sessionIdEnv: AcpOptions['sessionIdEnv']): Pick<AcpOptions, 'env'> => {
  if (env === undefined) return {};
  return { env: Object.fromEntries(Object.entries(env).filter(([name]) => name !== sessionIdEnv && !SESSION_AUTHORITY_ENV.has(name))) };
};

/**
 * One server spawned inside a machine, or nothing when the port no longer has
 * that machine.
 *
 * The spawn is spelled as a session's own is, in `session/opening.ts`: the
 * record's command and provider environment, and no `cwd`, because the session's
 * folder is this host's and the port uses the machine's own when none is
 * named. Every read that reaches a machine goes through here, so a listing, a
 * replay and a delete reach the same program the same way.
 */
async function serverIn(options: AcpOptions, machine: SessionMachine, handlers: AcpHandlers): Promise<AcpConnection | undefined> {
  if (embeddedClaudeEntry(options.command) !== undefined) return undefined;
  const spawn = await machine.computers.how(machine.id, {
    command: options.command,
    ...(options.args === undefined ? {} : { args: options.args }),
    ...catalogueEnvironment(options.env, options.sessionIdEnv),
  });
  if (spawn === undefined) return undefined;
  return connectAcp({
    command: spawn.command,
    args: spawn.args,
    ...catalogueEnvironment(spawn.env, options.sessionIdEnv),
    base: machineBase(options.childEnv?.()),
    ...(spawn.cwd === undefined ? {} : { cwd: spawn.cwd }),
    handlers,
    ...(options.log === undefined ? {} : { log: options.log }),
    ...(options.exitGraceMs === undefined ? {} : { exitGraceMs: options.exitGraceMs }),
    ...(options.startAnswerMs === undefined ? {} : { startAnswerMs: options.startAnswerMs }),
    ...(options.toolCallSilenceMs === undefined ? {} : { toolCallSilenceMs: options.toolCallSilenceMs }),
    ...(options.lastResortMs === undefined ? {} : { lastResortMs: options.lastResortMs }),
    ...(options.toolRequestBoundMs === undefined ? {} : { toolRequestBoundMs: options.toolRequestBoundMs }),
    ...(options.toolRequestBounds === undefined ? {} : { toolRequestBounds: options.toolRequestBounds }),
    ...(options.stderrBytes === undefined ? {} : { stderrBytes: options.stderrBytes }),
    ...(options.killGraceMs === undefined ? {} : { killGraceMs: options.killGraceMs }),
  });
}

/** The handshake, then `session/delete` where the server advertises it, over one connection. */
async function deleteThrough(connection: AcpConnection, options: AcpOptions, provider: string, id: string): Promise<void> {
  const handshake = await connection.initialize();
  heardCapabilities(options, handshake.agentCapabilities);
  if (deletes(options) !== true) {
    options.log?.(`${provider} keeps its own copy of a deleted session, so it may be listed again`);
    return;
  }
  try {
    await connection.deleteSession(id);
  }
  catch (error) {
    if ((error as { code?: unknown }).code !== NOT_FOUND) throw error;
  }
  finally {
    forgotten(options, provider, id);
  }
}

/** Discard this record's listings after its build or session state changes. */
export function invalidateListing(options: AcpOptions): void {
  const records = listingRows.get(options)?.records;
  if (records !== undefined) {
    for (const held of records.values()) clearTimeout(held.expiry);
    records.clear();
  }
  listingRows.delete(options);
}

/** Discard the deleted session's local record as well as its listing. */
const forgotten = (options: AcpOptions, provider: string, id: string): void => {
  invalidateListing(options);
  watched.delete(keyOf(provider, id));
  readRows.delete(keyOf(provider, id));
  placeOf.delete(keyOf(provider, id));
  machineOf.delete(keyOf(provider, id));
};

/**
 * One ACP server spawned for a read, with the handlers it was given.
 *
 * The spawn is spelled once because a read and a session must reach the same
 * program the same way, and a read that spelled it differently would be a
 * bridge that answered from a server the operator never configured.
 */
const server = (options: AcpOptions, handlers: AcpHandlers, cwd?: string): AcpConnection => {
  const connection: AcpConnectionOptions = {
    command: options.command,
    ...(options.args === undefined ? {} : { args: options.args }),
    ...catalogueEnvironment(options.env, options.sessionIdEnv),
    ...(options.childEnv === undefined ? {} : { base: options.childEnv() }),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.installHint === undefined ? {} : { installHint: options.installHint }),
    handlers,
    ...(options.log === undefined ? {} : { log: options.log }),
    ...(options.exitGraceMs === undefined ? {} : { exitGraceMs: options.exitGraceMs }),
    ...(options.stderrBytes === undefined ? {} : { stderrBytes: options.stderrBytes }),
    ...(options.startAnswerMs === undefined ? {} : { startAnswerMs: options.startAnswerMs }),
    ...(options.toolCallSilenceMs === undefined ? {} : { toolCallSilenceMs: options.toolCallSilenceMs }),
    ...(options.lastResortMs === undefined ? {} : { lastResortMs: options.lastResortMs }),
    ...(options.toolRequestBoundMs === undefined ? {} : { toolRequestBoundMs: options.toolRequestBoundMs }),
    ...(options.toolRequestBounds === undefined ? {} : { toolRequestBounds: options.toolRequestBounds }),
    ...(options.killGraceMs === undefined ? {} : { killGraceMs: options.killGraceMs }),
  };
  const embedded = embeddedClaudeEntry(options.command);
  return embedded === undefined
    ? connectAcp(connection)
    : connectEmbeddedClaude(embedded, connection, options.env?.CLAUDE_CONFIG_DIR, cwd ?? options.cwd ?? process.cwd());
};

/**
 * One session this process never watched, asked of the server that still has it.
 *
 * ACP keeps the conversation and hands it back through `session/load`, so a
 * session opened after a restart is read by replaying it: the same updates a
 * live turn would have mapped, split into the turns they were. One connection
 * for the read, because a read is not a session and must not leave a server
 * behind, and the turn that follows loads again rather than reusing it: a
 * connection's capabilities are fixed by the handlers it is spawned with, and
 * a read has no session to give it file, terminal or permission handlers.
 *
 * The load asks for the folder the server last said this conversation lives in,
 * because a server that keeps a conversation by its folder finds nothing when
 * asked with the daemon's. After a restart no list has said one, so the folder
 * the host recorded for the session comes next, then the configuration's own
 * folder, and the daemon's is the last one.
 *
 * `machine` is where the session ran, when the listing that named it said so:
 * the conversation is that machine's server's store, so the load is asked
 * there. A machine the port no longer has is a session no server holds, the
 * same answer as a load that found nothing; a port that cannot reach its
 * runtime throws, as the session's own spawn did.
 *
 * Undefined where the handshake did not advertise `loadSession` or the server
 * answers that it holds no such conversation, ACP's resource not found, the
 * same answer as for a session no server has. A server that does not start and
 * a load that fails otherwise raise the failure to the caller, as VS Code's
 * read of a session it knows lets one through.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotAgent.ts#L7933-L7939
 */
export async function loadedSession(
  options: AcpOptions,
  provider: string,
  id: string,
  recorded?: string,
  machine?: SessionMachine,
  neverSpoken?: boolean,
): Promise<WatchedSession | undefined> {
  const held = watchedSession(provider, id);
  if (held !== undefined) return held;
  const replay: SessionUpdate[] = [];
  let connection: AcpConnection | undefined;
  const cwd = placeOf.get(keyOf(provider, id)) ?? recorded ?? options.cwd ?? process.cwd();
  try {
    connection = machine === undefined
      ? server(recordNow(options), { update: (_sessionId, update) => { replay.push(update); } }, cwd)
      : await serverIn(options, machine, { update: (_sessionId, update) => { replay.push(update); } });
    if (connection === undefined) return undefined;
    const handshake = await connection.initialize();
    if (handshake.agentCapabilities?.loadSession !== true) return undefined;
    const loaded = await connection.loadSession({ sessionId: id, cwd, mcpServers: [] }).then(
      () => true,
      (why: unknown) => {
        if (bag(why).code === RequestError.resourceNotFound().code) return false;
        if (neverSpoken === true && replay.length === 0 && isNoRollout(why, id)) return 'unspoken' as const;
        throw why;
      },
    );
    if (!loaded) return undefined;
    if (loaded === 'unspoken') {
      // Do not register this exception in watched: a later read needs its own checked observation.
      const at = new Date().toISOString();
      return { provider, id, cwd, additional: [], title: '', createdAt: at, modifiedAt: at, turns: [], held: [] };
    }
    // A load names no title, so the record holds none, as an untitled row is listed.
    const record = readSession({ provider, id, cwd, additional: [], title: '', replay });
    readRows.set(keyOf(provider, id), { provider, row: listedOf(record) });
    return record;
  }
  finally {
    connection?.close();
  }
}

/**
 * The listing connection this provider holds, or a new one, for one read,
 * which `idleClose` ends.
 *
 * Keyed by the options rather than by the provider, because one process can
 * register the same provider twice with two different commands and each is its
 * own server. The options are the registration's own object, so the key is that
 * and nothing has to be spelled a second time to be equal to it.
 */
const listingFor = (options: AcpOptions): Listing => {
  const inputs = spawnInputsOf(options);
  const known = listings.get(options);
  if (known !== undefined && known.inputs === inputs) {
    known.reads += 1;
    if (known.idle !== undefined) clearTimeout(known.idle);
    known.idle = undefined;
    return known;
  }
  if (known?.reads === 0) dropListing(options, known);
  const held: Listing = { connection: server(recordNow(options), { update: () => {} }), inputs, reads: 1 };
  if (known !== undefined && known.reads > 0) known.replaced = true;
  listings.set(options, held);
  // A server that is gone cannot answer the next read, so it is not kept.
  void held.connection.ended.then(() => { dropListing(options, held); });
  return held;
};

/** Let a provider go of its listing connection, and stop the timer that would. */
const dropListing = (options: AcpOptions, held: Listing): void => {
  if (listings.get(options) !== held) return;
  listings.delete(options);
  if (held.idle !== undefined) clearTimeout(held.idle);
  void held.connection.close();
};

/**
 * How many pages of `session/list` one listing reads at most, unless the
 * record's `sessionListMaxPages` says otherwise, so a server that never stops
 * handing back cursors cannot hold a listing for ever: VS Code's Codex agent's
 * stop for its own paged listing.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexThreadList.ts#L15-L16
 */
const SESSION_LIST_MAX_PAGES = 50;

/** End one read, and arm the close of a connection no read is in flight on. */
const idleClose = (options: AcpOptions, held: Listing): void => {
  held.reads -= 1;
  if (held.replaced === true && held.reads === 0) void held.connection.close();
  if (listings.get(options) !== held || held.reads > 0) return;
  const idle = options.listingIdleMs ?? IDLE_MS;
  if (idle === 0) {
    dropListing(options, held);
    return;
  }
  if (held.idle !== undefined) clearTimeout(held.idle);
  const timer = setTimeout(() => { dropListing(options, held); }, idle);
  timer.unref();
  held.idle = timer;
};

/**
 * The sessions the server lists, or this process's own record when it cannot.
 *
 * The listing's connection serves every read made while it is held. It goes
 * once the read is done, as VS Code's Codex disposes of the connection it opens
 * for an action, or the record's `listingIdleMs` after the last read, and at
 * once when the server behind it dies.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2521-L2550
 *
 * Every session the server holds is asked for, with no folder named, as VS
 * Code's Codex agent lists every thread it holds: a conversation this host ran
 * in another folder is one of this agent's sessions all the same.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexThreadList.ts#L34-L40
 *
 * The pages are followed to the end, because `session/list` is paged and a
 * server holding more than one page of conversations is otherwise a bridge that
 * reports a list of only the ones it happened to be shown. The cursors handed
 * back are kept, and a cursor handed back a second time, or a page past the
 * record's `sessionListMaxPages`, ends the listing with what it read and a line
 * in the log, as VS Code's Codex agent stops its own.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexThreadList.ts#L42-L69
 *
 * A server that cannot be reached, or one whose listing fails, rejects with the
 * failure, logged, as VS Code's Codex agent answers a listing it cannot make so
 * the orchestrator asks again rather than reading an empty catalogue; the host
 * keeps the rows it last had for this agent and asks at its next read. The one
 * exception is the record that keeps no session at all: its command may exist
 * only in a machine, so a host listing of it says nothing about the server.
 * After that failure it answers from the watched rows until its record
 * changes, with one line, as the same answer for every read.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L8043-L8052
 *
 * `machines` is where the caller kept this backend's sessions, and `host`
 * whether one of them ran here. Absent `machines` is no kept session, and the
 * listing is the host's alone, as it always was. A machine is one spawn of the
 * record's command through the port the caller built; a machine the port no
 * longer has, or one whose listing fails, contributes nothing and the rest are
 * still read. The port's `state` is asked before a machine is spawned in: only
 * a running machine is read, and a stopped, suspended or gone one answers the
 * watched rows with one line for as long as the record lives. The rows every
 * machine lists are this answer, and a watched row answers when no server
 * listed at all.
 */
export function catalogueOf(
  options: AcpOptions,
  provider: string,
  machines?: SessionMachine[],
  host?: boolean,
): Promise<Listed[]> {
  return catalogue(options, provider, machines, host);
}

async function catalogue(
  options: AcpOptions,
  provider: string,
  machines?: SessionMachine[],
  host?: boolean,
  wanted?: string,
): Promise<Listed[]> {
  if (machines !== undefined || host !== undefined) {
    locations.set(options, {
      ...(machines === undefined ? {} : { machines }),
      ...(host === undefined ? {} : { host }),
    });
  }
  const rows = new Map<string, Listed>();
  let listed = false;
  for (const machine of machines ?? []) {
    let connection: AcpConnection | undefined;
    try {
      /*
       * Asked before the spawn: a machine that is stopped or suspended cannot
       * run the command, and one that is gone has nothing to reach. A port
       * with no state to read is spawned in as it always was.
       */
      let state: 'running' | 'stopped' | 'suspended' | undefined;
      if (machine.computers.state === undefined) state = 'running';
      else {
        try {
          state = await machine.computers.state(machine.id);
        }
        catch (error) {
          if (firstWordOn(saidOnMachine, options, machine.id)) {
            options.log?.(`${provider}: computer://${machine.id}: its state could not be read, so its sessions come from the watched rows: ${error instanceof Error ? error.message : String(error)}`, 'error');
          }
          continue;
        }
      }
      if (state !== 'running') {
        if (firstWordOn(saidOnMachine, options, machine.id)) {
          options.log?.(`${provider}: computer://${machine.id} is ${state ?? 'gone'}, so its sessions come from the watched rows`);
        }
        continue;
      }
      connection = await serverIn(options, machine, { update: () => {} });
      if (connection === undefined) {
        if (firstWordOn(saidOnMachine, options, machine.id)) {
          options.log?.(`${provider}: computer://${machine.id} is gone, so its sessions come from the watched rows`);
        }
        continue;
      }
      const read = await listedBy(options, provider, connection, machine);
      if (read === undefined) continue;
      listed = true;
      for (const row of read) if (!rows.has(row.id)) rows.set(row.id, row);
    }
    catch (error) {
      if (firstWordOn(failedOnMachine, options, machine.id)) {
        options.log?.(`${provider}: computer://${machine.id}: session/list failed: ${error instanceof Error ? error.message : String(error)}`, 'error');
      }
    }
    finally {
      await connection?.close();
    }
  }
  // No server on this host is wanted, so the record is not read for one.
  if (host === false) return listed ? [...rows.values()] : watchedRows(provider);
  const inputs = spawnInputsOf(options);
  const waiting = hostRetry.get(options);
  if (waiting !== undefined && waiting.inputs !== inputs) hostRetry.delete(options);
  const due = hostRetry.get(options);
  if (due !== undefined && Date.now() < due.retryAt) {
    // Waiting: a record that keeps sessions is answered with the failure, one that keeps none from the watched rows.
    if (machines !== undefined) throw due.error;
  }
  else {
    try {
      const wantedOnHost = wanted !== undefined && !rows.has(wanted) ? wanted : undefined;
      const read = await sharedListing(options, listedFolder(options), wantedOnHost, async () => {
        const held = listingFor(options);
        try {
          const read = await listedBy(options, provider, held.connection);
          hostRetry.delete(options);
          return read;
        }
        catch (error) {
          // The server's own death before it answered the handshake (#37753).
          const death = handshaken.has(held.connection)
            ? undefined
            : await Promise.race([held.connection.ended, Promise.resolve(undefined)]);
          dropListing(options, held);
          const message = error instanceof Error ? error.message : String(error);
          const diedEarly = death !== undefined && death === error;
          const failures = due !== undefined ? due.failures + 1 : 1;
          const waitMs = Math.min(HOST_RETRY_FIRST_MS * 2 ** (failures - 1), HOST_RETRY_MOST_MS);
          hostRetry.set(options, { inputs, error, failures, retryAt: Date.now() + waitMs });
          const what = diedEarly ? `server ended before initialize (${message})` : `session/list failed: ${message}`;
          options.log?.(`${provider}: ${what}; next spawn attempt in ${waitMs / 60_000} min`, 'error');
          throw error;
        }
        finally {
          idleClose(options, held);
        }
      });
      if (read !== undefined) {
        listed = true;
        for (const row of read) if (!rows.has(row.id)) rows.set(row.id, row);
      }
    }
    catch (error) {
      if (machines !== undefined || hostRetry.get(options)?.error !== error) throw error;
    }
  }
  return listed ? [...rows.values()] : watchedRows(provider);
}

/** The folder a listing on this host asks its server about: the record's own, where it names an absolute one. */
const listedFolder = (options: AcpOptions): string | undefined =>
  options.cwd !== undefined && isAbsolute(options.cwd) ? options.cwd : undefined;

/**
 * The rows one server lists, or nothing when its handshake advertises no
 * catalogue.
 *
 * The pages are followed to the end, because `session/list` is paged and a
 * server holding more than one page of conversations is otherwise a bridge
 * that reports a list of only the ones it happened to be shown. The cursors
 * handed back are kept, and a cursor handed back a second time, or a page past
 * the record's `sessionListMaxPages`, ends the listing with what it read and a
 * line in the log, as VS Code's Codex agent stops its own.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexThreadList.ts#L42-L69
 *
 * `machine` is where the server ran, when it ran in one: every session it
 * lists is remembered as that machine's, so a replay reaches the store that
 * holds the conversation rather than this host's store, which never did.
 *
 * A server on this host is asked about the record's own folder when the
 * record names an absolute one, which is the `cwd` filter ACP gives
 * `session/list`. Records on one account share the server's store (Codex keeps
 * every thread of an account in one CODEX_HOME), and the host gives a session
 * it has no record of to the first agent that listed it: asked about no folder,
 * every record lists every thread, and a thread made in one record's folder is
 * credited to whichever record loaded first. A record with no folder, or a
 * relative one ACP does not take, still asks about none, and a server in a
 * machine is asked about none, because the record's folder is this host's and
 * the machine runs it in its own. `at` asks about another folder instead, which
 * is how `findListed` reaches a session recorded outside the record's folder.
 */
const listedBy = async (
  options: AcpOptions,
  provider: string,
  connection: AcpConnection,
  machine?: SessionMachine,
  at?: string,
): Promise<Listed[] | undefined> => {
  const handshake = await connection.initialize();
  handshaken.add(connection);
  /*
   * What the server said it can do, kept for the agent's `delete` and
   * `chats.fork` rather than for this read: the handshake is the only place
   * `session/delete` and `session/fork` are ever advertised.
   */
  heardCapabilities(options, handshake.agentCapabilities);
  if (!listsSessions(handshake.agentCapabilities)) return undefined;
  const sessions: SessionInfo[] = [];
  const seenCursors = new Set<string>();
  const pagesMost = options.sessionListMaxPages ?? SESSION_LIST_MAX_PAGES;
  const asked = at ?? (machine === undefined ? listedFolder(options) : undefined);
  const folder = asked === undefined ? {} : { cwd: asked };
  let cursor: string | undefined;
  for (let pages = 1; ; pages += 1) {
    const page = await connection.listSessions(cursor === undefined ? folder : { ...folder, cursor });
    sessions.push(...page.sessions);
    const nextCursor = page.nextCursor ?? undefined;
    if (nextCursor === undefined) break;
    if (seenCursors.has(nextCursor) || pages >= pagesMost) {
      options.log?.(`${provider}: session/list stopped before the end of the catalogue after ${sessions.length} sessions (at most ${pagesMost} pages); some sessions may be missing`, 'warn');
      break;
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
  for (const info of sessions) {
    /*
     * A listing of another folder (`at`, a find for a session recorded there) never moves a session this server
     * already placed: a bridge that declares its session id answers every folder with that session, placed in the
     * folder asked about, and the host asks every agent about a stray record's folder. Moving it would load the
     * record's own conversation in that folder, where its transcript is not (hh: @dev/12 opened @dev/14's probe
     * folder on resume).
     */
    if (at !== undefined && placeOf.has(keyOf(provider, info.sessionId))) continue;
    placeOf.set(keyOf(provider, info.sessionId), info.cwd);
    if (machine !== undefined) machineOf.set(keyOf(provider, info.sessionId), machine);
  }
  return sessions.map(listedFrom);
};

/**
 * The machine a session the listing named ran in, or nothing where none did.
 *
 * What the caller that replays a session and the find that asks for its row
 * read to reach the store that holds it. Undefined is a session no listing has
 * named yet, which is read on this host as it always was.
 */
export const machineFor = (provider: string, id: string): SessionMachine | undefined => machineOf.get(keyOf(provider, id));

/**
 * The rows a host listing reads, shared by list and find.
 *
 * An in-flight read answers anyone in the same scope. Settled rows answer
 * until they expire, unless a find needs an id they did not hold.
 */
const sharedListing = (
  options: AcpOptions,
  folder: string | undefined,
  wanted: string | undefined,
  read: () => Promise<Listed[] | undefined>,
): Promise<Listed[] | undefined> => {
  const inputs = spawnInputsOf(options);
  let scope = listingRows.get(options);
  if (scope?.inputs !== inputs) {
    // The scope before is left as it is, so a listing still out there answers with what it read.
    scope = { inputs, records: new Map() };
    listingRows.set(options, scope);
  }
  const { records } = scope;
  const known = records.get(folder);
  const freshMs = options.findFreshMs ?? FIND_FRESH;
  if (known !== undefined) {
    if (known.running !== undefined) return known.running;
    if (performance.now() - known.at < freshMs
      && (wanted === undefined || known.rows === undefined || known.rows.some((one) => one.id === wanted))) {
      return Promise.resolve(known.rows);
    }
    clearTimeout(known.expiry);
  }
  const held: ListingRows = { running: undefined, at: 0, rows: undefined };
  const drop = (): void => {
    if (records.get(folder) === held) records.delete(folder);
  };
  const expire = (): void => {
    if (records.get(folder) !== held) return;
    const remaining = freshMs - (performance.now() - held.at);
    if (remaining > 0) {
      // A timeout over Node's limit would fire after 1 ms.
      held.expiry = setTimeout(expire, Math.min(Math.ceil(remaining), 2_147_483_647)).unref();
    }
    else drop();
  };
  const running = read().then((rows) => {
    // The record was cleared while this read ran - a session opened, closed or
    // deleted - so answer the rows read and keep none of them (#49338).
    if (records.get(folder) !== held) return rows;
    held.rows = rows;
    held.at = performance.now();
    held.running = undefined;
    expire();
    return rows;
  }, (error: unknown) => {
    drop();
    throw error;
  });
  held.running = running;
  records.set(folder, held);
  return running;
};

/**
 * One session's row, asked for by id.
 *
 * ACP 1.6.0 has no call that describes one session: `session/list` filters by
 * `cwd` and `cursor` and by nothing else, and `session/load` replays the whole
 * conversation to answer modes and config rather than a title, a time or a
 * folder. Listing is therefore the only way to a row, and it is one server's
 * listing rather than every agent the host has, which is what a missing id
 * costs here.
 *
 * The row is the row `catalogueOf` answers, and nothing else, because that is
 * the row `list` answers: a find that preferred the record of a session this
 * process is watching would answer a title or a time the listing does not have,
 * and the host would tell every client that row changed for a session that did
 * not. A server that does not list at all is answered from the watched records
 * by `catalogueOf` itself. If that listing fails, watched rows still answer
 * the find and the host's existing retry interval limits failed spawns.
 */
export async function findListed(options: AcpOptions, provider: string, id: string, at?: SessionAt): Promise<Listed | undefined> {
  const folder = at?.workingDirectory;
  // Only a direct lookup needs a new read when this folder lacks the id.
  const wanted = at?.fromListing ? undefined : id;
  const own = listedFolder(options);
  const recorded = folder !== undefined && isAbsolute(folder) ? folder : undefined;
  const embeddedRestore = recorded !== undefined && embeddedClaudeEntry(options.command) !== undefined;
  const where = locations.get(options);
  // Embedded Claude can list a reserved ID in any directory. A row from the
  // default directory would bind the restore to that directory's transcript.
  if (!embeddedRestore) {
    const scoped = recorded !== undefined && own !== undefined && recorded !== own;
    const rows = await catalogue(options, provider, where?.machines, where?.host, scoped ? undefined : wanted)
      .catch(() => watchedRows(provider));
    const row = rows.find((one) => one.id === id);
    if (row !== undefined || !scoped) return row;
  }
  if (recorded === undefined) return undefined;
  if (locations.get(options)?.host === false) return undefined;
  const due = hostRetry.get(options);
  if (due !== undefined && Date.now() < due.retryAt && due.inputs === spawnInputsOf(options)) return undefined;
  return (await sharedListing(options, recorded, wanted, () => listedIn(options, provider, recorded)))?.find((one) => one.id === id);
}

/**
 * The rows this host's server lists for one folder other than the record's.
 *
 * A listing asks about the record's own folder (`listedBy`), so a session the
 * host recorded in another one - a worktree, a subfolder - is in no listing,
 * and the host asks `find` about it with the folder it recorded. This is that
 * folder's listing, on the record's listing server. Nothing is asked while the
 * record's host spawn is backing off or its kept sessions all ran in machines;
 * a listing that fails throws, and the host keeps the record without a row.
 */
const listedIn = async (options: AcpOptions, provider: string, folder: string): Promise<Listed[] | undefined> => {
  const held = listingFor(options);
  try {
    return await listedBy(options, provider, held.connection, undefined, folder);
  }
  catch (error) {
    dropListing(options, held);
    throw error;
  }
  finally {
    idleClose(options, held);
  }
};

/**
 * Where this backend keeps a session's own state file.
 *
 * Nowhere: the ACP server owns the conversation and this bridge writes no file
 * of its own. Undefined is the contract's real answer for a backend that keeps
 * none, rather than a path to something that does not exist.
 */
export function stateFile(_id: string, _directory: string): string | undefined {
  return undefined;
}
