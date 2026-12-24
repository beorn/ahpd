import { Status, idOf } from '../sessions/catalog.js';
import { uriOf } from '../resources/fileuri.js';
import { checkParticipants, PARTICIPANT_META, PARTICIPANTS_KEY, PARTICIPANTS_PROPERTY, REPLY_TO_META } from './participants.js';
import type { Agent, Listed, Start } from '../types/agent.js';
import type { Bag } from '../types/common.js';
import type { ConversationBridge, ConversationHead, ConversationPostOptions, ConversationStore, Participant } from '../types/conversations.js';
import type { MessageAttachment, MessageFrom, Session, TurnOptions } from '../types/session.js';

/** The provider id of the host's conversation agent. */
export const CONVERSATION_PROVIDER = 'conversation';

/**
 * One open conversation, as the host reaches it: its participants, its bridge,
 * and its turns.
 */
export interface ConversationLive {
  participants(): Participant[];
  setParticipants(participants: readonly Participant[]): void;
  setBridge(bridge: ConversationBridge | undefined): void;
  /** Post `text` as a turn of a participant's own, and say its turn id. */
  post(participant: string, text: string, options?: ConversationPostOptions): Promise<string>;
}

/** What the conversation agent tells the host. */
export interface ConversationHooks {
  /** Each open conversation, by its session URI. */
  live: Map<string, ConversationLive>;
  /** Read any bridge attached to a conversation (including before it opened). */
  bridgeOf?(uri: string): ConversationBridge | undefined;
  /** Say what went wrong with the store, for the operator to read. */
  problem(line: string): void;
  /** Hear each message a conversation keeps, a person's or a post. */
  heard?(message: {
    session: string;
    chat: string;
    turn: string;
    text: string;
    participant?: string;
    replyTo?: string;
    attachments?: MessageAttachment[];
    meta?: Record<string, unknown>;
  }): void;
  /** Hear a conversation made with its first participants. */
  made?(session: string, participants: Participant[]): void;
}

/** One conversation turn's state, as the protocol's reducer keeps one that ended. */
type ConversationTurn = Bag & { id: string; startedAt: string };

/** What `Agent.transcript` answers, named by query rather than imported twice. */
type Transcript = NonNullable<Awaited<ReturnType<NonNullable<Agent['transcript']>>>>;

/** The title a conversation is listed under where it was made with none. */
const UNTITLED = 'Conversation';

/**
 * The host's conversation agent: a session with no model, which declares members.
 *
 * A group chat is an unbridged conversation with multiple participants.
 * A bridged chat (WhatsApp, Telegram, webchat, ...) attaches a bridge whose
 * `beforeSend` can reject or deliver outbound turns before they commit.
 */
export function conversationAgent(store: ConversationStore, hooks: ConversationHooks): Agent<Promise<Session>> {
  /** Write one turn through, said as a problem where the store refuses it. */
  const kept = (id: string, turn: ConversationTurn): void => {
    store.append(id, turn).catch((error: unknown) => {
      hooks.problem(`conversation ${id}: a message was not kept: ${error instanceof Error ? error.message : String(error)}`);
    });
  };

  function conversation(start: Start, head: ConversationHead, first: Participant[], turns: ConversationTurn[]): Session {
    let participants = first;
    let bridge: ConversationBridge | undefined = hooks.bridgeOf?.(start.uri);
    let modified = turns.at(-1)?.startedAt ?? head.createdAt;
    const folders = head.workingDirectory === undefined ? [] : [uriOf(head.workingDirectory)];
    const settings = (): Record<string, unknown> => ({ ...start.settings, title: head.title, [PARTICIPANTS_KEY]: participants });

    const keep = (turn: ConversationTurn): void => {
      turns.push(turn);
      modified = turn.startedAt;
      kept(head.id, turn);
    };

    hooks.live.set(start.uri, {
      participants: () => participants,
      setParticipants: (next) => { participants = next.map((one) => ({ ...one })); },
      setBridge: (next) => { bridge = next; },
      post: async (participant, text, options) => {
        const turnId = `post-${crypto.randomUUID()}`;
        const replyTo = options?.replyTo;
        const attachments = options?.attachments;
        const extraMeta: Record<string, unknown> = { ...(options?.meta ?? {}) };
        delete extraMeta[PARTICIPANT_META];
        delete extraMeta[REPLY_TO_META];

        const activeBridge = bridge ?? hooks.bridgeOf?.(start.uri);
        if (options?.skipBridge !== true && activeBridge?.beforeSend !== undefined) {
          const decision = await activeBridge.beforeSend({
            session: start.uri,
            chat: start.chatUri,
            turn: turnId,
            text,
            participant,
            ...(replyTo === undefined ? {} : { replyTo }),
            ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
            ...(Object.keys(extraMeta).length === 0 ? {} : { meta: extraMeta }),
          });
          if (decision?.reject !== undefined) throw new Error(decision.reject);
          if (decision?.meta !== undefined) {
            for (const [k, v] of Object.entries(decision.meta)) {
              if (k !== PARTICIPANT_META && k !== REPLY_TO_META) extraMeta[k] = v;
            }
          }
        }

        const startedAt = new Date().toISOString();
        const meta: Record<string, unknown> = {
          ...extraMeta,
          [PARTICIPANT_META]: participant,
          ...(replyTo === undefined ? {} : { [REPLY_TO_META]: replyTo }),
        };
        const isPerson = participant.startsWith('user:') || participant.startsWith('root:');
        const message: Bag = {
          text: isPerson ? text : '',
          origin: { kind: isPerson ? 'user' : 'agent' },
          _meta: meta,
          ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
        };
        const parts: Bag[] = isPerson
          ? []
          : [{ id: `${turnId}:reply`, kind: 'markdown', content: text }];
        keep({ id: turnId, startedAt, duration: 0, message, responseParts: parts, state: 'complete', usage: undefined });
        start.emit('chat', { type: 'chat/turnStarted', turnId, startedAt, message });
        for (const part of parts) {
          start.emit('chat', { type: 'chat/responsePart', turnId, part });
        }
        start.emit('chat', { type: 'chat/turnComplete', turnId, duration: 0 });
        hooks.heard?.({
          session: start.uri,
          chat: start.chatUri,
          turn: turnId,
          text,
          participant,
          ...(replyTo === undefined ? {} : { replyTo }),
          ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
          meta,
        });
        return turnId;
      },
    });

    return {
      uri: start.uri,
      chatUri: start.chatUri,
      models: () => [],
      agentId: () => head.id,
      customizations: () => start.seedCustomizations ?? [],
      allTurns: () => turns,
      status: () => Status.Idle,
      activity: () => undefined,
      title: () => head.title,
      modifiedAt: () => modified,
      workingDirectories: () => folders,
      sessionState: () => ({
        provider: CONVERSATION_PROVIDER,
        title: head.title,
        status: Status.Idle,
        lifecycle: 'ready',
        defaultChat: start.chatUri,
        chats: [{ resource: start.chatUri, title: head.title }],
        workingDirectories: folders,
        customizations: start.seedCustomizations ?? [],
        config: { schema: start.schema(), values: settings() },
      }),
      chatState: () => ({ resource: start.chatUri, title: head.title, status: Status.Idle, modifiedAt: modified, turns }),

      sendMessage: async (turnId: string, text: string, from?: MessageFrom, attachments?: MessageAttachment[], options?: TurnOptions) => {
        const said: Record<string, unknown> = { ...from?._meta };
        // A participant a client wrote is not the participant.
        delete said[PARTICIPANT_META];
        if (typeof said[REPLY_TO_META] !== 'string') delete said[REPLY_TO_META];
        const sender = options?.sender;
        const replyTo = typeof said[REPLY_TO_META] === 'string' ? said[REPLY_TO_META] : undefined;

        const activeBridge = bridge ?? hooks.bridgeOf?.(start.uri);
        if (activeBridge?.beforeSend !== undefined) {
          const decision = await activeBridge.beforeSend({
            session: start.uri,
            chat: start.chatUri,
            turn: turnId,
            text,
            ...(sender === undefined ? {} : { participant: sender }),
            ...(replyTo === undefined ? {} : { replyTo }),
            ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
            ...(Object.keys(said).length === 0 ? {} : { meta: said }),
          });
          if (decision?.reject !== undefined) throw new Error(decision.reject);
          if (decision?.meta !== undefined) {
            for (const [k, v] of Object.entries(decision.meta)) {
              if (k !== PARTICIPANT_META && k !== REPLY_TO_META) said[k] = v;
            }
          }
        }

        const meta: Record<string, unknown> = {
          ...said,
          ...(sender === undefined ? {} : { [PARTICIPANT_META]: sender }),
        };
        const message: Bag = {
          text,
          origin: from?.origin ?? { kind: 'user' },
          _meta: meta,
          ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
        };
        keep({ id: turnId, startedAt: new Date().toISOString(), duration: 0, message, responseParts: [], state: 'complete', usage: undefined });
        start.emit('chat', { type: 'chat/turnComplete', turnId, duration: 0 });
        hooks.heard?.({
          session: start.uri,
          chat: start.chatUri,
          turn: turnId,
          text,
          ...(sender === undefined ? {} : { participant: sender }),
          ...(replyTo === undefined ? {} : { replyTo }),
          ...(attachments === undefined || attachments.length === 0 ? {} : { attachments }),
          meta,
        });
      },
      changeModel: () => {},
      changeAgent: () => {},
      abort: () => {},
      setDraft: () => {},
      confirm: () => false,
      answer: () => false,
      settings,
      setCustomizationEnabled: async () => false,
      startMcpServer: async () => false,
      stopMcpServer: async () => false,
      close: () => { hooks.live.delete(start.uri); },
    };
  }

  /** A conversation's row for a list. */
  const rowOf = (head: ConversationHead): Listed => ({
    id: head.id,
    title: head.title,
    createdAt: head.createdAt,
    modifiedAt: head.createdAt,
    workingDirectories: head.workingDirectory === undefined ? [] : [uriOf(head.workingDirectory)],
  });

  return {
    provider: CONVERSATION_PROVIDER,
    displayName: 'Conversation',
    description: 'A conversation: people, teams, bots, flows and external contacts in one chat, with no model of its own.',
    members: true,
    schema: () => ({
      properties: {
        title: { type: 'string', title: 'Title', description: 'What the conversation is called.', sessionMutable: false },
        [PARTICIPANTS_KEY]: PARTICIPANTS_PROPERTY,
      },
    }),
    defaults: () => ({}),

    list: async () => (await store.list()).map(rowOf),
    find: async (id) => {
      const found = await store.read(id);
      return found === undefined ? undefined : rowOf(found.head);
    },
    transcript: async (id) => (await store.read(id) === undefined ? undefined : await store.turns(id) as Transcript),

    create: async (start) => {
      const id = start.resume ?? idOf(start.uri);
      const found = await store.read(id);
      if (found !== undefined) return conversation(start, found.head, found.participants, await store.turns(id) as ConversationTurn[]);
      const asked = checkParticipants(start.settings[PARTICIPANTS_KEY] ?? []);
      if (typeof asked === 'string') throw new Error(asked);
      const named = typeof start.settings['title'] === 'string' ? start.settings['title'].trim() : '';
      const head: ConversationHead = {
        id,
        title: named === '' ? UNTITLED : named,
        createdAt: new Date().toISOString(),
        ...(start.workingDirectory === undefined ? {} : { workingDirectory: start.workingDirectory }),
      };
      await store.create(head, asked);
      const made = conversation(start, head, asked, []);
      hooks.made?.(start.uri, asked);
      return made;
    },
  };
}
