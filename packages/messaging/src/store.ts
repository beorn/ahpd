import { createHash } from 'node:crypto';
import type { RecordCollection, StoredRecord } from '@ahpd/sdk';
import type { DeliveryStatus } from './contract.js';
import type { ContactRecord, ConversationRecord, MessageRecord, PersonLink } from './types.js';

/** Monotonic rank for delivery status transitions (`failed` is terminal). */
const STATUS_RANK: Record<DeliveryStatus, number> = {
  sent: 1,
  delivered: 2,
  read: 3,
  failed: 4,
};

/** Whether moving from `current` to `next` is a valid monotonic transition. */
export const shouldAdvanceStatus = (current: DeliveryStatus, next: DeliveryStatus): boolean => {
  if (current === 'failed') return false;
  if (next === 'failed') return true;
  return STATUS_RANK[next] > STATUS_RANK[current];
};

/** Valid record slug (`[a-z][a-z0-9-]*`) derived deterministically from arbitrary parts. */
const recordSlug = (prefix: string, parts: readonly string[]): string =>
  `${prefix}-${createHash('sha256').update(parts.join('\u0000'), 'utf8').digest('hex').slice(0, 24)}`;

export interface MessagingStore {
  listContacts(): Promise<ContactRecord[]>;
  getContact(id: string): Promise<ContactRecord | undefined>;
  findContact(connectorId: string, externalUserId: string): Promise<ContactRecord | undefined>;
  saveContact(contact: ContactRecord): Promise<void>;
  deleteContact(id: string): Promise<void>;

  listConversations(): Promise<ConversationRecord[]>;
  getConversation(id: string): Promise<ConversationRecord | undefined>;
  findConversationByExternal(connectorId: string, externalChatId: string): Promise<ConversationRecord | undefined>;
  findConversationBySession(sessionUri: string): Promise<ConversationRecord | undefined>;
  saveConversation(conversation: ConversationRecord): Promise<void>;
  deleteConversation(id: string): Promise<void>;

  listMessages(conversationId: string, limit?: number): Promise<MessageRecord[]>;
  findMessageByExternal(connectorId: string, externalId: string): Promise<MessageRecord | undefined>;
  saveMessage(message: MessageRecord): Promise<void>;
  updateMessageStatus(connectorId: string, externalId: string, status: DeliveryStatus, error?: string): Promise<MessageRecord | undefined>;
  updateMessageReaction(connectorId: string, externalId: string, sender: string, emoji: string): Promise<MessageRecord | undefined>;

  markSeen(connectorId: string, externalId: string): Promise<boolean>;

  listLinks(): Promise<PersonLink[]>;
  findLink(connectorId: string, externalUserId: string): Promise<PersonLink | undefined>;
  findLinksForPerson(person: string): Promise<PersonLink[]>;
  saveLink(link: PersonLink): Promise<void>;
  deleteLink(id: string): Promise<void>;
}

interface Collections {
  contacts: RecordCollection;
  conversations: RecordCollection;
  messages: RecordCollection;
  dedupe: RecordCollection;
  links: RecordCollection;
}

const fromStored = <T>(raw: StoredRecord | undefined): T | undefined => {
  if (raw === undefined) return undefined;
  return (raw['data'] ?? raw) as T;
};

const toStored = (id: string, data: unknown): StoredRecord => ({ id, data });

export function createMessagingStore(collections: Collections): MessagingStore {
  const listAll = async <T>(col: RecordCollection): Promise<T[]> => {
    const rows = await col.list();
    return rows.map((one) => fromStored<T>(one)).filter((one): one is T => one !== undefined);
  };

  return {
    listContacts: () => listAll<ContactRecord>(collections.contacts),
    getContact: async (id) => fromStored<ContactRecord>(await collections.contacts.get(id)),
    findContact: async (connectorId, externalUserId) => {
      const all = await listAll<ContactRecord>(collections.contacts);
      return all.find((one) => one.connectorId === connectorId && one.externalUserId === externalUserId);
    },
    saveContact: async (contact) => {
      await collections.contacts.put(toStored(contact.id, contact));
    },
    deleteContact: async (id) => {
      await collections.contacts.remove(id);
    },

    listConversations: () => listAll<ConversationRecord>(collections.conversations),
    getConversation: async (id) => fromStored<ConversationRecord>(await collections.conversations.get(id)),
    findConversationByExternal: async (connectorId, externalChatId) => {
      const all = await listAll<ConversationRecord>(collections.conversations);
      return all.find((one) => one.connectorId === connectorId && one.externalChatId === externalChatId);
    },
    findConversationBySession: async (sessionUri) => {
      const all = await listAll<ConversationRecord>(collections.conversations);
      return all.find((one) => one.sessionUri === sessionUri);
    },
    saveConversation: async (conversation) => {
      await collections.conversations.put(toStored(conversation.id, conversation));
    },
    deleteConversation: async (id) => {
      const msgs = await collections.messages.list();
      for (const row of msgs) {
        const msg = fromStored<MessageRecord>(row);
        if (msg?.conversationId === id) {
          await collections.messages.remove(row.id);
        }
      }
      await collections.conversations.remove(id);
    },

    listMessages: async (conversationId, limit) => {
      const all = (await listAll<MessageRecord>(collections.messages))
        .filter((one) => one.conversationId === conversationId)
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      return limit === undefined ? all : all.slice(-limit);
    },
    findMessageByExternal: async (connectorId, externalId) => {
      const key = recordSlug('m', [connectorId, externalId]);
      const direct = fromStored<MessageRecord>(await collections.messages.get(key));
      if (direct !== undefined) return direct;
      const all = await listAll<MessageRecord>(collections.messages);
      return all.find((one) => one.connectorId === connectorId && one.externalId === externalId);
    },
    saveMessage: async (message) => {
      const key = recordSlug('m', [message.connectorId, message.externalId]);
      await collections.messages.put(toStored(key, message));
    },
    updateMessageStatus: async (connectorId, externalId, status, error) => {
      const key = recordSlug('m', [connectorId, externalId]);
      const held = fromStored<MessageRecord>(await collections.messages.get(key));
      if (held === undefined) return undefined;
      if (!shouldAdvanceStatus(held.status, status)) return held;
      const updated: MessageRecord = {
        ...held,
        status,
        ...(error === undefined ? {} : { error }),
      };
      await collections.messages.put(toStored(key, updated));
      return updated;
    },
    updateMessageReaction: async (connectorId, externalId, sender, emoji) => {
      const key = recordSlug('m', [connectorId, externalId]);
      const held = fromStored<MessageRecord>(await collections.messages.get(key));
      if (held === undefined) return undefined;
      const nextReactions = { ...held.reactions };
      if (emoji === '') delete nextReactions[sender];
      else nextReactions[sender] = emoji;
      const updated: MessageRecord = { ...held, reactions: nextReactions };
      await collections.messages.put(toStored(key, updated));
      return updated;
    },

    markSeen: async (connectorId, externalId) => {
      const key = recordSlug('d', [connectorId, externalId]);
      const already = await collections.dedupe.get(key);
      if (already !== undefined) return false;
      await collections.dedupe.put({ id: key, seenAt: new Date().toISOString() });
      return true;
    },

    listLinks: () => listAll<PersonLink>(collections.links),
    findLink: async (connectorId, externalUserId) => {
      const all = await listAll<PersonLink>(collections.links);
      return all.find((one) => one.connectorId === connectorId && one.externalUserId === externalUserId);
    },
    findLinksForPerson: async (person) => {
      const all = await listAll<PersonLink>(collections.links);
      return all.filter((one) => one.person === person);
    },
    saveLink: async (link) => {
      await collections.links.put(toStored(link.id, link));
    },
    deleteLink: async (id) => {
      await collections.links.remove(id);
    },
  };
}
