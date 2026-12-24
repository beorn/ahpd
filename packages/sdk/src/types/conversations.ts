import type { Bag } from './common.js';
import type { MessageAttachment } from './session.js';

/**
 * Conversations: sessions of the host's `conversation` agent, with no model,
 * whose participants are people, teams, bots, flows, and external contacts.
 *
 * A group chat is simply a conversation with multiple participants and no
 * external bridge. A bridged chat (WhatsApp, Telegram, webchat, ...) is a
 * conversation with a bridge attached by a messaging plugin.
 *
 * The record of a conversation is its head, its participants and its messages,
 * kept behind `HostOptions.conversations`. `memoryConversations()` keeps them
 * in memory, the daemon keeps them in files, and a plugin takes the port over
 * with `registerConversations` to keep them in a database.
 */

/**
 * When a participant that something answers for speaks: on a mention of it, on
 * a reply to one of its messages, on either, on every message, or never.
 * The host keeps it and does not act on it; the plugin that answers for the
 * participant reads it.
 */
export const SPEAKING = ['mention', 'reply', 'mention-or-reply', 'always', 'observe'] as const;

/** One of `SPEAKING`. */
export type Speaks = (typeof SPEAKING)[number];

/**
 * One participant of a conversation.
 *
 * `id` is a person's `user:<id>`, a team's `team:<id>`, a bot's `bot:<slug>`,
 * a flow's `flow:<id>`, or an external contact's `contact:<id>`. Only `user:`
 * and `team:` entries grant host session access via `members`, which the host
 * writes from the participants. `reads` is whether a session that speaks for
 * this participant may read the conversation, yes where absent. `name` is what
 * a client shows for one that is not a person.
 */
export interface Participant {
  id: string;
  speaks?: Speaks;
  reads?: boolean;
  name?: string;
}

/** Options for posting into a conversation as a participant. */
export interface ConversationPostOptions {
  /** The turn id this post replies to, kept under `_meta['ahpd.replyTo']`. */
  replyTo?: string;
  /** Optional attachments (e.g. images, audio, documents) carried by the post. */
  attachments?: MessageAttachment[];
  /** Optional extra `_meta` keys merged onto the message (never overrides `ahpd.participant`). */
  meta?: Record<string, unknown>;
  /**
   * When true, skips invoking the conversation's attached bridge `beforeSend`.
   * Used by the bridge plugin itself when mirroring inbound or already-delivered messages.
   */
  skipBridge?: boolean;
}

/** A message about to be committed into a bridged conversation. */
export interface ConversationBridgeMessage {
  session: string;
  chat: string;
  turn: string;
  text: string;
  participant?: string;
  replyTo?: string;
  attachments?: readonly MessageAttachment[];
  meta?: Record<string, unknown>;
}

/** What a conversation bridge answers before a message is committed. */
export interface ConversationBridgeResult {
  /** When set, refuses the turn cleanly with this reason (nothing is stored or emitted). */
  reject?: string;
  /** Optional extra `_meta` keys merged onto the committed turn (e.g. external message id). */
  meta?: Record<string, unknown>;
}

/**
 * A transport bridge attached to a conversation by a messaging plugin.
 *
 * Intercepts outbound messages before they are stored so the bridge can check
 * platform rules (such as WhatsApp's 24-hour window), perform implicit takeover,
 * and deliver to the external platform.
 */
export interface ConversationBridge {
  beforeSend?(message: ConversationBridgeMessage): Promise<ConversationBridgeResult | void> | ConversationBridgeResult | void;
}

/**
 * The calls a plugin's conversation methods end in, which the host fills in,
 * with `PluginHost` checking kind / bridge ownership first.
 */
export interface ConversationCalls {
  /** A conversation's participants, or nothing for a session that is no conversation. */
  participants(uri: string): Promise<Participant[] | undefined>;
  /** A conversation's last messages, oldest first. */
  messages(uri: string, last?: number): Promise<Bag[]>;
  /** Post as a participant, and say the turn's id. */
  post(uri: string, participant: string, text: string, options?: ConversationPostOptions): Promise<string>;
  /** Change what a participant's entry says of its speaking and its reading. */
  setParticipant(uri: string, participant: string, fields: Pick<Participant, 'reads' | 'speaks'>): Promise<void>;
  /** Replace the full participant list of a conversation (for the plugin that owns its bridge). */
  setParticipants(uri: string, participants: readonly Participant[]): Promise<void>;
  /** Attach a bridge to a conversation, returning a disposer that removes it. */
  attachBridge(uri: string, by: string, bridge: ConversationBridge): () => void;
  /** Which plugin currently holds the bridge for a conversation, if any. */
  bridgeOwner(uri: string): string | undefined;
  /** The conversations whose participants name this one, by session URI. */
  conversationsWith(participant: string): Promise<string[]>;
}

/** A conversation's head: what it is called, and when and where it was made. */
export interface ConversationHead {
  /** The conversation's session id, the id inside its URI. */
  id: string;
  title: string;
  createdAt: string;
  /** The folder its session reports, where it was made with one. */
  workingDirectory?: string;
}

/** A conversation as the store reads it back, its messages apart. */
export interface Conversation {
  head: ConversationHead;
  participants: Participant[];
}

/**
 * Where conversations are kept.
 *
 * A turn is the protocol's `Turn`, whole, as the conversation agent ends it: a
 * person's message, or a participant's post with its words as the answer.
 * Every call may answer at once or later, so a database is a store as much as
 * a map is.
 */
export interface ConversationStore {
  /** Every conversation's head. */
  list(): Promise<ConversationHead[]>;
  /** One conversation, or nothing where none is kept under the id. */
  read(id: string): Promise<Conversation | undefined>;
  /** Keep a new conversation, with its first participants. */
  create(head: ConversationHead, participants: readonly Participant[]): Promise<void>;
  /** Replace a conversation's participants. */
  setParticipants(id: string, participants: readonly Participant[]): Promise<void>;
  /** Add one turn at the end of a conversation's messages. */
  append(id: string, turn: Bag): Promise<void>;
  /** A conversation's turns, oldest first: the last `last` of them where it is given. */
  turns(id: string, last?: number): Promise<Bag[]>;
}
