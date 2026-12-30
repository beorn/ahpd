/**
 * The queue drain: a chat's pending messages are this host's, as the
 * reference host's are its own.
 *
 * A pending message is said when a client sets it and held in the chat's
 * state. Steering is handed to the chat's backend while a turn is active, at
 * the turn's start and on every later action of it until the backend takes
 * it; the queue's head becomes a turn of this host's once a turn ends, well or
 * by a host-forced bound (`timedOut`), or a local command ends, steering first,
 * and never after a backend's own failure (`sendFailed`) nor while the latest
 * turn is a failure a client can resume, nor while the chat's agent is turned
 * off or paused. A stop takes the pending steering out and starts nothing,
 * unless it is a backend's own cancel and the host was told to start under it.
 * The pending messages of a chat whose session runs on another host are that
 * host's to drain.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L29-L326
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/AGENTS.md?plain=1#L623-L625
 */

import { chatReducer } from '@microsoft/agent-host-protocol';
import type { ChatAction, ChatState } from '@microsoft/agent-host-protocol';
import { isDeepStrictEqual } from 'node:util';
import { holdsTheQueue, idOf, Status } from '../sessions/catalog.js';
import { canCheckStanding, checkPendingStanding, isNestedHub, standingTimesOf } from '../queued-standing.js';
import type { StandingFailure } from '../queued-standing.js';
import type { Bag } from '../types/common.js';
import type { Connection } from '../types/host.js';
import type { Chosen, MessageAttachment, MessageFrom } from '../types/session.js';
import type { ProfileHandoffCheckpoint, ProfileHandoffInput } from '../types/sessions.js';
import type { Owner } from '../types/usage.js';
import type { Principal } from '../types/users.js';
import type { Origin } from './state.js';
import type { HostContext } from './context.js';
import { agentRefusal, isNoticeTurn, noticeHolder, REMOVED_TURN, writeNotice } from './common.js';

/** Said in a chat whose queued input a turn had admitted when the host stopped (#40764). */
const QUEUED_MAY_HAVE_RUN = 'A queued message may not have run before the host restarted. Resend it if it is still needed.';

/** Said in a chat whose waiting list could not be saved (#49373): one sentence for both saves. */
const notSavedText = (why: string): string =>
  `The list of waiting messages couldn't be saved (${why}). They still run, unless this host restarts before then.`;

/**
 * Who sent a pending message, kept by this host beside the chat's state and
 * put in no action: the window that set it, and the owner a message of this
 * host's is for.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L77-L83
 */
interface Sender {
  connection?: Connection | undefined;
  owner?: Owner | undefined;
  /** The original principal may outlive the caller's connection. */
  principal?: Principal | undefined;
}

const standingMessages = {
  'principal-removed': REMOVED_TURN,
  'queued-origin-unknown': 'The hub no longer holds the sender of this queued item.',
  'hub-no-standing-capability': 'The hub does not support checking queued work. Upgrade the hub.',
} satisfies Record<Exclude<StandingFailure, { detail: string }>['reason'], string>;

const WAITING_FOR_STANDING = 'Waiting for the hub to confirm standing';
const QUEUED_WITHDRAWAL_TIMEOUT_MS = 1_000;

interface StandingHold {
  id: string;
  sender: Sender;
  timers: ReturnType<typeof setTimeout>[];
}

/** What the drain keeps of one chat. */
interface Kept {
  /** A pending message whose admission has not completed. */
  checking?: symbol;
  standingHold?: StandingHold;
  /** Who sent each pending message, by its id. */
  senders: Map<string, Sender>;
  /** The steering messages the chat's backend was handed and has not given back. */
  submitted: Set<string>;
  /**
   * The steering messages offered to one running turn only, by id (hh #39624): that turn, named in the message's
   * `_meta['ahpd.steerInto']`, and whether its backend took it with nothing left to answer. Such a message joins that
   * turn or is taken out with `_meta['ahpd.notTaken']` saying why; this host never starts it.
   */
  offered: Map<string, { turn: string; held?: boolean }>;
  /** The queued message each turn the drain admitted took up, by the turn's id, until it ends. */
  admitted: Map<string, string>;
  /** The turns whose stop this host asked for, by id, until each ends. */
  askedStops: Set<string>;
  /** What a message this host queued is told, by the message's id, until it is taken up or withdrawn. */
  hooks: Map<string, QueuedHooks>;
}

/** What a message this host queues is told: the turn that takes it up, or that it was withdrawn. */
export interface QueuedHooks {
  /** Called as the drain admits the message as `turnId`, before the turn is said. */
  taken?: (turnId: string) => void;
  /** Called when the message leaves the queue without a turn. */
  withdrawn?: () => void;
}

export interface QueueDrain {
  /** A pending message a client set, said already, kept with who sent it and then handed on or drained. */
  pendingSet(chat: string, id: string, connection: Connection | undefined): void;
  /** A pending message a client took back, said already: steering the backend holds is withdrawn. */
  pendingRemoved(chat: string, id: string, kind: 'queued' | 'steering'): void;
  /** The queue reordered by a client, said already. */
  queueReordered(chat: string): void;
  /** Retry retained work on the same hub connection after it initializes. */
  standingHubInitialized(connection: Connection): void;
  /** A message this host queues itself, said as the host's, sent by `by` where it names one. */
  enqueue(
    chat: string, id: string, text: string, from: MessageFrom | undefined,
    by?: { owner?: Owner | undefined; connection?: Connection | undefined },
    queued?: QueuedHooks & { model?: Chosen | undefined },
  ): Promise<void> | undefined;
  /** Take a message this host queued out of the queue, as withdrawn. */
  dequeue(chat: string, id: string): Promise<void> | undefined;
  /** The queued message the drain admitted as `turnId`, while that turn runs. */
  takenUp(chat: string, turnId: string): string | undefined;
  /** A turn's stop this host asked for, so the backend's own cancel starts nothing. */
  askStop(chat: string, turnId: string): void;
  /** A chat's active turn ended with `action`, said already, and the origin a client sent it with. */
  turnEnded(chat: string, action: Bag, origin?: Origin): void;
  /** Start the head of a chat's queue where nothing holds it, for a chat whose agent is on again. */
  drainQueue(chat: string): void;
  /** Capture a paused chat's pending inputs and their verified local senders. */
  profileInputs(chat: string): readonly ProfileHandoffInput[];
  /** Recover local sender standing before a paused chat can be enabled. */
  recoverProfileInputs(chat: string, handoffId: string): Promise<void>;
  /** Save a tracked pending-message edit before echoing it to the client. */
  writeProfileQueue(chat: string, action: Bag, sender: Connection | undefined, apply: () => void): Promise<void> | undefined;
  /** A tool mutates the exact pending message it was authorised to edit. */
  editProfileToolMessage(chat: string, action: Bag, expected: Bag, apply: () => void): Promise<void> | undefined;
  /** Any other action said on a chat. */
  observed(chat: string, action: Bag, origin: Origin | undefined): void;
  /** Let go of what the drain keeps of a chat whose state is let go. */
  forgetChatQueue(chat: string): void;
  /** Put every queued input a store kept back in its chat, once, as a host starts (#40764). */
  startQueuedRecovery(): void;
  /** Finish pending queue commits before the host closes its session store. */
  settleQueueWrites(): Promise<void>;
}

export function createQueueDrain(ctx: HostContext): QueueDrain {
  const standingTimes = standingTimesOf(ctx.options.standingCheck);
  const { byChat, sessions, dispatch, log } = ctx;
  const notices = noticeHolder(ctx);
  const refusesTurns = (): boolean => ctx.closed || ctx.refusing !== undefined;
  const chats = new Map<string, Kept>();
  const keptOf = (chat: string): Kept => {
    const one: Kept = chats.get(chat) ?? { senders: new Map<string, Sender>(), submitted: new Set<string>(), offered: new Map(), admitted: new Map<string, string>(), askedStops: new Set<string>(), hooks: new Map<string, QueuedHooks>() };
    chats.set(chat, one);
    return one;
  };

  const reportStanding = (hub: Connection, chat: string, id: string, failure: StandingFailure): void => {
    const disposition = 'detail' in failure ? `held: ${failure.detail}` : 'refused';
    log(`@gate/${failure.reason} ${chat}: pending item ${id} ${disposition} (hub protocol ${hub.protocolVersion ?? 'unknown'})`, 'warn');
  };
  /**
   * Whether the chat's session runs on another host, whose drain runs the
   * chat's pending messages: a client's reach it through the session's relay,
   * and a message this host queues is carried there too.
   */
  const relayed = (chat: string): boolean => byChat.get(chat)?.chat.relay !== undefined;
  /** The chat's state still holds a pending message by this id. */
  const pending = (chat: string, id: string): boolean => {
    const state = ctx.stateOf(chat);
    return (state?.steeringMessage as Bag | undefined)?.id === id
      || (Array.isArray(state?.queuedMessages) && (state.queuedMessages as Bag[]).some((one) => one.id === id));
  };

  const checkpointWrites = new Map<string, Promise<void>>();
  const profileSessionId = (chat: string): string => idOf(byChat.get(chat)?.uri ?? ctx.sessionHolding(chat) ?? ctx.sessionFor(chat));
  const activeCheckpoint = (id: string): ProfileHandoffCheckpoint | undefined => {
    const checkpoint = ctx.kept.profileHandoff?.(id);
    if (checkpoint === undefined) return undefined;
    return ctx.options.pausedAgents?.().has(checkpoint.provider) === true || checkpoint.chats.some((entry) => entry.pending.length > 0)
      ? checkpoint : undefined;
  };
  /*
   * An ordinary queued input is kept on the row's own list (#40764), so an
   * acknowledged one outlives a crash; a profile handoff's checkpoint holds the
   * queue instead while it is active. One list owns an input id at a time.
   */
  const writeKinds = new Map<string, 'handoff' | 'queued'>();
  const durable = (): boolean => ctx.kept.setQueuedInputs !== undefined;
  const heldByHandoff = (id: string): boolean =>
    checkpointWrites.has(id) ? writeKinds.get(id) === 'handoff' : activeCheckpoint(id) !== undefined;
  /** Connections already told their queued inputs live in memory only, so each is told once. */
  const unkeptFrom = new WeakSet<object>();
  const anonymous = {};
  const queuedOf = (chat: string) => ctx.kept.queuedInputs?.(profileSessionId(chat))?.find((entry) => entry.uri === chat);
  /** An input that left the chat's queue some other way than a turn this host admitted: its kept entry goes too. */
  const forgetKept = (chat: string, id: string): void => {
    if (heldByHandoff(profileSessionId(chat)) || queuedOf(chat)?.pending.some((input) => input.id === id && input.admittedTurnId === undefined) !== true) return;
    void changeProfileQueue(chat, (entries) => entries.filter((input) => input.id !== id), () => {})
      ?.catch(() => { log(`${chat}: could not forget kept queued input ${id}`, 'error'); });
  };
  const profileInputOwner = (sender: Sender | undefined): Owner | undefined => {
    const root: Owner = `root:${ctx.options.hostName ?? 'host'}`;
    if (isNestedHub(sender?.connection)) return undefined;
    const owner = sender?.owner ?? (sender?.connection?.root === true ? root : undefined);
    return owner === root || owner?.startsWith('user:') ? owner : undefined;
  };

  /**
   * A session row can hold several chats. Their commits share one writer.
   * An admission whose start could not be published returns false and restores the prior queue.
   */
  const changeProfileQueue = (
    chat: string,
    change: (pending: readonly ProfileHandoffInput[]) => readonly ProfileHandoffInput[],
    applied: () => boolean | void | Promise<boolean | void>,
    handoffId?: string,
  ): Promise<void> | undefined => {
    const id = profileSessionId(chat);
    const writing = checkpointWrites.get(id);
    const kind = handoffId !== undefined || heldByHandoff(id) ? 'handoff' : 'queued';
    if (kind === 'queued') {
      if (!durable()) return undefined;
      const before = writing ?? Promise.resolve();
      const result = before.catch(() => {}).then(async () => {
        // A handoff that began meanwhile owns the queue now; this write is refused, never split.
        if (activeCheckpoint(id) !== undefined) throw new Error('The queue moved into a profile handoff');
        const current = ctx.kept.queuedInputs?.(id) ?? [];
        const target = current.find((entry) => entry.uri === chat);
        const was = target?.pending ?? [];
        const pending = change(was);
        if (pending !== was) {
          const next = target === undefined
            ? [...current, { uri: chat, pending }]
            : current.map((entry) => (entry === target ? { uri: chat, pending } : entry));
          ctx.kept.setQueuedInputs?.(id, next.filter((entry) => entry.pending.length > 0));
          try {
            await ctx.kept.commit(id);
          } catch (error) {
            ctx.kept.setQueuedInputs?.(id, current.length === 0 ? undefined : current);
            throw error;
          }
        }
        if (await applied() === false && pending !== was) {
          ctx.kept.setQueuedInputs?.(id, current.length === 0 ? undefined : current);
          await ctx.kept.commit(id);
        }
      });
      checkpointWrites.set(id, result);
      writeKinds.set(id, 'queued');
      const clear = (): void => { if (checkpointWrites.get(id) === result) { checkpointWrites.delete(id); writeKinds.delete(id); } };
      result.then(clear, clear);
      return result;
    }
    const expected = writing !== undefined || handoffId !== undefined ? ctx.kept.profileHandoff?.(id) : activeCheckpoint(id);
    if (expected === undefined) return undefined;
    const before = writing ?? Promise.resolve();
    const result = before.catch(() => {}).then(async () => {
      const current = ctx.kept.profileHandoff?.(id);
      const save = ctx.kept.setProfileHandoff;
      if (current?.id !== expected.id || save === undefined || (handoffId !== undefined && current.id !== handoffId)) {
        throw new Error('The profile handoff checkpoint changed');
      }
      const target = current.chats.find((entry) => entry.uri === chat);
      if (target === undefined) throw new Error('The profile handoff has no checkpoint for this chat');
      const pending = change(target.pending);
      if (pending !== target.pending) {
        const checkpoint: ProfileHandoffCheckpoint = {
          ...current, chats: current.chats.map((entry) => entry === target ? { ...entry, pending } : entry),
        };
        save(id, checkpoint);
        try {
          await ctx.kept.commit(id);
        } catch (error) {
          save(id, current);
          throw error;
        }
      }
      if (await applied() === false && pending !== target.pending) {
        save(id, current);
        await ctx.kept.commit(id);
      }
    });
    checkpointWrites.set(id, result);
    writeKinds.set(id, 'handoff');
    const clear = (): void => { if (checkpointWrites.get(id) === result) { checkpointWrites.delete(id); writeKinds.delete(id); } };
    result.then(clear, clear);
    return result;
  };

  /*
   * The settle that would have dropped `turnId`'s admitted entry from the kept
   * queue had its save refused, so that entry would have held the chat's queue
   * until the host restarted (#49373). The entry leaves this host's memory all
   * the same, the chat is told the saved copy is behind, and the caller moves
   * the queue on. Nothing is run twice: the next save writes the queue this
   * host holds, and a restart's recovery never runs an admitted input again.
   */
  const settleWithoutSave = (chat: string, turnId: string, error: unknown): void => {
    const id = profileSessionId(chat);
    const current = ctx.kept.queuedInputs?.(id);
    if (current !== undefined) {
      const next = current
        .map((entry) => (entry.uri === chat
          ? { uri: entry.uri, pending: entry.pending.filter((item) => item.admittedTurnId !== turnId) }
          : entry))
        .filter((entry) => entry.pending.length > 0);
      ctx.kept.setQueuedInputs?.(id, next.length === 0 ? undefined : next);
    }
    const why = error instanceof Error ? error.message : String(error);
    log(`${chat}: could not settle queued turn ${turnId}: ${why}`, 'error');
    notices.post(chat, notSavedText(why), 'queuedInputNotSaved');
  };

  const editProfileQueue = (chat: string, action: Bag, sender: Sender | undefined, apply: () => void, expected?: Bag): Promise<void> | undefined => {
    const handoff = heldByHandoff(profileSessionId(chat));
    if (!handoff && action.kind === 'steering') {
      // Steering is never kept; a queued input sent again as steering leaves the kept list with it.
      const id = String(action.id ?? '');
      if (queuedOf(chat)?.pending.some((input) => input.id === id) !== true) return undefined;
      return changeProfileQueue(chat, (entries) => entries.filter((input) => input.id !== id), apply);
    }
    return changeProfileQueue(chat, (entries) => {
      if (action.kind === 'steering') throw new Error('Steering is unavailable during a profile handoff');
      const admitted = entries.filter((item) => item.admittedTurnId !== undefined);
      if (admitted.some((item) => item.id === action.id)) throw new Error('This queued input may already have reached the backend');
      const waiting = entries.filter((item) => item.admittedTurnId === undefined);
      const selected = waiting.find((item) => item.id === action.id);
      // Outside a handoff an input the host could not name was never kept, and its edit is kept nowhere either.
      if (!handoff && expected !== undefined && selected === undefined) return entries;
      if (expected !== undefined && (selected === undefined || !isDeepStrictEqual(selected.message, expected))) {
        throw new Error('The queued input changed before the edit could be saved');
      }
      const state = { ...ctx.stateOf(chat), queuedMessages: waiting } as unknown as ChatState;
      const next = chatReducer(state, action as unknown as ChatAction);
      const previous = new Map(waiting.map((item) => [item.id, item]));
      if (action.type === 'chat/pendingMessageSet') {
        const owner = expected === undefined ? profileInputOwner(sender) : selected?.sender;
        if (!handoff && owner === undefined) {
          // Acknowledged, and kept only in memory: say so once for the connection rather than lose it silently.
          const from = sender?.connection ?? anonymous;
          if (!unkeptFrom.has(from)) {
            unkeptFrom.add(from);
            log(`queued inputs from ${sender?.connection?.clientId || 'a client'} are not kept across a restart: no verifiable owner`, 'info');
          }
          return entries;
        }
        if (owner === undefined || typeof action.id !== 'string' || action.id === '') throw new Error('The host cannot verify the queued input sender');
        const message = action.message;
        if (typeof message !== 'object' || message === null || Array.isArray(message)) throw new Error('The queued input is not a message');
        previous.set(action.id, { id: action.id, sender: owner, message: message as Bag });
      }
      return [...admitted, ...(next.queuedMessages ?? []).map((item) => {
        const saved = previous.get(item.id);
        if (saved === undefined) throw new Error('The queued input has no sender');
        return saved;
      })];
    }, apply);
  };

  const clearStandingHold = (chat: string, kept: Kept, id?: string): void => {
    const hold = kept.standingHold;
    if (hold === undefined || (id !== undefined && id !== hold.id)) return;
    for (const timer of hold.timers) clearTimeout(timer);
    delete kept.standingHold;
    if (ctx.stateOf(chat)?.activity === WAITING_FOR_STANDING) dispatch(chat, { type: 'chat/activityChanged' });
  };

  const drain = (chat: string): void => { handSteering(chat); tryConsume(chat); };

  /** Take an offered message out as not taken. False where it was not offered, or has had its answer. */
  const giveBack = (chat: string, id: string, why: 'returned' | 'stopped' | 'unclear'): boolean => {
    const kept = chats.get(chat);
    if (kept?.offered.delete(id) !== true) return false;
    kept.submitted.delete(id);
    kept.senders.delete(id);
    dispatch(chat, { type: 'chat/pendingMessageRemoved', kind: 'steering', id, _meta: { 'ahpd.notTaken': why } });
    return true;
  };
  /** Give back each offered message whose turn is over or whose place another took, except one its backend has yet to answer. */
  const returnOffered = (chat: string): void => {
    for (const [id, { turn, held }] of chats.get(chat)?.offered ?? []) {
      const state = ctx.stateOf(chat);
      const over = (state?.activeTurn as Bag | undefined)?.id !== turn;
      const back = chats.get(chat)?.submitted.has(id) === true ? over && held === true : over || (state?.steeringMessage as Bag | undefined)?.id !== id;
      if (back) giveBack(chat, id, held === true ? 'unclear' : 'returned');
    }
  };

  const dequeue = (chat: string, id: string, withdrawn?: () => void): Promise<void> | undefined => {
    const action = { type: 'chat/pendingMessageRemoved', kind: 'queued', id };
    const apply = (): void => {
      const kept = chats.get(chat);
      const hooks = kept?.hooks.get(id);
      kept?.hooks.delete(id);
      kept?.senders.delete(id);
      dispatch(chat, action);
      hooks?.withdrawn?.();
      withdrawn?.();
    };
    const saved = editProfileQueue(chat, action, undefined, apply);
    if (saved === undefined) apply();
    return saved;
  };

  const holdStanding = (chat: string, kept: Kept, id: string, sender: Sender): void => {
    const existing = kept.standingHold;
    if (existing?.id === id && existing.sender === sender) {
      if (ctx.stateOf(chat)?.activity !== WAITING_FOR_STANDING) {
        dispatch(chat, { type: 'chat/activityChanged', activity: WAITING_FOR_STANDING });
      }
      return;
    }
    clearStandingHold(chat, kept);
    const hold: StandingHold = { id, sender, timers: [] };
    kept.standingHold = hold;
    for (const delay of standingTimes.drainAfterMs) {
      const timer = setTimeout(() => {
        if (chats.get(chat) !== kept || kept.standingHold !== hold || kept.senders.get(id) !== sender || !pending(chat, id)) return;
        drain(chat);
      }, delay);
      timer.unref?.();
      hold.timers.push(timer);
    }
    dispatch(chat, { type: 'chat/activityChanged', activity: WAITING_FOR_STANDING });
  };

  /**
   * The chat's pending steering handed to its backend while a turn is active:
   * taken, not yet, or handed back unsent, which steers the turn that runs
   * then or runs next once the chat is idle. A handoff settled while the chat
   * is idle and steering still waits drains again.
   *
   * A message the hub relayed is asked about first: the node has no principal
   * of its own to read, so the hub's answer is what admits it or refuses it.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L175-L243
   */
  const handSteering = (chat: string): void => {
    if (refusesTurns() || relayed(chat)) return;
    returnOffered(chat);
    const state = ctx.stateOf(chat);
    const steering = state?.steeringMessage as Bag | undefined;
    const kept = chats.get(chat);
    if (kept !== undefined) for (const id of [...kept.submitted]) if (steering?.id !== id && !kept.offered.has(id)) kept.submitted.delete(id);
    const owner = byChat.get(chat);
    const session = owner?.chat;
    if (state?.activeTurn === undefined || steering === undefined || session?.sendSteeringMessage === undefined) return;
    const id = String(steering.id ?? '');
    const held = keptOf(chat);
    const { submitted, senders } = held;
    if (submitted.has(id) || held.checking !== undefined) return;
    const sender = senders.get(id);
    const message = (steering.message ?? {}) as Bag;
    const from = ctx.messageFrom(message);
    // The message as the chat holds it, as the reference host hands steering on.
    const attachments = Array.isArray(message.attachments) ? message.attachments as MessageAttachment[] : undefined;
    const deliver = (): void => {
      if (refusesTurns()) return;
      submitted.add(id);
      const handoff = session.sendSteeringMessage?.({
        id,
        text: String(message.text ?? ''),
        ...(attachments === undefined ? {} : { attachments }),
        ...(from === undefined ? {} : { from }),
      });
      const offer = held.offered.get(id);
      if (handoff === false) submitted.delete(id);
      else if (handoff === true && offer !== undefined) offer.held = true;
      else if (handoff instanceof Promise) {
        handoff.then(
          (sent) => {
            if (!sent && giveBack(chat, id, 'returned')) { drain(chat); return; }
            const now = ctx.stateOf(chat);
            if (sent) {
              if (now !== undefined && now.activeTurn === undefined && (offer !== undefined || now.steeringMessage !== undefined)) tryConsume(chat);
              return;
            }
            if ((now?.steeringMessage as Bag | undefined)?.id !== id) return;
            chats.get(chat)?.submitted.delete(id);
            if (now?.activeTurn !== undefined) handSteering(chat);
            else tryConsume(chat);
          },
          (error: unknown) => { log.error(`${chat}: steering ${id} was not handed on: ${error instanceof Error ? error.message : String(error)}`); if (giveBack(chat, id, 'unclear')) drain(chat); },
        );
      }
    };
    const hub = sender?.connection;
    if (hub === undefined || !isNestedHub(hub) || owner === undefined) {
      deliver();
      return;
    }
    const reservation = Symbol();
    held.checking = reservation;
    const turnId = (state.activeTurn as Bag).id;
    const current = (): boolean => {
      const now = ctx.stateOf(chat);
      return !refusesTurns() && chats.get(chat) === held && held.checking === reservation && byChat.get(chat)?.chat === session
        && now?.steeringMessage === steering && (now.activeTurn as Bag | undefined)?.id === turnId && senders.get(id) === sender;
    };
    void checkPendingStanding(hub, owner.uri, id, standingTimes, current, (why) => { reportStanding(hub, chat, id, why); }).then((failure) => {
      const stillPending = current();
      if (stillPending && failure !== undefined && 'detail' in failure && sender !== undefined) holdStanding(chat, held, id, sender);
      else if (stillPending) clearStandingHold(chat, held, id);
      if (held.checking === reservation) delete held.checking;
      if (!stillPending) {
        handSteering(chat);
        tryConsume(chat);
      } else if (failure === undefined) deliver();
      else if (!('detail' in failure)) {
        senders.delete(id);
        dispatch(chat, { type: 'chat/pendingMessageRemoved', kind: 'steering', id });
      }
    }, (error: unknown) => {
      if (held.checking === reservation) delete held.checking;
      log.error(`${chat}: steering ${id} could not be checked: ${error instanceof Error ? error.message : String(error)}`);
    });
  };

  /**
   * The chat's latest turn that is not a host notice (#49373): a notice stands
   * in the chat after the turn it was raised on and says nothing of whether
   * the queue is held.
   */
  const lastSaidTurn = (turns: Bag[]): Bag | undefined => {
    for (let index = turns.length - 1; index >= 0; index -= 1) {
      const turn = turns[index];
      if (turn !== undefined && !isNoticeTurn(turn)) return turn;
    }
    return undefined;
  };

  /**
   * The head of the queue as a turn of this host's, once the chat runs
   * nothing: steering first, nothing while the backend holds steering it has
   * not started, nothing behind a failure a client can resume, and nothing
   * on an agent turned off or paused. A message the hub relayed is asked about
   * first, and starts only once the hub admits it.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L245-L326
   */
  const tryConsume = (chat: string, checkedHead?: Bag): void => {
    if (refusesTurns() || relayed(chat)) return;
    const state = ctx.stateOf(chat);
    const owner = byChat.get(chat);
    if (state === undefined || owner === undefined || state.activeTurn !== undefined) return;
    const steering = state.steeringMessage as Bag | undefined;
    const kept = keptOf(chat);
    if (kept.checking !== undefined) return;
    if (steering !== undefined && kept.submitted.has(String(steering.id ?? ''))) return;
    if (holdsTheQueue(lastSaidTurn(Array.isArray(state.turns) ? state.turns as Bag[] : []))) return;
    const head = steering ?? (Array.isArray(state.queuedMessages) ? (state.queuedMessages as Bag[])[0] : undefined);
    if (head === undefined) return;
    const lead = sessions.get(owner.uri);
    const provider = lead === undefined ? 'This provider' : ctx.getProviderForChat(lead, chat).provider;
    // An agent turned off or paused starts nothing: the queue waits in the
    // chat's state, through a sleep, and runs when the agent is on again.
    if (agentRefusal(ctx.options.disabledAgents?.(), ctx.options.pausedAgents?.(), provider) !== undefined) return;
    // #42460: nor does an archived session or chat: its queue waits, and runs
    // once it is restored. A message queued before the archive would otherwise
    // start in it, past the admission a client's start meets.
    if ((ctx.kept.flags(idOf(owner.uri)) & Status.IsArchived) !== 0
      || (chat !== lead?.defaultChat && (ctx.kept.chatFlags(idOf(owner.uri), chat) & Status.IsArchived) !== 0)) return;
    const id = String(head.id ?? '');
    const message = (head.message ?? {}) as Bag;
    const checkpoint = activeCheckpoint(profileSessionId(chat));
    const saved = checkpoint?.chats.find((entry) => entry.uri === chat);
    if (checkpoint !== undefined && (saved === undefined || saved.pending.some((item) => item.admittedTurnId !== undefined))) return;
    // A kept input's turn that has not settled holds the queue, as a handoff's does.
    const queued = checkpoint === undefined && durable() ? queuedOf(chat) : undefined;
    if (queued?.pending.some((item) => item.admittedTurnId !== undefined)) return;
    const durableHead = saved ?? (queued?.pending[0]?.id === id ? queued : undefined);
    const sender = kept.senders.get(id);
    const connection = sender?.connection;
    const hub = isNestedHub(connection) ? connection : undefined;
    const turnId = crypto.randomUUID();
    const since = Date.now();
    /*
     * The turn of whoever queued the message: the owner it was queued for, a
     * message of this host's, or the person on the connection that sent it.
     * Who that is goes on the turn's start and into the store, as every start
     * this host says carries its sender.
     */
    const start: Bag = { type: 'chat/turnStarted', turnId, startedAt: new Date(since).toISOString(), message, queuedMessageId: id };
    const by = sender?.owner ?? (sender?.connection === undefined ? undefined : ctx.ownerFor(sender.connection));
    let started = false;
    const sayStart = (): void => {
      started = true;
      kept.senders.delete(id);
      kept.admitted.set(turnId, id);
      const hooks = kept.hooks.get(id);
      kept.hooks.delete(id);
      hooks?.taken?.(turnId);
      if (by !== undefined) {
        ctx.senders.set(turnId, by);
        ctx.kept.setSender(idOf(owner.uri), turnId, by);
      }
      dispatch(chat, by === undefined ? start : ctx.withSenderSaid(start, by));
    };
    const reservation = Symbol();
    const current = (): boolean => {
      const now = ctx.stateOf(chat);
      return !refusesTurns() && kept.checking === reservation && chats.get(chat) === kept && byChat.get(chat)?.uri === owner.uri
        && now?.activeTurn === undefined && kept.senders.get(id) === sender
        && (now?.steeringMessage ?? (now?.queuedMessages as Bag[] | undefined)?.[0]) === head;
    };
    const release = (): void => { if (kept.checking === reservation) delete kept.checking; };
    const withdrawal = ctx.options.queuedMessageWithdrawal;
    const meta = message._meta;
    if (withdrawal !== undefined && checkedHead !== head && steering === undefined && hub === undefined
      && connection?.root === true && typeof meta === 'object' && meta !== null && !Array.isArray(meta)) {
      kept.checking = reservation;
      const abort = new AbortController();
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<undefined>((resolve) => {
        deadline = setTimeout(() => {
          log(`${chat}: queued message ${id} withdrawal check timed out`, 'warn');
          resolve(undefined);
          abort.abort();
        }, QUEUED_WITHDRAWAL_TIMEOUT_MS);
      });
      const decision = Promise.resolve().then(() =>
        withdrawal({ session: owner.uri, chat, id, meta: meta as Bag, signal: abort.signal }));
      void Promise.race([decision, timeout]).catch((error: unknown) => {
        log(`${chat}: queued message ${id} withdrawal check failed: ${error instanceof Error ? error.message : String(error)}`, 'warn');
        return undefined;
      }).then((reason) => {
        clearTimeout(deadline);
        // A pending-message upsert replaces the head and its sender. Recheck
        // both before acting on evidence for the earlier entry.
        const unchanged = current();
        release();
        if (!unchanged) {
          drain(chat);
        } else if (typeof reason === 'string' && reason.length > 0) {
          const saved = dequeue(chat, id, () => {
            log(`${chat}: withdrew queued message ${id}: ${reason}`);
            drain(chat);
          });
          void saved?.catch(() => { log(`${chat}: could not save a queued input withdrawal`, 'error'); });
        } else {
          tryConsume(chat, head);
        }
      });
      return;
    }
    const project = (): boolean => {
      if (started) return true;
      const stillPending = current();
      if (stillPending) clearStandingHold(chat, kept, id);
      release();
      if (stillPending) sayStart();
      else if (durableHead === undefined) queueMicrotask(() => { drain(chat); });
      return stillPending;
    };
    if (hub === undefined && durableHead === undefined) sayStart();
    else kept.checking = reservation;
    /*
     * Ended by this host, so nothing held against the turn is let go by
     * anything else, and its `turn_end` says how: `rejected` for a start
     * refused, which a queued message's sender is taken to hold still, as the
     * reference host admits a queued turn, and `error` for a send that failed.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L288-L313
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostTurnStarter.ts#L95-L111
     */
    const ended = (ending: 'rejected' | 'error', errorType: string, why: string): void => {
      // A host-wide hold leaves the input pending for when it can take turns again.
      if (refusesTurns() && !started) { release(); return; }
      if (saved !== undefined && !started) {
        release();
        log(`${chat}: the persisted queued input ${id} could not be admitted: ${why}`, 'warn');
        return;
      }
      if (durableHead !== undefined && !started) forgetKept(chat, id);
      const projected = project();
      ctx.forgetSender(turnId);
      ctx.forgetKeys(turnId);
      if (!projected) return;
      dispatch(chat, {
        type: 'chat/error',
        turnId,
        duration: Math.max(0, Date.now() - since),
        part: { kind: 'error', error: { errorType, message: why } },
      });
      const error = { errorType, message: why };
      ctx.raiseTurnEnd({
        session: owner.uri, channel: chat, turnId, queuedMessageId: id,
        reason: ending === 'rejected' ? { kind: 'rejected', error, recoverable: true } : { kind: 'error', error, resumable: false },
        ...(by === undefined ? {} : { sender: by }),
      });
    };
    const rejected = (why: string): void => {
      const gone = why === REMOVED_TURN;
      ended('rejected', gone ? 'principal-removed' : 'rejected', why);
      if (gone) queueMicrotask(() => { tryConsume(chat); });
    };
    if (hub !== undefined && !canCheckStanding(hub)) {
      const reason = 'hub-no-standing-capability';
      reportStanding(hub, chat, id, { reason });
      ended('rejected', reason, standingMessages[reason]);
      queueMicrotask(() => { tryConsume(chat); });
      return;
    }
    if (sender?.principal?.standing?.() === false) {
      rejected(REMOVED_TURN);
      return;
    }
    /*
     * The chats the message attaches, read out as the turn is sent, as a
     * client's start's are: one that cannot be read ends the turn, as the
     * reference host's send resolves a turn's attachments.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentSideEffects.ts#L2380-L2409
     */
    const attached = ctx.messageAttachments(message, sender?.connection);
    if (attached.refusal !== undefined) {
      ended('error', 'sendFailed', attached.refusal);
      return;
    }
    const queuedAdmission = durableHead !== undefined ? {
      allow: async (): Promise<boolean> => {
        let admitted = false;
        try {
          const write = changeProfileQueue(chat, (entries) => {
            if (!current()) return entries;
            const first = entries[0];
            if (first?.id !== id || entries.some((entry) => entry.admittedTurnId !== undefined)) {
              throw new Error('The queue head does not match its durable record');
            }
            return [{ ...first, admittedTurnId: turnId }, ...entries.slice(1)];
          }, () => (admitted = project()));
          if (write === undefined) throw new Error('The durable queue record was lost');
          await write;
          if (!admitted) drain(chat);
          return admitted;
        } catch (error: unknown) {
          release();
          log(`${chat}: could not durably admit queued input ${id}`, 'error');
          notices.post(chat, notSavedText(error instanceof Error ? error.message : String(error)), 'queuedInputNotSaved');
          return false;
        }
      },
      failed: (errorType: string, why: string) => { ended('error', errorType, why); },
    } : hub === undefined ? undefined : {
      allow: async (): Promise<boolean> => {
        const failure = await checkPendingStanding(hub, owner.uri, id, standingTimes, current, (why) => { reportStanding(hub, chat, id, why); });
        if (failure === undefined && current()) return project();
        if (failure !== undefined && !('detail' in failure) && current()) {
          ended('rejected', failure.reason, standingMessages[failure.reason]);
          queueMicrotask(() => { tryConsume(chat); });
          return false;
        }
        const changed = !current();
        if (!changed && failure !== undefined && sender !== undefined) holdStanding(chat, kept, id, sender);
        release();
        ctx.forgetSender(turnId);
        ctx.forgetKeys(turnId);
        if (changed) queueMicrotask(() => { handSteering(chat); tryConsume(chat); });
        return false;
      },
      failed: (errorType: string, why: string) => { ended('error', errorType, why); },
    };
    ctx.beginTurn(
      () => ctx.beginOrRun(owner.chat, provider, turnId, String(message.text ?? ''), ctx.modelIn(message.model), ctx.messageFrom(message),
        sender?.connection, attached.attachments, () => undefined, () => ctx.closed || ctx.cancelledTurns.get(chat)?.has(turnId) === true,
        undefined, sender?.principal, queuedAdmission),
      rejected,
      (why) => { ended('error', 'sendFailed', why); },
    );
  };

  /*
   * A store's kept inputs, put back in their chats as the host starts (#40764).
   * An input a turn admitted may have reached its backend before the crash, so
   * it is dropped with a line and never run twice; reconciling it is #40764's
   * next slice. Each other input is published once, by its kept sender, and the
   * drain runs it as it runs any queued message.
   */
  const recoverQueued = async (id: string, held: NonNullable<ReturnType<NonNullable<typeof ctx.kept.queuedInputs>>>): Promise<void> => {
    const admitted = held.flatMap((entry) => entry.pending.filter((input) => input.admittedTurnId !== undefined).map((input) => [entry.uri, input.id]));
    if (admitted.length > 0) {
      for (const [chat, input] of admitted) log(`${chat}: queued input ${input} may have run before the host stopped; not run again`, 'warn');
      const kept = held.map((entry) => ({ uri: entry.uri, pending: entry.pending.filter((input) => input.admittedTurnId === undefined) }))
        .filter((entry) => entry.pending.length > 0);
      ctx.kept.setQueuedInputs?.(id, kept.length === 0 ? undefined : kept);
      await ctx.kept.commit(id);
    }
    const name = ctx.nameOf(id);
    /*
     * #42460: an archived session is not woken for the inputs it kept. They
     * stay kept for when it is restored, and its queue would wait anyway (see
     * tryConsume). On hab1's Trial host a start woke six archived sessions for
     * Tribe wakes hab had queued behind turns their archive ended, and ran them.
     */
    if ((ctx.kept.flags(id) & Status.IsArchived) !== 0) {
      const count = held.reduce((sum, entry) => sum + entry.pending.length, 0);
      log(`${name} is archived: ${String(count)} queued input${count === 1 ? '' : 's'} kept and not run until it is restored`, 'warn');
      return;
    }
    const lost = new Set(admitted.map(([chat]) => chat));
    const kept = ctx.kept.queuedInputs?.(id) ?? [];
    const chats = [...kept, ...[...lost].filter((uri) => !kept.some((entry) => entry.uri === uri)).map((uri) => ({ uri, pending: [] }))];
    for (const entry of chats) {
      const release = ctx.hold(name);
      try {
        const woken = await ctx.wake(name, entry.uri);
        const chat = woken.chat.chatUri;
        // The person learns of it in the chat, not only the log (@cto 0de792ab).
        if (lost.has(entry.uri)) writeNotice(ctx, chat, QUEUED_MAY_HAVE_RUN, 'queuedInputMayNotHaveRun');
        const present = ctx.stateOf(chat)?.queuedMessages;
        const live = new Set(Array.isArray(present) ? (present as Bag[]).map((one) => one.id) : []);
        const drain = keptOf(chat);
        for (const input of entry.pending) {
          if (live.has(input.id)) continue;
          const root = input.sender === `root:${ctx.options.hostName ?? 'host'}`;
          const peer = root || !input.sender.startsWith('user:') ? undefined : await ctx.actingFor(input.sender);
          const principal = peer !== undefined && 'principal' in peer ? peer.principal : undefined;
          if (!root && (principal === undefined || principal.standing?.() === false)) {
            log(`${chat}: queued input ${input.id}'s sender no longer stands; not run`, 'warn');
            forgetKept(chat, input.id);
            continue;
          }
          drain.senders.set(input.id, { connection: undefined, owner: input.sender, principal });
          dispatch(chat, { type: 'chat/pendingMessageSet', kind: 'queued', id: input.id, message: input.message });
        }
      } finally {
        release();
      }
    }
  };

  return {
    writeProfileQueue: (chat, action, connection, apply) =>
      editProfileQueue(chat, action, { connection, owner: connection === undefined ? undefined : ctx.ownerFor(connection) }, apply),
    editProfileToolMessage: (chat, action, expected, apply) => editProfileQueue(chat, action, undefined, apply, expected),
    profileInputs: (chat) => {
      const state = ctx.stateOf(chat);
      if (state?.steeringMessage !== undefined) throw new Error('Steering remains pending');
      const pending = Array.isArray(state?.queuedMessages) ? state.queuedMessages as Bag[] : [];
      return pending.map((item) => {
        const id = String(item.id ?? '');
        const sender = profileInputOwner(chats.get(chat)?.senders.get(id));
        if (id === '' || sender === undefined) {
          throw new Error('The host cannot verify a pending input sender');
        }
        const message = item.message;
        if (typeof message !== 'object' || message === null || Array.isArray(message)) throw new Error('The pending input is not a message');
        return { id, sender, message: message as Bag };
      });
    },
    recoverProfileInputs: async (chat, handoffId) => {
      let pending: readonly ProfileHandoffInput[] = [];
      const recovered = changeProfileQueue(chat, (saved) => {
        pending = saved;
        return saved;
      }, async () => {
        const held = keptOf(chat);
        const observed = ctx.stateOf(chat)?.queuedMessages;
        const present = Array.isArray(observed) ? observed as Bag[] : [];
        if (present.length > 0 && (present.length !== pending.length || present.some((item, index) =>
          item.id !== pending[index]?.id || !isDeepStrictEqual(item.message, pending[index]?.message)))) {
          throw new Error('The live queue differs from its checkpoint');
        }
        // Resolve every sender before publishing any of the recovered messages.
        const senders: [ProfileHandoffInput, Sender][] = [];
        for (const input of pending) {
          if (input.admittedTurnId !== undefined) throw new Error('A queued input may already have run');
          const root = input.sender === `root:${ctx.options.hostName ?? 'host'}`;
          const peer = root || !input.sender.startsWith('user:') ? undefined : await ctx.actingFor(input.sender);
          const principal = peer !== undefined && 'principal' in peer ? peer.principal : undefined;
          if (!root && (principal === undefined || principal.standing?.() === false)) throw new Error('A queued input sender no longer stands');
          const previous = held.senders.get(input.id);
          senders.push([input, { connection: previous?.connection, owner: input.sender, principal }]);
        }
        for (const [input, sender] of senders) {
          held.senders.set(input.id, sender);
          if (present.length === 0) dispatch(chat, { type: 'chat/pendingMessageSet', kind: 'queued', id: input.id, message: input.message });
        }
      }, handoffId);
      if (recovered === undefined) throw new Error('The profile handoff checkpoint is missing');
      await recovered;
    },
    pendingSet: (chat, id, connection) => {
      const owner = connection === undefined ? undefined : ctx.ownerFor(connection);
      const principal = connection?.root === true ? undefined : connection?.principal;
      keptOf(chat).senders.set(id, { connection, owner, principal });
      const steering = ctx.stateOf(chat)?.steeringMessage as { id?: unknown; message?: { _meta?: Bag } } | undefined;
      const into = steering?.id === id ? steering.message?._meta?.['ahpd.steerInto'] : undefined;
      if (typeof into === 'string') keptOf(chat).offered.set(id, { turn: into });
      handSteering(chat);
      tryConsume(chat);
    },
    pendingRemoved: (chat, id, kind) => {
      const kept = keptOf(chat);
      const hooks = kept.hooks.get(id);
      kept.hooks.delete(id);
      hooks?.withdrawn?.();
      if (!pending(chat, id)) {
        kept.senders.delete(id);
        clearStandingHold(chat, kept, id);
      }
      // https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L165-L173
      if (kind === 'steering' && kept.submitted.delete(id)) byChat.get(chat)?.chat.withdrawSteeringMessage?.(id);
      handSteering(chat);
      tryConsume(chat);
    },
    queueReordered: (chat) => {
      handSteering(chat);
      tryConsume(chat);
    },
    standingHubInitialized: (connection) => {
      for (const [chat, kept] of chats) {
        const sender = kept.standingHold?.sender;
        if (sender === undefined) continue;
        if (sender.connection?.clientId === connection.clientId) sender.connection = connection;
        if (sender.connection === connection) drain(chat);
      }
    },
    enqueue: (chat, id, text, from, by, queued) => {
      const kept = keptOf(chat);
      const connection = by?.connection;
      const owner = by?.owner ?? (connection === undefined ? undefined : ctx.ownerFor(connection));
      const principal = connection?.root === true ? undefined : connection?.principal ?? ctx.principalFor(owner);
      const action = { type: 'chat/pendingMessageSet', kind: 'queued', id, message: ctx.messageOf(text, queued?.model, from) };
      const sender = { connection, owner, principal };
      const apply = (): void => {
        kept.senders.set(id, sender);
        if (queued?.taken !== undefined || queued?.withdrawn !== undefined) kept.hooks.set(id, queued);
        dispatch(chat, action);
        if (relayed(chat)) {
          const source = isNestedHub(connection) ? undefined : principal ?? (owner?.startsWith('user:') ? undefined : 'host');
          byChat.get(chat)?.chat.relay?.('chat', action, undefined, source);
        }
      };
      const saved = editProfileQueue(chat, action, sender, apply);
      if (saved === undefined) apply();
      return saved;
    },
    dequeue,
    takenUp: (chat, turnId) => chats.get(chat)?.admitted.get(turnId),
    askStop: (chat, turnId) => {
      keptOf(chat).askedStops.add(turnId);
    },
    drainQueue: (chat) => {
      handSteering(chat);
      tryConsume(chat);
    },
    /*
     * A stop takes every pending steering message out, the steering the
     * backend was handed among them, and starts nothing: stopping means stop.
     * A cancel nobody asked for is a backend's own, and starts the head under
     * `start` as a completion does; a cancel with a client's origin is a
     * person's stop, and this host's own stop marks the turn it asked for.
     * A turn that ended well, a local command's among them, starts the head,
     * once the backend that ended it has finished saying so.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L55-L69
     */
    turnEnded: (chat, action, origin) => {
      if (relayed(chat)) return;
      const kept = chats.get(chat);
      const turnId = String(action.turnId ?? '');
      // A notice this host wrote starts nothing: a refused save must not try itself again (#49373).
      if (action.type === 'chat/turnComplete' && notices.isNotice(turnId)) return;
      /*
       * The turn is over: a notice held while it ran is written now, after it
       * and before the next waiting message starts (#49373).
       */
      notices.flush(chat);
      /*
       * Outside a handoff a turn that ends any way has run its input: the kept
       * entry it admitted goes, and `then` runs after (#40764). A handoff keeps
       * a turn that did not complete for its own reconciliation.
       */
      const settle = (then: () => void): void => {
        const saved = action.type === 'chat/turnComplete' || heldByHandoff(profileSessionId(chat)) ? undefined
          : changeProfileQueue(chat, (entries) => (entries.some((entry) => entry.admittedTurnId === turnId)
            ? entries.filter((entry) => entry.admittedTurnId !== turnId) : entries), then);
        if (saved === undefined) then();
        else void saved.catch((error: unknown) => {
          settleWithoutSave(chat, turnId, error);
          then();
        });
      };
      kept?.admitted.delete(turnId);
      // A stop this host asked for ends its turn here, and starts nothing.
      const asked = kept?.askedStops.delete(turnId) === true;
      if (action.type === 'chat/turnCancelled') {
        kept?.submitted.clear();
        const steering = (ctx.stateOf(chat)?.steeringMessage as Bag | undefined)?.id;
        for (const id of [...kept?.offered.keys() ?? []]) giveBack(chat, id, 'stopped');
        if (typeof steering === 'string' && pending(chat, steering)) {
          kept?.senders.delete(steering);
          dispatch(chat, { type: 'chat/pendingMessageRemoved', kind: 'steering', id: steering });
        }
        // Without a configured policy, trust only the existing ACP stamp.
        const start = ctx.queueAfterOwnCancel === undefined ? action.reason === 'cancelled' : ctx.queueAfterOwnCancel === 'start';
        const consume = start && origin === undefined && !asked && action.reason !== 'interrupted';
        settle(() => { if (consume) queueMicrotask(() => { tryConsume(chat); }); });
        return;
      }
      returnOffered(chat);
      if (action.type !== 'chat/turnComplete') {
        /*
         * The follow-up runs once the settle has taken the admitted entry out
         * of the kept queue: started on the next microtask it found the entry
         * still admitted, and the next queued message never started (#49373).
         * A turn this host ended by its own bound (`timedOut`) starts the next
         * here. A backend's own failure (`sendFailed`) starts nothing: a
         * backend that is down would only fail every queued message too, so
         * the queue is held and its waiting count is said on the failure. A
         * resumable error leaves the turn running, so nothing starts behind it
         * either (#41279).
         */
        settle(() => {
          const part = action.part as Bag | undefined;
          if (action.type === 'chat/error' && part?.resumable !== true
            && (part?.error as Bag | undefined)?.errorType === 'timedOut') {
            queueMicrotask(() => { tryConsume(chat); });
          }
        });
      }
      if (action.type === 'chat/turnComplete') {
        const next = (): void => { queueMicrotask(() => { tryConsume(chat); }); };
        const saved = changeProfileQueue(chat, (entries) => {
          if (!entries.some((entry) => entry.admittedTurnId === turnId)) return entries;
          return entries.filter((entry) => entry.admittedTurnId !== turnId);
        }, next);
        if (saved === undefined) next();
        else void saved.catch((error: unknown) => {
          settleWithoutSave(chat, turnId, error);
          next();
        });
      }
    },
    /*
     * A start hands the chat's pending steering to the turn, and so does each
     * of this host's actions while a turn is active; a message this host
     * queues starts the head of an idle chat. A client's pending actions are
     * answered where they are taken.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L71-L152
     */
    observed: (chat, action, origin) => {
      const type = String(action.type ?? '');
      if (type === 'chat/pendingMessageRemoved' && action.kind === 'steering') chats.get(chat)?.offered.delete(String(action.id ?? ''));
      if (type === 'chat/turnStarted' && typeof action.queuedMessageId === 'string') {
        chats.get(chat)?.senders.delete(action.queuedMessageId);
        forgetKept(chat, action.queuedMessageId);
      }
      if (origin !== undefined && type !== 'chat/turnStarted') return;
      handSteering(chat);
      if (origin === undefined && type === 'chat/pendingMessageSet' && action.kind === 'queued') tryConsume(chat);
    },
    forgetChatQueue: (chat) => {
      for (const timer of chats.get(chat)?.standingHold?.timers ?? []) clearTimeout(timer);
      chats.delete(chat);
    },
    startQueuedRecovery: () => {
      if (!durable()) return;
      for (const id of ctx.kept.sessions()) {
        const held = ctx.kept.queuedInputs?.(id);
        if (held === undefined || held.length === 0) continue;
        void recoverQueued(id, held).catch((error: unknown) => {
          log(`queued inputs of session ${id} kept for the next start: ${error instanceof Error ? error.message : String(error)}`, 'warn');
        });
      }
    },
    settleQueueWrites: async () => {
      while (checkpointWrites.size > 0) await Promise.allSettled(checkpointWrites.values());
    },
  };
}
