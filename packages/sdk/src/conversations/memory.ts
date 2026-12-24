import type { Bag } from '../types/common.js';
import type { ConversationHead, ConversationStore, Participant } from '../types/conversations.js';

/**
 * Conversations kept in memory, which a process forgets when it ends.
 *
 * The store a host gets where it is handed none, as `memorySessions` is for
 * sessions. A daemon hands it the file store, and a plugin a database's.
 */
export function memoryConversations(): ConversationStore {
  const held = new Map<string, { head: ConversationHead; participants: Participant[]; turns: Bag[] }>();
  return {
    list: async () => [...held.values()].map((one) => ({ ...one.head })),
    read: async (id) => {
      const one = held.get(id);
      return one === undefined ? undefined : { head: { ...one.head }, participants: one.participants.map((each) => ({ ...each })) };
    },
    create: async (head, participants) => {
      if (held.has(head.id)) return;
      held.set(head.id, { head: { ...head }, participants: participants.map((each) => ({ ...each })), turns: [] });
    },
    setParticipants: async (id, participants) => {
      const one = held.get(id);
      if (one !== undefined) one.participants = participants.map((each) => ({ ...each }));
    },
    append: async (id, turn) => { held.get(id)?.turns.push(turn); },
    turns: async (id, last) => {
      const turns = held.get(id)?.turns ?? [];
      return last === undefined ? [...turns] : turns.slice(-last);
    },
  };
}
