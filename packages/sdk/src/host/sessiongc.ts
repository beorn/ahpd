import { idOf } from '../sessions/catalog.js';
import { sessionOfAnnotations, chatOfCanvas, ownerUriOf, spaceOf } from './channels.js';
import type { Bag } from '../types/common.js';
import type { Connection } from '../types/host.js';
import type { Session } from '../types/session.js';
import type { HostContext } from './context.js';

/**
 * A session made here that no message ever reached, removed once nobody wants
 * it, as VS Code's agent service removes an unused draft.
 *
 * Two timers lead to the one removal. A session that loses its owner's last
 * watcher is removed `SESSION_GC_GRACE_MS` later, as VS Code removes a draft
 * whose last subscriber left. A session nobody watches or sends to from its
 * create on is removed `SESSION_CREATE_GRACE_MS` after it, which VS Code has no
 * need of: its window subscribes to the session it makes, and a client here,
 * `ahpc session new` among them, may not.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L1228-L1234
 */
export interface SessionGc {
  /** A session made, whose create timer starts now. */
  sessionCreated(uri: string): void;
  /** A connection subscribed to `channel`, which calls off its session's timer and tells its backend when watched. */
  sessionWatched(channel: string): void;
  /** `connection` stopped watching `channel`, which may tell its backend and start its session's timer. */
  sessionUnwatched(channel: string, connection: Connection): void;
  /** A chat session object was spawned for `uri`: tell it `watched(true)` if the session already has watchers. */
  sessionBorn(uri: string, session: Session): void;
  /** An action on `channel`: a message that reaches a session ends its time as a draft. */
  sessionMessaged(channel: string, action: Bag): void;
  /** A session going by another road, whose timer and record go with it. */
  cancelSessionGc(uri: string): void;
  /** Call off every timer, for a host that is closing. */
  stopSessionGc(): void;
}

/**
 * How long a session with no message is kept once its owner's last client
 * stopped watching it.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L212
 */
export const SESSION_GC_GRACE_MS = 30_000;
/**
 * How long a session nobody watched and nobody sent to is kept after its
 * create: three times the grace, so an automation, a tool or a script that
 * sends later has the most time.
 */
export const SESSION_CREATE_GRACE_MS = 90_000;

/** The actions that say a message reached a chat: a turn, or a message queued or steering. */
const MESSAGES = new Set(['chat/turnStarted', 'chat/pendingMessageSet']);

/**
 * The session a channel belongs to: the session itself, or the one its chat,
 * worker chat, changeset or chat's canvas belongs to.
 * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/agentSessionResidency.ts#L118-L140
 */
export const sessionOfChannel = (ctx: Pick<HostContext, 'sessionHolding' | 'sessionFor'>, channel: string): string | undefined => {
  const owner = chatOfCanvas(channel) ?? ownerUriOf(channel);
  return ctx.sessionHolding(owner) ?? (spaceOf(owner) === 'chat' ? ctx.sessionFor(owner) : owner);
};

export function createSessionGc(ctx: HostContext): SessionGc {
  const { options, connections, sessions, kept, log } = ctx;
  const arm = options.timer ?? ((fire, ms): { cancel(): void } => {
    const handle = setTimeout(fire, ms);
    handle.unref?.();
    return { cancel: () => { clearTimeout(handle); } };
  });

  /**
   * The armed timer of each session, by URI. A new one takes the old one's
   * place, and a subscribe calls it off.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L1228-L1234
   */
  const pendingSessionGc = new Map<string, { cancel(): void }>();
  /**
   * The provisional sessions a message reached, a queued or steering one
   * among them. It latches, as VS Code's unused-draft flag does: a message
   * taken back leaves a session that was used.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostStateManager.ts#L53-L65
   */
  const used = new Set<string>();
  /** The session URIs the host last told as watched. */
  const told = new Set<string>();

  /** Tell one chat object whether its session is watched, catching any throw. */
  const tellOne = (uri: string, chat: Session, on: boolean): void => {
    if (chat.watched === undefined) return;
    try { chat.watched(on); }
    catch (error) { log.warn(`${uri}: watched(${String(on)}) threw: ${error instanceof Error ? error.message : String(error)}`); }
  };

  /** Tell every live chat of a session whether the session is watched. */
  const tellAll = (uri: string, on: boolean): void => {
    const held = sessions.get(uri);
    if (held === undefined) return;
    for (const chat of held.chats.values()) tellOne(uri, chat, on);
  };

  /**
   * The session a watch on `channel` keeps, where a subscriber to its
   * annotations keeps it too, as VS Code's subscriptions resolve one.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L12539-L12542
   */
  const watchedSession = (channel: string): string | undefined => sessionOfAnnotations(channel) ?? sessionOfChannel(ctx, channel);

  /**
   * Whether any connection watches the session or a channel of it.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostSubscriptionService.ts#L108-L120
   */
  const hasSessionSubscribers = (uri: string): boolean => {
    for (const connection of connections) {
      for (const channel of connection.activeSubscriptions) {
        if (channel === uri || watchedSession(channel) === uri) return true;
      }
    }
    return false;
  };

  /** Whether a chat holds a pending message, queued or steering. */
  const pending = (chatUri: string): boolean => {
    const state = ctx.stateOf(chatUri);
    return state?.steeringMessage !== undefined || (Array.isArray(state?.queuedMessages) && state.queuedMessages.length > 0);
  };

  /**
   * Whether a session is still an unused draft: made here, live, never
   * announced, and reached by no message, with no turn, no running turn and no
   * pending message in any chat of it.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L12631-L12641
   */
  const unusedDraft = (uri: string): boolean => {
    const held = sessions.get(uri);
    if (held === undefined || !ctx.provisional(uri) || used.has(uri)) return false;
    // Fork, TEMPORARY (#38120; FORK-PATCHES "Merge-forward onto upstream ebcee539"): a plugin's start keeps a durable
    // creation reservation, which says it is meant to outlive its first watcher, so it is no unused draft.
    if (kept.creation(idOf(uri)) !== undefined) return false;
    for (const [chatUri, chat] of held.chats) {
      if (chat.allTurns().length > 0 || ctx.hasActiveTurn(chatUri) || pending(chatUri)) return false;
    }
    return true;
  };

  const cancel = (uri: string): void => {
    pendingSessionGc.get(uri)?.cancel();
    pendingSessionGc.delete(uri);
  };

  /**
   * The timer fired: the checks again, then the removal, as VS Code's
   * `_runSessionGc` checks before `disposeSession`. The removal is the one a
   * client's `disposeSession` takes, so its machine goes the same way.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L12684-L12702
   */
  const runSessionGc = async (uri: string, why: string): Promise<void> => {
    if (ctx.closed || hasSessionSubscribers(uri) || !unusedDraft(uri) || ctx.restarting.has(uri)) return;
    log(`removing the unused session ${uri}: ${why}`);
    used.delete(uri);
    try { await ctx.removeSession(uri); }
    catch (error) { log.error(`the unused session ${uri} was not removed: ${error instanceof Error ? error.message : String(error)}`); }
  };

  const schedule = (uri: string, ms: number, why: string): void => {
    cancel(uri);
    const timer = arm(() => {
      if (pendingSessionGc.get(uri) !== timer) return;
      pendingSessionGc.delete(uri);
      void runSessionGc(uri, why);
    }, ms);
    pendingSessionGc.set(uri, timer);
  };

  const sessionCreated = (uri: string): void => {
    if (!unusedDraft(uri) || hasSessionSubscribers(uri)) return;
    schedule(uri, SESSION_CREATE_GRACE_MS, `no client watched it and no message reached it in the ${SESSION_CREATE_GRACE_MS / 1000} s after its create`);
  };

  /**
   * A subscribe calls off the timer of the session it watches, as VS Code's
   * `addSubscriber` does.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L12503-L12507
   */
  const sessionWatched = (channel: string): void => {
    const uri = watchedSession(channel);
    if (uri === undefined) return;
    cancel(uri);
    if (hasSessionSubscribers(uri) && !told.has(uri) && sessions.has(uri)) {
      told.add(uri);
      tellAll(uri, true);
    }
  };

  /**
   * A watch that ended tells the backend when it was the last one, and starts
   * the session's timer where it was the last one of an unused draft, as VS
   * Code's `_maybeScheduleSessionGc` does, and only where the connection that
   * left stands for the session's owner: another person's leaving does not
   * make the owner's session unused. On a host with no users directory neither
   * names anybody, and every connection is the owner's.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L12626-L12652
   */
  const sessionUnwatched = (channel: string, connection: Connection): void => {
    const uri = watchedSession(channel);
    if (uri === undefined) return;
    if (!hasSessionSubscribers(uri) && told.delete(uri)) tellAll(uri, false);
    if (!unusedDraft(uri) || hasSessionSubscribers(uri)) return;
    if (ctx.ownerFor(connection) !== kept.owner(idOf(uri))) return;
    schedule(uri, SESSION_GC_GRACE_MS, `no message reached it and its owner's last client stopped watching it ${SESSION_GC_GRACE_MS / 1000} s ago`);
  };

  const sessionBorn = (uri: string, session: Session): void => {
    if (!hasSessionSubscribers(uri)) return;
    told.add(uri);
    tellOne(uri, session, true);
  };

  const sessionMessaged = (channel: string, action: Bag): void => {
    if (!MESSAGES.has(String(action.type ?? ''))) return;
    const uri = sessionOfChannel(ctx, channel);
    // A session announced since is no draft whatever this set says, so it
    // holds only the provisional ones and stays as small as they are.
    for (const one of used) if (!ctx.provisional(one)) used.delete(one);
    if (uri === undefined || !ctx.provisional(uri)) return;
    used.add(uri);
    cancel(uri);
  };

  const cancelSessionGc = (uri: string): void => {
    cancel(uri);
    used.delete(uri);
    told.delete(uri);
  };

  const stopSessionGc = (): void => {
    for (const timer of pendingSessionGc.values()) timer.cancel();
    pendingSessionGc.clear();
    told.clear();
  };

  return { sessionCreated, sessionWatched, sessionUnwatched, sessionBorn, sessionMessaged, cancelSessionGc, stopSessionGc };
}
