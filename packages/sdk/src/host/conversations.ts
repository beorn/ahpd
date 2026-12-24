import { idOf } from '../sessions/catalog.js';
import { MEMBERS_KEY } from '../sessions/members.js';
import { CONVERSATION_PROVIDER } from '../conversations/agent.js';
import { accessMembersOf, PARTICIPANTS_KEY } from '../conversations/participants.js';
import type { ConversationLive } from '../conversations/agent.js';
import type { ConversationBridge, ConversationCalls, ConversationStore, Participant } from '../types/conversations.js';
import type { HostContext } from './context.js';
import type { Origin } from './state.js';

/**
 * The host's side of its conversations: which sessions are conversations,
 * the one writer of participants and `members`, and attached transport bridges.
 */
export interface Conversations {
  store: ConversationStore;
  /** Each open conversation, by its session URI. */
  live: Map<string, ConversationLive>;
  /** Whether a session is one of the host's conversations. */
  isConversation(uri: string): boolean;
  /** A conversation's participants, from the open conversation or else from the store. */
  participants(uri: string): Promise<Participant[] | undefined>;
  /** Replace a conversation's participants and its `members`, and say the change. */
  setParticipants(uri: string, participants: readonly Participant[], origin?: Origin): Promise<void>;
  /** Active bridge for a conversation URI, if any. */
  bridgeOf(uri: string): ConversationBridge | undefined;
  /** What a plugin asks of conversations; the plugin host checks kind / bridge ownership first. */
  calls: ConversationCalls;
  /**
   * Whether a conversation is shut to the participant a session speaks for:
   * the conversation names no entry for it, or its entry says `reads: false`.
   */
  shutTo(uri: string, participant: string): boolean;
}

export function createConversations(ctx: HostContext, store: ConversationStore, live: Map<string, ConversationLive>): Conversations {
  const bridges = new Map<string, { by: string; bridge: ConversationBridge }>();

  const isConversation = (uri: string): boolean => {
    if (live.has(uri)) return true;
    const provider = ctx.sessions.get(uri)?.agent.provider ?? ctx.owners.get(uri)?.provider ?? ctx.kept.provider(idOf(uri));
    return provider === CONVERSATION_PROVIDER;
  };
  const participants = async (uri: string): Promise<Participant[] | undefined> => {
    if (!isConversation(uri)) return undefined;
    const open = live.get(uri);
    if (open !== undefined) return open.participants();
    return (await store.read(idOf(uri)))?.participants;
  };
  const setParticipants = async (uri: string, given: readonly Participant[], origin?: Origin): Promise<void> => {
    const id = idOf(uri);
    const list = given.map((one) => ({ ...one }));
    await store.setParticipants(id, list);
    const members = accessMembersOf(list);
    ctx.kept.setConfig(id, { ...ctx.kept.config(id), [PARTICIPANTS_KEY]: list, [MEMBERS_KEY]: members });
    live.get(uri)?.setParticipants(list);
    ctx.dispatch(uri, { type: 'session/configChanged', config: { [PARTICIPANTS_KEY]: list, [MEMBERS_KEY]: members } }, origin);
    void ctx.fire({ type: 'participants_changed', session: uri, participants: list });
  };
  const opened = async (uri: string): Promise<ConversationLive> => {
    if (!isConversation(uri)) throw new Error(`${uri} is no conversation`);
    if (!live.has(uri)) await ctx.wake(uri);
    const open = live.get(uri);
    if (open === undefined) throw new Error(`${uri} could not be opened`);
    return open;
  };
  const bridgeOf = (uri: string): ConversationBridge | undefined => bridges.get(uri)?.bridge;
  const shutTo = (uri: string, participant: string): boolean => {
    if (!isConversation(uri)) return false;
    const kept = live.get(uri)?.participants() ?? ctx.kept.config(idOf(uri))?.[PARTICIPANTS_KEY];
    if (!Array.isArray(kept)) return true;
    return !kept.some((one: Participant) => one?.id === participant && one.reads !== false);
  };
  return {
    store,
    live,
    isConversation,
    shutTo,
    participants,
    setParticipants,
    bridgeOf,
    calls: {
      participants,
      messages: async (uri, last) => (isConversation(uri) ? await store.turns(idOf(uri), last) : []),
      post: async (uri, participant, text, options) => await (await opened(uri)).post(participant, text, options),
      setParticipant: async (uri, participant, fields) => {
        const list = await participants(uri);
        if (list === undefined || !list.some((one) => one.id === participant)) throw new Error(`${participant} is no participant of ${uri}`);
        await setParticipants(uri, list.map((one) => {
          if (one.id !== participant) return one;
          const next: Participant = { id: one.id, ...(one.name === undefined ? {} : { name: one.name }) };
          const speaks = Object.hasOwn(fields, 'speaks') ? fields.speaks : one.speaks;
          const reads = Object.hasOwn(fields, 'reads') ? fields.reads : one.reads;
          return { ...next, ...(speaks === undefined ? {} : { speaks }), ...(reads === undefined ? {} : { reads }) };
        }));
      },
      setParticipants: async (uri, next) => {
        if (!isConversation(uri)) throw new Error(`${uri} is no conversation`);
        await setParticipants(uri, next);
      },
      attachBridge: (uri, by, bridge) => {
        const existing = bridges.get(uri);
        if (existing !== undefined && existing.by !== by) {
          throw new Error(`${uri} already has a bridge owned by plugin ${existing.by}`);
        }
        bridges.set(uri, { by, bridge });
        live.get(uri)?.setBridge(bridge);
        return () => {
          if (bridges.get(uri)?.bridge === bridge) {
            bridges.delete(uri);
            live.get(uri)?.setBridge(undefined);
          }
        };
      },
      bridgeOwner: (uri) => bridges.get(uri)?.by,
      conversationsWith: async (participant) => {
        const found: string[] = [];
        for (const head of await store.list()) {
          const conv = await store.read(head.id);
          if (conv?.participants.some((one) => one.id === participant) === true) found.push(ctx.nameOf(head.id));
        }
        return found;
      },
    },
  };
}
