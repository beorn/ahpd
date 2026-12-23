import { AhpErrorCodes } from '@microsoft/agent-host-protocol';
import { idOf, Status } from '../sessions/catalog.js';
import { localPath } from '../resources/fileuri.js';
import { INTERNAL_ERROR, RpcError, sessionProviderAmbiguous } from '../rpc.js';
import { sessionOfAnnotations, chatIdFor, chatOfCanvas, chatUriFor, ownerUriOf, spaceOf } from './channels.js';
import { CLOSING, ENDINGS, turnedOff } from './common.js';
import { sessionOfChannel } from './sessiongc.js';
import type { Bag } from '../types/common.js';
import type { ProfileHandoff } from '../agents/profile-handoff.js';
import type { ProfileHandoffCheckpoint } from '../types/sessions.js';
import type { Agent } from '../types/agent.js';
import type { Connection } from '../types/host.js';
import type { Session } from '../types/session.js';
import type { StoredChat } from '../types/sessions.js';
import type { WireTurn } from '../types/wire.js';
import type { HostContext } from './context.js';
import type { Turn } from '@microsoft/agent-host-protocol';

/**
 * A live session let go while it is quiet, and brought back when something
 * needs it.
 *
 * A sleeping session is a catalogue row that is not in `sessions`, the same as
 * a session after a daemon restart: its chats, terminals, rule state and
 * automations stay, and only the agent behind it is closed.
 */
export interface Sleep {
  /** Whether a live session has nothing in hand, and so may sleep. */
  quiet(uri: string): boolean;
  /**
   * Let a session's agent go. Answers whether it slept. An archived session
   * gives its tree back as well, once it has stopped.
   *
   * `reason` is why the sleep is asked, `idle` where nothing says. An `idle`
   * sleep stops only a quiet session. An `archive` sleep is asked by a person,
   * so it also stops a resumable chat that has no conversation yet. An
   * `agentOff` sleep is its agent turned
   * off: a running turn is stopped, and nothing a client or a waker holds
   * keeps the session awake, nor a chat that cannot be resumed. A live session
   * that is refused is said in the log, with why.
   */
  sleep(uri: string, reason?: SleepReason): Promise<boolean>;
  /**
   * Put a session to sleep for its agent turned off once none of its chats
   * runs a turn: at once where none does, and else when its last turn ends.
   *
   * Answers `slept`, `deferred` for a session kept until its turns end, or
   * `refused`, which the sleep says in the log. Only the agent turned on again
   * drops a sleep that was deferred: a message a person queues meanwhile stays
   * pending through the sleep, and `runQueues` runs it then.
   */
  sleepAfterTurn(uri: string): Promise<'slept' | 'deferred' | 'refused'>;
  /** Drop a sleep `sleepAfterTurn` deferred, for a session whose agent is on again. */
  cancelSleepAfterTurn(uri: string): void;
  /**
   * Run the queues an agent turned off left waiting, now that `provider` is
   * on again: each chat of a session on it that holds a pending message
   * starts its head, its session woken first where it sleeps. A sleeping
   * session with nothing pending stays asleep. A session that cannot be woken
   * is said in the log.
   */
  runQueues(provider: string): Promise<void>;
  /** Finish a paused ACP profile handoff before enable can publish admission. */
  preparePausedProfile(provider: string, profile: string, replaceLive: boolean, handoff?: ProfileHandoff): Promise<void>;
  /** Write the session checkpoints before the agent record publishes the new profile. */
  stagePausedProfile(provider: string): Promise<ProfileHandoff>;
  /**
   * Bring a session that is not live back, resumed in place.
   *
   * Answers the session's name and the chat `chat` names, or its lead chat.
   * Calls for one session that arrive together share one resume. `sender` is
   * the connection that asked, when a client did.
   */
  wake(uri: string, chat?: string, sender?: Connection): Promise<{ uri: string; chat: Session }>;
  /**
   * Keep a session from sleeping until the answer is called. A waker holds it
   * from before its wake until the turn it woke the session for has begun.
   */
  hold(uri: string): () => void;
  /** Settles once every sleep begun has closed its agents and every resume begun has ended. */
  slept(): Promise<void>;
  /** Sleep each session quiet past the timeout, then reconcile the residency. */
  sweep(): void;
  /**
   * Move the session a channel belongs to to the newest end of the
   * residency's recency: when it starts, when a client subscribes to it and
   * when a turn starts in it.
   */
  touch(channel: string, connection?: Connection): void;
  /**
   * Let resident sessions go: each archived one, and then the least recent
   * while more are resident than `sessionResidencyLimit`.
   */
  reconcile(): void;
  /** One action on a channel, which moves its session's quiet time. */
  stirred(channel: string, action: Bag): void;
  /** Start the sweep's clock. */
  startSleep(): void;
  /** Stop the sweep's clock, for a host that is closing. */
  stopSleep(): void;
}

/**
 * Why a sleep is asked: a session quiet past its time or over the residency, an
 * archive, or the session's agent turned off.
 */
export type SleepReason = 'idle' | 'archive' | 'stop' | 'agentOff';

/** What a refusal names as the sleep it refused. */
const ASKED: Record<SleepReason, string> = { idle: 'its quiet', archive: 'its archive', stop: 'its stop', agentOff: 'its agent turned off' };

/** Minutes of quiet before a session sleeps, when `sleepAfterMinutes` is unset. */
const SLEEP_AFTER_MINUTES = 30;
/**
 * Sessions resident at most, when `sessionResidencyLimit` is unset.
 * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentSessionResidency.ts#L19
 */
const RESIDENCY_LIMIT = 10;
/** How often the sweep runs. */
const SWEEP_MS = 60_000;

/** Actions a client's presence sends, which are not activity in the session. */
const PRESENCE = new Set([
  'session/activeClientSet', 'session/activeClientRemoved', 'session/serverToolsChanged', 'session/customizationsChanged',
]);

/** Tool call states that wait on a person. */
const WAITING_CALL = new Set(['pending-confirmation', 'pending-result-confirmation', 'auth-required']);

export function createSleep(ctx: HostContext): Sleep {
  const {
    options, sessions, byChat, beside, connections, restarting, kept, owners, wheres, moves,
    hasActiveTurn, log, activeSessionsChanged, markSummaryDirty, getOverlaySessionSummaries, dirOf, stopUnwatched, sessionFor, sessionHolding,
    unavailableProvider, restoreSession, adoptListed, nameOf, storedConfig, charged, charge, recordedChats, spawn, recordSessionProvider, dispatch, leadOf,
    heldStates,
  } = ctx;

  const sleepAfterMs = (options.sleepAfterMinutes ?? SLEEP_AFTER_MINUTES) * 60_000;
  const limit = options.sessionResidencyLimit ?? RESIDENCY_LIMIT;
  const now = (): number => (options.now?.() ?? new Date()).getTime();
  const arm = options.timer ?? ((fire, ms): { cancel(): void } => {
    const handle = setTimeout(fire, ms);
    handle.unref?.();
    return { cancel: () => { clearTimeout(handle); } };
  });

  /** The sweep's armed timer, while the clock runs. */
  let timer: { cancel(): void } | undefined;
  /** Sessions whose agents are being closed, by id, so a wake waits for the close. */
  const closing = new Map<string, Promise<void>>();
  /** Resumes in flight, by session id, so two wakers share one. */
  const waking = new Map<string, Promise<{ uri: string; chat: Session }>>();
  /** Holds taken on sessions by wakers, by session id, as a count. */
  const holds = new Map<string, number>();
  /**
   * The sessions resident here, the least recent first: the reference host's
   * recency, where a session is touched as new.
   * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentSessionResidency.ts#L102-L116
   */
  const recency = new Set<string>();

  /**
   * The session a channel keeps resident: the session itself, or the one its
   * chat, worker chat, changeset or chat's canvas belongs to. A session's
   * annotations keep nothing resident.
   * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentSessionResidency.ts#L118-L140
   * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/common/agentHostSubscriptionService.ts#L42-L62
   */
  const residentOf = (channel: string): string | undefined => {
    if (sessionOfAnnotations(channel) !== undefined) return undefined;
    return sessionOfChannel(ctx, channel);
  };

  /**
   * The sessions resident here: each one this host runs, and each whose state
   * or a chat's it holds. A session running with nothing said in it yet is a
   * draft, which the reference host neither counts nor touches.
   * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentSessionResidency.ts#L279-L290
   */
  const residents = (): Set<string> => {
    const found = new Set(sessions.keys());
    for (const [channel, open] of heldStates) {
      if (open.kind === 'session') found.add(channel);
      if (open.kind !== 'chat') continue;
      const session = sessionHolding(channel) ?? sessionFor(channel);
      if (session !== channel) found.add(session);
    }
    for (const [uri, held] of sessions) {
      if ([...held.chats].every(([chat, one]) => one.allTurns().length === 0 && !hasActiveTurn(chat))) found.delete(uri);
    }
    return found;
  };

  /** Whether a chat waits on a person: a tool confirmation or an input request. */
  const waitingOnPerson = (chat: Session): boolean => {
    const state = chat.chatState() as Bag;
    const turn = state.activeTurn as Bag | undefined;
    for (const part of (turn?.responseParts ?? []) as Bag[]) {
      if (part.kind === 'toolCall' && WAITING_CALL.has(String((part.toolCall as Bag | undefined)?.status ?? ''))) return true;
      if (part.kind === 'inputRequest' && part.response === undefined) return true;
    }
    return false;
  };

  /**
   * Whether a chat holds a pending message, queued or steering: the host's
   * queue drain holds it in the chat's state, and a sleep would lose it.
   */
  const pending = (chatUri: string): boolean => {
    const state = ctx.stateOf(chatUri);
    return state?.steeringMessage !== undefined || (Array.isArray(state?.queuedMessages) && state.queuedMessages.length > 0);
  };

  /**
   * The connection subscribed to the session, or to a channel that keeps it
   * resident, or nothing where none is. Named rather than answered yes/no, so
   * a refusal says WHICH client kept the sleep off (#39561).
   */
  const watching = (uri: string): string | undefined => {
    for (const connection of connections) {
      for (const channel of connection.activeSubscriptions) {
        if (channel === uri || residentOf(channel) === uri) {
          return `${channel} watched by client ${connection.clientId}${connection.socket === undefined ? '' : ` on socket ${String(connection.socket)}`}`;
        }
      }
    }
    return undefined;
  };

  /**
   * Why a session may not sleep for `reason`, or nothing where it may.
   *
   * A session that is not live, or one being started again, closed or woken,
   * refuses every sleep. A chat that could not be resumed refuses an `idle`
   * sleep or an `archive`. A seat-requested `stop` can also end one with no turns.
   * An `agentOff` sleep takes everything else down with it: a chat that could
   * not be resumed keeps its turns, and its next message starts a new
   * conversation.
   */
  const awake = (uri: string, reason: SleepReason): string | undefined => {
    const held = sessions.get(uri);
    const id = idOf(uri);
    if (held === undefined) return 'it is not running here';
    if (restarting.has(uri)) return 'it is being started again';
    if (closing.has(id)) return 'its agent is still closing';
    if (waking.has(id)) return 'it is being woken';
    const off = reason === 'agentOff';
    const stop = reason === 'stop';
    if (!off && holds.has(id)) return 'a waker holds it';
    for (const [chatUri, chat] of held.chats) {
      if (off) continue;
      const unheard = chat.allTurns().length === 0;
      if (chat.resumable?.() === false && !((stop || reason === 'archive') && unheard)) return `${chatUri} cannot be resumed`;
      if (hasActiveTurn(chatUri)) return `${chatUri} is running a turn`;
      if (pending(chatUri)) return `${chatUri} holds a pending message`;
      if (waitingOnPerson(chat)) return `${chatUri} waits on a person`;
      if (chat.busy?.() === true) return `${chatUri} has work in hand`;
      // A chat with no conversation yet has nothing to resume by, which keeps
      // it awake for the sweep; an archive and a stop end it all the same.
      if (reason === 'idle' && (chat.agentId() === undefined || unheard)) return `${chatUri} has no conversation yet`;
    }
    const watcher = off ? undefined : watching(uri);
    if (watcher !== undefined) return `a client watches it: ${watcher}`;
    const steward = off || stop ? undefined : ctx.residencyGrace(uri);
    if (steward !== undefined) return `steward ${steward} can still reconnect`;
    return undefined;
  };

  const quiet = (uri: string): boolean => awake(uri, 'idle') === undefined;

  /**
   * A chat's running turn stopped, for a session whose agent is turned off.
   *
   * The stop is said on the chat as this host's own, so the turn ends in every
   * client's state at once, and the backend is then told to stop it, as a
   * client's `chat/turnCancelled` does. What the backend says of the turn after
   * that reduces to nothing.
   */
  const stopTurn = (chatUri: string, chat: Session): void => {
    const turn = ctx.stateOf(chatUri)?.activeTurn as Bag | undefined;
    if (typeof turn?.id !== 'string') return;
    const ran = Date.now() - Date.parse(String(turn.startedAt ?? ''));
    dispatch(chatUri, { type: 'chat/turnCancelled', turnId: turn.id, duration: Number.isFinite(ran) ? Math.max(0, ran) : 0 });
    const failed = (error: unknown): void => { log.error(`${chatUri} could not be stopped: ${error instanceof Error ? error.message : String(error)}`); };
    try { void Promise.resolve(chat.abort()).catch(failed); }
    catch (error) { failed(error); }
  };

  /** Whether a session is archived, which sleeps it without waiting out the timeout. */
  const archived = (uri: string): boolean => (kept.flags(idOf(uri)) & Status.IsArchived) !== 0;

  /**
   * Sessions whose agent was turned off while a chat of theirs ran a turn,
   * each put to sleep for `agentOff` once none of its chats runs one.
   */
  const afterTurn = new Set<string>();

  /** Whether a chat of a live session runs a turn. */
  const turning = (uri: string): boolean => [...(sessions.get(uri)?.chats.keys() ?? [])].some(hasActiveTurn);

  const sleepAfterTurn = async (uri: string): Promise<'slept' | 'deferred' | 'refused'> => {
    if (turning(uri)) {
      afterTurn.add(uri);
      return 'deferred';
    }
    afterTurn.delete(uri);
    return await sleep(uri, 'agentOff') ? 'slept' : 'refused';
  };

  const cancelSleepAfterTurn = (uri: string): void => { afterTurn.delete(uri); };

  const runQueues = async (provider: string): Promise<void> => {
    /** Whether a session runs on `provider`, live by its backends, asleep by its record. */
    const on = (uri: string): boolean => {
      const held = sessions.get(uri);
      if (held !== undefined) {
        return held.agent.provider === provider || [...held.backends.values()].some((backend) => backend.agent.provider === provider);
      }
      const id = idOf(uri);
      return kept.provider(id) === provider || recordedChats(id).some((one) => one.provider === provider);
    };
    // Each chat whose state holds a pending message, by the session it belongs to.
    const waiting = new Map<string, string[]>();
    for (const [channel, open] of heldStates) {
      if (open.kind !== 'chat' || !pending(channel)) continue;
      const uri = sessionHolding(channel) ?? sessionFor(channel);
      if (!on(uri)) continue;
      waiting.set(uri, [...(waiting.get(uri) ?? []), channel]);
    }
    await Promise.all([...waiting].map(async ([uri, chats]) => {
      // Held from the wake until each head has started, so the sweep cannot let it go between.
      const release = hold(uri);
      try {
        if (!sessions.has(uri)) await wake(uri, chats[0]);
        for (const chat of chats) ctx.drainQueue(chat);
      }
      catch (error) {
        log.error(`${uri} did not run its queue for ${provider} turned on: ${error instanceof Error ? error.message : String(error)}`);
      }
      finally { release(); }
    }));
  };

  /**
   * Each session kept for its turns, put to sleep once they have ended. A
   * session that is no longer live is dropped, and a refusal is said by the
   * sleep.
   */
  const turnsEnded = (): void => {
    for (const uri of [...afterTurn]) {
      if (sessions.has(uri) && turning(uri)) continue;
      afterTurn.delete(uri);
      if (!sessions.has(uri)) continue;
      void sleep(uri, 'agentOff').catch((error: unknown) => {
        log.error(`${uri} did not sleep for its agent turned off: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  };

  const sleep = async (uri: string, reason: SleepReason = 'idle', requireExit = false): Promise<boolean> => {
    const id = idOf(uri);
    /*
     * An archived session with no agent running here has stopped already, so
     * its tree is given back now rather than at a sleep that will not come.
     * Not while a wake or a close is under way: the one puts the session in
     * the tree, and the other gives the tree back itself once it is done.
     */
    if (!requireExit && !sessions.has(uri) && !restarting.has(uri) && !closing.has(id) && !waking.has(id) && archived(uri)) {
      void ctx.requestSessionWorktreeRemoval(uri);
      return false;
    }
    const held = sessions.get(uri);
    if (held === undefined) return false;
    const refused = awake(uri, reason);
    if (refused !== undefined) {
      log(`${uri} did not sleep for ${ASKED[reason]}: ${refused}`);
      return false;
    }
    // A running turn of an agent turned off ends first, so the row is that
    // of a session that runs nothing.
    if (reason === 'agentOff') for (const [chatUri, chat] of held.chats) stopTurn(chatUri, chat);
    /*
     * The row it is listed by from here, as a listing would have found it.
     * Built before the session leaves `sessions`, from the same live answer the
     * catalogue gave while it ran.
     *
     * The close below is a stop: a sleeping session is woken by its own id,
     * and the wake resumes what the backend was holding rather than making a
     * new one. Disposing here would put the transcript out of its reach.
     */
    const row = getOverlaySessionSummaries().find((one) => one.resource === uri);
    // The tokens its chats' processes held go with them, and a prompt still
    // waiting ends, while the chats are here to be recognised.
    ctx.shellAuth.forgetSession(uri);
    const stopping = [...held.chats.values()].map(async (chat) => chat.close('stopping'));
    const closed = Promise.allSettled(stopping).then((results) => {
      if (!requireExit) return;
      const failed = results.find((result) => result.status === 'rejected');
      if (failed !== undefined) throw failed.reason;
    });
    closing.set(id, closed);
    try {
      // Keep custody of every predecessor until its exit is confirmed.
      // After a failed close, the next handoff must close it again before waking.
      if (requireExit) await closed;
      for (const chatUri of held.chats.keys()) {
        byChat.drop(chatUri);
        // A wake starts it under this session, which is the relaunch a moved
        // chat owed.
        ctx.chatRelaunches.delete(chatUri);
      }
      const dir = dirOf(uri);
      sessions.delete(uri);
      // A wake starts the backend on the config the session holds, which is all
      // a relaunch it owed would have taken.
      ctx.relaunches.delete(uri);
      if (row !== undefined) {
        wheres.set(uri, row.workingDirectories);
        moves.set(uri, row.modifiedAt);
        ctx.evictSessionState(row);
      }
      if (dir !== undefined) stopUnwatched(dir);
      log(`slept ${uri}`);
      activeSessionsChanged();
      markSummaryDirty(uri);
      // An archived session gives its tree back once its agents have closed.
      // Queued now, so a wake asked for during the close waits behind it.
      if (!requireExit) {
        if (archived(uri)) void ctx.requestSessionWorktreeRemoval(uri, closed);
        await closed;
      }
      return true;
    } finally {
      if (closing.get(id) === closed) closing.delete(id);
    }
  };

  const touch = (channel: string, connection?: Connection): void => {
    const uri = residentOf(channel);
    if (uri === undefined || !residents().has(uri)) return;
    if (connection !== undefined) ctx.rebindResidency(uri, connection);
    recency.delete(uri);
    recency.add(uri);
  };

  /**
   * Let a resident session go where nothing holds it: its agent, where this
   * host runs it, and the state this host holds of it. Never one a client
   * watches, one with a turn running, or one a waker is bringing back.
   * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentSessionResidency.ts#L346-L361
   */
  const release = (uri: string): boolean => {
    const id = idOf(uri);
    if (sessions.has(uri)) {
      // An archived one as its archive asks, which a chat with no
      // conversation yet does not keep awake.
      const reason = archived(uri) ? 'archive' : 'idle';
      if (awake(uri, reason) !== undefined) return false;
      void sleep(uri, reason);
    } else {
      if (watching(uri) !== undefined || waking.has(id) || holds.has(id)) return false;
      for (const [channel, open] of heldStates) {
        const turn = open.state.activeTurn;
        if (open.kind === 'chat' && sessionFor(channel) === uri && typeof turn === 'object' && turn !== null) return false;
      }
    }
    ctx.letStateGo(uri);
    // The turns read for it go with the state: the cache is an accelerator, and
    // a released chat kept in it is memory held for nobody (#45969).
    ctx.releasedSessionState(id);
    recency.delete(uri);
    return true;
  };

  /**
   * The reference host's reconcile: each archived session, and then the
   * residents oldest first while more are resident than the limit, each let
   * go where nothing holds it.
   * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentSessionResidency.ts#L292-L344
   */
  const reconcile = (): void => {
    if (ctx.closed) return;
    const resident = residents();
    for (const uri of [...recency]) if (!resident.has(uri)) recency.delete(uri);
    let count = recency.size;
    for (const uri of new Set([...[...resident].filter(archived), ...recency])) {
      if (!archived(uri) && (limit <= 0 || count <= limit)) break;
      const counted = recency.has(uri);
      if (release(uri) && counted) count -= 1;
    }
  };

  const sweep = (): void => {
    const at = now();
    turnsEnded();
    for (const [uri, held] of sessions) {
      if (sleepAfterMs > 0 && at - held.quietSince >= sleepAfterMs && quiet(uri)) void sleep(uri);
    }
    reconcile();
  };

  const stirred = (channel: string, action: Bag): void => {
    const uri = sessions.has(channel) ? channel : sessionHolding(channel);
    const held = uri === undefined ? undefined : sessions.get(uri);
    if (uri === undefined || held === undefined) return;
    const type = String(action.type ?? '');
    if (PRESENCE.has(type)) return;
    held.quietSince = now();
    /*
     * A turn's start makes its session the most recent, and its start and its
     * end move the residency: each after the action is out, so the turn is
     * the one `quiet` and `touch` read.
     * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentSessionResidency.ts#L84-L89
     */
    if (type === 'chat/turnStarted') queueMicrotask(() => { touch(uri); sweep(); });
    else if (ENDINGS.has(type)) queueMicrotask(() => { turnsEnded(); reconcile(); });
  };

  const rearm = (): void => {
    timer = arm(() => {
      timer = undefined;
      if (ctx.closed) return;
      sweep();
      rearm();
    }, SWEEP_MS);
  };

  const startSleep = (): void => {
    if (timer !== undefined || (sleepAfterMs <= 0 && limit <= 0)) return;
    rearm();
  };

  const stopSleep = (): void => {
    timer?.cancel();
    timer = undefined;
  };

  /**
   * The resume itself: the session's own chats started again from what the
   * store recorded, each resumed as its own conversation.
   */
  const resume = async (asked: string, chat: string | undefined, sender: Connection | undefined): Promise<{ uri: string; chat: Session }> => {
    const id = idOf(asked);
    await closing.get(id);
    /*
     * A session whose agent its record turned off is not woken: it keeps its
     * history and its listing, and a message to it is answered with the one
     * sentence a refusal of that agent uses, as a live session's turn is.
     */
    const recordedAgent = kept.provider(id);
    if (recordedAgent !== undefined && options.disabledAgents?.().has(recordedAgent) === true) {
      throw new RpcError(AhpErrorCodes.SessionNotFound, turnedOff(recordedAgent));
    }
    /*
     * The agent this session was recorded for, before a transcript is read or
     * a record rewritten: a session whose agent this host is not serving, or
     * that no agent here can open, is refused as the reference host's restore
     * refuses a session it finds no agent for, and keeps its own provider
     * until that agent is loaded again.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L14103-L14108
     */
    const missing = unavailableProvider(id);
    if (missing !== undefined) throw new RpcError(AhpErrorCodes.SessionNotFound, `No agent for session: ${asked}`);
    const seed = await restoreSession(id);
    if (!seed) throw new RpcError(AhpErrorCodes.SessionNotFound, `No agent for session: ${asked}`);
    /*
     * #38259 (@cto b41e5443): a row no record names that two harnesses list is
     * nobody's, so nothing opens it as the one that listed it first. The caller
     * says whose it is - the plugin a turn comes through starts exactly one
     * agent, and that is the seat's own record - and the open is what makes the
     * row that agent's, recorded so a restart binds it the same way. A caller
     * that names no such agent leaves the row nobody's, and is refused below.
     */
    const unowned = owners.get(nameOf(id));
    /** #38259 (@dev/review2): puts the row back nobody's when the open that claimed it refuses. */
    let unadopt: (() => void) | undefined;
    if (unowned === undefined && kept.provider(id) === undefined) {
      const plugin = sender?.principal?.plugin;
      const mine = plugin === undefined
        ? []
        : [...ctx.agents.values()].filter((agent) => options.agentStarts?.[agent.provider]?.by === plugin);
      if (mine.length === 1 && mine[0] !== undefined) unadopt = adoptListed(id, mine[0]);
    }
    /*
     * Two harnesses list this id and no record says whose it is: opening it
     * would pick one of them, and picking is how one seat's conversation is
     * handed to another's record (#37272 follow-up, @cto c4f9b13b). The
     * caller that names the agent - a plugin whose turn starts exactly one -
     * adopted the row above and goes on; everyone else is refused by name,
     * with a stable code, and opening it from its own harness once is what
     * records the owner.
     */
    if (unadopt === undefined && kept.provider(id) === undefined) {
      const ambiguous = ctx.ambiguousProvidersOf(id);
      if (ambiguous !== undefined) throw sessionProviderAmbiguous(id, ambiguous);
    }
    /*
     * Named again, because `restoreSession` is what learned whose session this is - and
     * what this host will call it. Asking with the name computed beforehand
     * found nothing for a row no listing had reached yet. The session wakes
     * under that one name, and a waker that asked under any other spelling of
     * the id is refused, as a subscribe to it is.
     * https://github.com/microsoft/vscode/blob/58a595f76bdc150460d7e0d279d26cc6fc577b0a/src/vs/platform/agentHost/node/agentService.ts#L14083
     */
    const named = nameOf(id);
    // The caller asked by the name the catalogue published before this call
    // adopted the row; the name it answers by from here is the adopting
    // agent's, and the conversation is the same one.
    if (named !== asked && unadopt === undefined) throw new RpcError(AhpErrorCodes.SessionNotFound, `No agent for session: ${asked}`);
    const live = sessions.get(named);
    if (live !== undefined) return { uri: named, chat: picked(named, chat) as Session };
    // A disabled record can reopen as a new agent object. The recorded provider
    // still owns the conversation, but its cached agent can hold the old launch.
    const provider = kept.provider(id);
    const owner = provider === undefined ? owners.get(named) : ctx.agents.get(provider);
    if (!owner) throw new RpcError(AhpErrorCodes.SessionNotFound, `No agent for session: ${asked}`);
    // Back where it ran. A session continued in another directory is a
    // conversation whose second half cannot see the files its first half was
    // about.
    const where = wheres.get(named) ?? [];
    const first = where[0];
    const ran = first === undefined ? undefined : localPath(first);
    // The session's folders after its first, which every chat that works in a
    // subset of its own starts from.
    const extra = where.slice(1).map(localPath);
    // Where its chats' transcripts are looked for: the folder its record
    // names, or else the one its row was listed in.
    const at = ctx.launchWorkingDirectory(id) ?? (ran === undefined ? undefined : { workingDirectory: ran });
    /*
     * What the work is charged to: the one this session was settled with, or
     * the one the asking connection resolves to. A session the store holds no
     * charge for is the one case where nobody decided it, and it is settled
     * now, as a new session is.
     */
    const was = kept.scope(id);
    const restored = storedConfig(owner, id);
    if (was === null) charged.set(named, undefined);
    else if (was !== undefined) charged.set(named, { scope: was });
    else charge(named, sender?.principal, typeof restored.scope === 'string' ? restored.scope : undefined);
    /*
     * The chats the store recorded for it, which is which chat it comes back
     * as and which others it comes back with. None for a session inside a
     * machine, as its default chat is not resumed here: what the store has of
     * it is the inner host's.
     */
    const recorded = kept.nested?.(id) === undefined ? recordedChats(id) : [];
    /*
     * The backend that serves each recorded chat, read from the record.
     *
     * A chat opened on a backend of its own is started on that one, with that
     * one's transcript and the config it was opened with; every other chat is
     * the session's, and runs on the session's backend and its config. A
     * backend this host is not serving is one line and a chat left where it
     * is: its conversation belongs to the harness that wrote it, and the
     * session's other chats come back without it rather than around it.
     */
    const served = recorded.flatMap((one): { one: StoredChat; agent: Agent }[] => {
      const agent = one.provider === undefined ? owner : ctx.agents.get(one.provider);
      if (agent !== undefined) return [{ one, agent }];
      log.warn(`${one.uri}: ${one.provider} is not loaded on this host, so the chat is left where it is`);
      return [];
    });
    const lead = served.find(({ one }) => one.default === true);
    // The chat it starts again as: the store's default where that is not the
    // session's own chat, which is a first chat closed under `hidden`.
    const other = lead === undefined || ctx.ownChat(named, lead.one.uri) ? undefined : lead;
    const back = other === undefined
      ? undefined
      : await ctx.transcriptOf(other.agent, other.one.backendId, at, named, other.one.uri);
    /*
     * The workers its record names, read before its chats' states open: the
     * lead chat links each from the call that ran it, and the session lists
     * them, from the moment each opens.
     */
    if (owner.subagents !== undefined) await ctx.restoredSubagents(id, owner, seed as unknown as WireTurn<Turn>[]);
    // A host that closed while this resume read its record starts no agent.
    if (ctx.closed) throw new Error(CLOSING);
    /*
     * A backend's session this host never ran stays external once opened, until
     * a person's turn adopts it: written down before its provider is, since a
     * provider recorded is what says this host ran a session, as VS Code's
     * registry keeps a restored session's external flag.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L14724
     */
    if (ctx.isExternal(named)) kept.setExternal?.(id, true);
    /*
     * The session is the owner's, whatever chat it comes back as.
     *
     * A recorded default that is one of another backend - its own chat was
     * deleted and this one took the default - is a chat of the session and not
     * the session, so the `Held` this first start creates is the owner's, and
     * the chat lands on `Held.backends` like every other chat of another
     * backend. Left to the chat, the session would come back as that one's and
     * the provider a client reads would move with it.
     */
    /*
     * Each chat of the session's backend on the session's config with the
     * values it set for itself laid over it, as it ran before it slept; a
     * chat of another backend on its own.
     *
     * The chat it comes back as starts in the folders its record names, where
     * it kept its own: the session's root and extras are what `Held` holds,
     * and what a chat of its own is handed is the subset it worked in.
     */
    let session: Session;
    const leadFolders = lead?.one.workingDirectories;
    const leadRan = leadFolders === undefined ? ran : leadFolders[0];
    const leadBeside = leadFolders === undefined ? extra : leadFolders.slice(1);
    try {
      session = await spawn(
        other?.agent ?? owner,
        named,
        lead?.one.uri ?? chatUriFor(named),
        other?.one.backendId ?? chatIdFor(named, chatUriFor(named)),
        other?.one.config ?? { ...restored, ...lead?.one.configValues },
        other === undefined
          ? { resume: lead?.one.backendId ?? id, seed }
          : { resume: other.one.backendId, seed: (back ?? []) as unknown as Bag[] },
        leadRan,
        undefined,
        leadBeside.length === 0 ? undefined : leadBeside,
        sender,
        undefined,
        {
          agent: owner,
          config: restored,
          ...(ran === undefined ? {} : { workingDirectory: ran }),
          ...(extra.length === 0 ? {} : { additional: extra }),
        },
      );
      if (leadFolders !== undefined) beside.set(lead?.one.uri ?? chatUriFor(named), leadBeside);
      /*
       * Which harness the session is, recorded under the session's own name and
       * the id of the chat it started as. A lead chat on another backend says
       * nothing about the session: its transcript is that backend's, and the
       * session's provider is not written under it.
       */
      if (other === undefined || other.agent === owner) recordSessionProvider(named, owner, session);
    } catch (error) {
      /*
       * #38259 (@dev/review2): the open is what proves this record holds the
       * row, and a start that refuses - agent-acp's "no matching configured ACP
       * process authority" - leaves the row nobody's again, under the neutral
       * name its listing gave it, so the harness that can open it adopts it
       * next instead of finding this record written and no listing to claim it.
       */
      unadopt?.();
      throw error;
    }
    // And every other chat the store recorded for it, each a conversation of
    // its own, resumed the way a chat restarted on its own is.
    for (const { one, agent } of served) {
      if (one.default === true) continue;
      const own = await ctx.transcriptOf(agent, one.backendId, at, named, one.uri);
      if (ctx.closed) throw new Error(CLOSING);
      const ownFolders = one.workingDirectories;
      await spawn(
        agent,
        named,
        one.uri,
        one.backendId,
        one.config ?? { ...restored, ...one.configValues },
        { resume: one.backendId, seed: (own ?? []) as unknown as Bag[] },
        ownFolders === undefined ? ran : ownFolders[0],
        undefined,
        ownFolders === undefined || ownFolders.length <= 1 ? undefined : ownFolders.slice(1),
        sender,
      );
      if (ownFolders !== undefined) beside.set(one.uri, ownFolders.slice(1));
    }
    /*
     * A session that comes back with another chat, a peer or a worker its
     * record names, has its default chat take its own title, as the reference
     * host's restore registers a session's other chats.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L1816
     */
    if ((sessions.get(named)?.chats.size ?? 0) > 1 || (ctx.subHistory.get(id)?.length ?? 0) > 0) ctx.snapshotDefaultChatTitle(named);
    /*
     * Ready already, which is how its state is handed out, so nothing says it
     * again, as VS Code's host restores a session without a `session/ready`.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L1538-L1548
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L1596-L1602
     */
    log(`resumed ${named}`);
    markSummaryDirty(named);
    return { uri: named, chat: picked(named, chat) ?? session };
  };

  /** The chat a waker named, where the session holds it, or the session's lead. */
  const picked = (uri: string, chat: string | undefined): Session | undefined => {
    const asked = chat === undefined ? undefined : byChat.get(chat);
    if (asked !== undefined && asked.uri === uri) return asked.chat;
    const held = sessions.get(uri);
    return held === undefined ? undefined : leadOf(held);
  };

  const wake = (uri: string, chat?: string, sender?: Connection): Promise<{ uri: string; chat: Session }> => {
    const live = sessions.get(uri);
    const lead = live === undefined ? undefined : picked(uri, chat);
    if (lead !== undefined) return Promise.resolve({ uri, chat: lead });
    if (ctx.closed) return Promise.reject(new Error(CLOSING));
    const id = idOf(uri);
    const already = waking.get(id);
    if (already !== undefined) {
      return already.then((woken) => ({ uri: woken.uri, chat: picked(woken.uri, chat) ?? woken.chat }));
    }
    // The tree first, where an archive took it, so the agent starts in it.
    const resumed = ctx.restoreSessionWorktree(uri).then(() => resume(uri, chat, sender));
    waking.set(id, resumed);
    const clear = (): void => { if (waking.get(id) === resumed) waking.delete(id); };
    resumed.then(clear, clear);
    return resumed;
  };

  // Keep the expected native IDs until all wakes confirm them. A retry after
  // a failed open must still prove the same IDs even though no backend is live.
  const profileTargets = new Map<string, Map<string, Map<string, string>>>();

  const stagePausedProfile = async (provider: string): Promise<ProfileHandoff> => {
    const save = kept.setProfileHandoff;
    if (save === undefined) throw new Error('The session store cannot keep a profile handoff');
    const id = crypto.randomUUID();
    const affected = new Map<string, ProfileHandoffCheckpoint['chats']>();
    for (const [uri, held] of sessions) {
      const chats = [...held.chats];
      if (!chats.some(([channel]) => ctx.getProviderForChat(held, channel).provider === provider)) continue;
      affected.set(uri, chats.map(([channel, chat]) => {
        const nativeId = chat.agentId();
        if (ctx.getProviderForChat(held, channel).provider !== provider || nativeId === undefined || chat.resumable?.() === false) {
          throw new Error('A current chat has no matching resumable backend');
        }
        return { uri: channel, nativeId, pending: ctx.profileInputs(channel) };
      }));
    }
    for (const [channel, state] of heldStates) {
      if (state.kind !== 'chat' || byChat.has(channel) || !pending(channel)) continue;
      const uri = sessionHolding(channel) ?? sessionFor(channel);
      if (uri === undefined || kept.provider(idOf(uri)) !== provider || affected.has(uri)) continue;
      const chats = recordedChats(idOf(uri)).map((chat) => {
        if (chat.backendId === '' || (chat.provider ?? provider) !== provider) throw new Error('A retained chat has no matching resumable backend');
        return { uri: chat.uri, nativeId: chat.backendId, pending: ctx.profileInputs(chat.uri) };
      });
      if (!chats.some((chat) => chat.uri === channel)) throw new Error('A retained queue has no recorded chat');
      affected.set(uri, chats);
    }
    for (const [uri, chats] of affected) {
      save(idOf(uri), { id, provider, chats });
      // One list owns an input (#40764): the checkpoint takes these chats' kept queue in the same commit.
      const queued = kept.queuedInputs?.(idOf(uri))?.filter((entry) => !chats.some((chat) => chat.uri === entry.uri));
      if (queued !== undefined) kept.setQueuedInputs?.(idOf(uri), queued.length === 0 ? undefined : queued);
    }
    await Promise.all([...affected.keys()].map((uri) => kept.commit(idOf(uri))));
    return { id, sessions: [...affected.keys()] };
  };

  const preparePausedProfile = async (provider: string, profile: string, replaceLive: boolean, handoff?: ProfileHandoff): Promise<void> => {
    const failed = (stage: string): RpcError => new RpcError(INTERNAL_ERROR,
      `${provider} remains paused: profile ${profile} failed during ${stage}`,
      { reason: 'ACCOUNT_HANDOFF_FAILED', stage, profile });
    const targets = profileTargets.get(provider) ?? new Map<string, Map<string, string>>();
    const recovered: ProfileHandoffCheckpoint[] = [];
    for (const uri of handoff?.sessions ?? []) {
      const checkpoint = kept.profileHandoff?.(idOf(uri));
      if (checkpoint?.id !== handoff?.id || checkpoint?.provider !== provider || checkpoint.chats.length === 0) throw failed('checkpoint');
      if (checkpoint.chats.some(({ pending }) => pending.some((input) => input.admittedTurnId !== undefined))) throw failed('admission');
      targets.set(uri, new Map(checkpoint.chats.map(({ uri, nativeId }) => [uri, nativeId])));
      recovered.push(checkpoint);
    }
    const close: string[] = [];
    if (replaceLive) {
      for (const [uri, held] of sessions) {
        const chats = [...held.chats];
        if (!chats.some(([channel]) => ctx.getProviderForChat(held, channel).provider === provider)) continue;
        const ids = new Map<string, string>();
        for (const [channel, chat] of chats) {
          if (ctx.getProviderForChat(held, channel).provider !== provider || hasActiveTurn(channel) || chat.busy?.() === true || waitingOnPerson(chat)) {
            throw failed('admission');
          }
          const native = chat.agentId();
          if (native === undefined || chat.resumable?.() === false) throw failed('resume');
          ids.set(channel, native);
        }
        const expected = targets.get(uri);
        if (handoff !== undefined && (expected === undefined || expected.size !== ids.size
          || [...ids].some(([channel, id]) => expected.get(channel) !== id))) throw failed('checkpoint');
        targets.set(uri, ids);
        close.push(uri);
      }
      profileTargets.set(provider, targets);
    }
    for (const uri of close) {
      try { if (!await sleep(uri, 'agentOff', true)) throw failed('exit'); }
      catch { throw failed('exit'); }
    }
    for (const [channel, state] of heldStates) {
      if (state.kind !== 'chat' || byChat.has(channel) || !pending(channel)) continue;
      const uri = sessionHolding(channel) ?? sessionFor(channel);
      if (uri === undefined || kept.provider(idOf(uri)) !== provider || targets.has(uri)) continue;
      const ids = new Map(recordedChats(idOf(uri)).map(row => [row.uri, row.backendId]));
      if (!ids.has(channel)) throw failed('resume');
      targets.set(uri, ids);
    }
    for (const [uri, ids] of targets) {
      try {
        await closing.get(idOf(uri));
        await wake(uri);
        if ([...ids].some(([channel, native]) => byChat.get(channel)?.chat.agentId() !== native)) {
          await sleep(uri, 'agentOff', true);
          throw failed('resume');
        }
      } catch { throw failed('resume'); }
    }
    for (const checkpoint of recovered) {
      for (const chat of checkpoint.chats) {
        try { await ctx.recoverProfileInputs(chat.uri, checkpoint.id); }
        catch { throw failed('admission'); }
      }
    }
    profileTargets.delete(provider);
  };

  const hold = (uri: string): (() => void) => {
    const id = idOf(uri);
    holds.set(id, (holds.get(id) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (holds.get(id) ?? 1) - 1;
      if (left > 0) holds.set(id, left);
      else holds.delete(id);
    };
  };

  const slept = async (): Promise<void> => {
    const settled = (going: Promise<unknown>): Promise<void> => going.then(() => undefined, () => undefined);
    await Promise.all([...closing.values(), ...[...waking.values()].map(settled)]);
  };

  return { quiet, sleep, sleepAfterTurn, cancelSleepAfterTurn, runQueues, preparePausedProfile, stagePausedProfile, wake, hold, slept, sweep, touch, reconcile, stirred, startSleep, stopSleep };
}
