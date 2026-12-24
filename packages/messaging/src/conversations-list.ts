import type { ListDeclaration, ListKind, ListQuery, ListRow, Principal } from '@ahpd/sdk';
import { conversationUriOf } from './hub.js';
import type { MessagingHub } from './hub.js';
import type { MessagingStore } from './store.js';
import type { ConversationRecord } from './types.js';

export const CONVERSATIONS_CHANNEL = 'x-ahpd-conversations';
export const CONVERSATION_LIST = 'conversation';
export const CONVERSATION_KIND = 'bridged';

const readerTeams = (reader: Principal): string[] =>
  [...new Set((reader.memberships ?? []).map((one) => one.split(':')[0] ?? '').filter((one) => one !== ''))];

export const canReadConversation = (conv: ConversationRecord, reader: Principal | undefined): boolean => {
  if (reader === undefined) return true;
  if (reader.can('*:*') === true || reader.can('session:others') === true) return true;
  if (conv.owner === undefined || conv.owner === 'host') return true;
  if (conv.owner === `user:${reader.id}`) return true;
  if (conv.assignee === `user:${reader.id}`) return true;
  if (conv.owner.startsWith('team:') && readerTeams(reader).includes(conv.owner.slice(5))) return true;
  if (conv.waitingTeam?.startsWith('team:') && readerTeams(reader).includes(conv.waitingTeam.slice(5))) return true;
  return false;
};

export const conversationListDeclaration = (): ListDeclaration => ({
  name: CONVERSATION_LIST,
  channel: CONVERSATIONS_CHANNEL,
  title: 'Conversations',
  description: 'Bridged conversations across WhatsApp, Instagram, Telegram, Messenger, and webchat.',
  icon: 'inbox',
  filters: [
    { field: 'mode', type: 'enum' },
    { field: 'hasUnread', type: 'boolean' },
    { field: 'isGroup', type: 'boolean' },
  ],
  search: ['title', 'contactPhone', 'lastMessageText', 'connectorId', 'platform'],
  sorts: ['lastMessageAt', 'unreadCount', 'updatedAt', 'title'],
  defaultSort: '-lastMessageAt',
  display: {
    layout: 'inbox',
    placement: 'primary',
    title: 'title',
    subtitle: 'lastMessageText',
    timestamp: 'lastMessageAt',
    badge: 'mode',
    counter: 'unreadCount',
    icon: 'platform',
    meta: ['connectorId', 'assignee', 'waitingTeam', 'windowUntil'],
  },
  open: {
    kind: 'detail',
  },
});

export function conversationToFlatRecord(conv: ConversationRecord, hub: MessagingHub): Record<string, unknown> {
  const driver = hub.platform(conv.platform);
  const caps = driver?.capabilities;
  const templatesSupported = caps?.window?.template === true;
  const windowOpen = conv.windowUntil === undefined ? true : Date.parse(conv.windowUntil) > Date.now();
  return {
    conversationUri: conversationUriOf(conv.id),
    sessionUri: conv.sessionUri ?? '',
    platform: conv.platform,
    connectorId: conv.connectorId,
    externalChatId: conv.externalChatId,
    isGroup: conv.isGroup,
    title: conv.title,
    contact: conv.contactId === undefined ? '' : `contact://${conv.contactId}`,
    contactId: conv.contactId ?? '',
    contactPhone: conv.contactPhone ?? '',
    mode: conv.mode,
    responder: conv.responder ?? '',
    assignee: conv.assignee ?? '',
    waitingTeam: conv.waitingTeam ?? '',
    unreadCount: conv.unreadCount,
    hasUnread: conv.unreadCount > 0,
    lastMessageText: conv.lastMessageText ?? '',
    lastMessageAt: conv.lastMessageAt ?? conv.updatedAt,
    windowUntil: conv.windowUntil ?? '',
    windowOpen,
    window: {
      ...(conv.windowUntil === undefined ? {} : { expiresAt: conv.windowUntil }),
      open: windowOpen,
      ...(templatesSupported ? { expiredAction: `${CONVERSATION_KIND}/send-template` } : {}),
    },
    capabilities: {
      reply: true,
      reactions: caps?.reactions ?? false,
      templates: templatesSupported,
      edit: caps?.edit ?? false,
      delete: caps?.delete ?? false,
      typing: caps?.typing ?? false,
      media: caps?.media ?? [],
      choices: caps?.choices ?? { buttons: 0 },
    },
    updatedAt: conv.updatedAt,
  };
}

const matchesQuery = (conv: ConversationRecord, query: ListQuery): boolean => {
  for (const [field, values] of Object.entries(query.filters)) {
    if (values.length === 0) continue;
    if (field === 'mode' && !values.includes(conv.mode)) return false;
    if (field === 'hasUnread' && !values.includes(String(conv.unreadCount > 0))) return false;
    if (field === 'isGroup' && !values.includes(String(conv.isGroup))) return false;
  }
  if (query.search !== undefined && query.search.trim() !== '') {
    const q = query.search.trim().toLowerCase();
    const haystack = [conv.title, conv.contactPhone ?? '', conv.lastMessageText ?? '', conv.connectorId, conv.platform].join(' ').toLowerCase();
    if (!haystack.includes(q)) return false;
  }
  return true;
};

export function bridgedConversationKind(store: MessagingStore, hub: MessagingHub): ListKind {
  const toRow = (conv: ConversationRecord): ListRow => ({
    id: conv.id,
    ...(conv.owner === undefined ? {} : { owner: conv.owner }),
    record: conversationToFlatRecord(conv, hub),
  });

  return {
    channel: CONVERSATIONS_CHANNEL,
    name: CONVERSATION_KIND,
    title: 'Bridged conversation',
    description: 'An external messaging conversation (WhatsApp, Instagram, Telegram, Messenger, webchat).',
    class: 'data',
    schema: {
      type: 'object',
      properties: {
        conversationUri: { type: 'string', title: 'Conversation URI', readOnly: true },
        platform: { type: 'string', title: 'Platform', readOnly: true },
        connectorId: { type: 'string', title: 'Connector', readOnly: true },
        title: { type: 'string', title: 'Title' },
        contact: { type: 'string', title: 'Contact', readOnly: true },
        contactPhone: { type: 'string', title: 'Phone', readOnly: true },
        isGroup: { type: 'boolean', title: 'Group chat', readOnly: true },
        mode: {
          type: 'string',
          title: 'Mode',
          enum: ['waiting', 'person', 'flow', 'bot', 'closed'],
          enumLabels: {
            waiting: 'Waiting',
            person: 'Assigned',
            flow: 'Flow',
            bot: 'Bot',
            closed: 'Closed',
          },
        },
        responder: { type: 'string', title: 'Responder (e.g. bot://<slug> or flow://<id>)' },
        assignee: { type: 'string', title: 'Assignee (e.g. user:ana)' },
        waitingTeam: { type: 'string', title: 'Waiting team (e.g. team:support)' },
        unreadCount: { type: 'integer', title: 'Unread', readOnly: true },
        hasUnread: { type: 'boolean', title: 'Unread', readOnly: true },
        lastMessageText: { type: 'string', title: 'Last message', readOnly: true },
        lastMessageAt: { type: 'string', format: 'date-time', title: 'Last message at', readOnly: true },
        windowUntil: { type: 'string', format: 'date-time', title: 'Window expires', readOnly: true },
        windowOpen: { type: 'boolean', title: 'Window open', readOnly: true },
        updatedAt: { type: 'string', format: 'date-time', title: 'Updated', readOnly: true },
      },
    },
    operations: [
      {
        id: 'take',
        label: 'Take over',
        description: 'Assign this conversation to yourself and pause automated responders.',
        icon: 'hand',
        offered: (record) => record['mode'] !== 'closed',
      },
      {
        id: 'release',
        label: 'Release',
        description: 'Return this conversation to the waiting queue, a flow, or a bot.',
        icon: 'bot',
        input: {
          type: 'object',
          properties: {
            target: {
              type: 'string',
              title: 'Return to',
              enum: ['waiting', 'flow', 'bot'],
              enumLabels: { waiting: 'Waiting queue', flow: 'Flow', bot: 'Bot' },
              default: 'waiting',
            },
            responder: { type: 'string', title: 'Responder URI (optional, e.g. flow://welcome)' },
          },
        },
        offered: (record) => record['mode'] !== 'closed',
      },
      {
        id: 'assign',
        label: 'Assign',
        description: 'Assign this conversation to a person (e.g. user:ana).',
        icon: 'user',
        input: {
          type: 'object',
          required: ['assignee'],
          properties: {
            assignee: { type: 'string', title: 'Assignee (e.g. user:ana)' },
          },
        },
        offered: (record) => record['mode'] !== 'closed',
      },
      {
        id: 'send-template',
        label: 'Send template',
        description: 'Send an approved template message (works even outside the 24h messaging window).',
        icon: 'template',
        input: {
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string', title: 'Template name' },
            language: { type: 'string', title: 'Language code', default: 'en_US' },
            values: { type: 'array', items: { type: 'string' }, title: 'Body parameters' },
          },
        },
        offered: (record) => {
          const caps = record['capabilities'] as Record<string, unknown> | undefined;
          return caps?.['templates'] === true;
        },
      },
      {
        id: 'close',
        label: 'Close',
        description: 'Mark this conversation closed.',
        icon: 'close',
        confirmation: 'Close this conversation?',
        offered: (record) => record['mode'] !== 'closed',
      },
    ],
    rows: {
      list: async (query, _instance, reader) => {
        const all = (await store.listConversations())
          .filter((one) => canReadConversation(one, reader) && matchesQuery(one, query));
        const sort = query.sort ?? '-lastMessageAt';
        const desc = sort.startsWith('-');
        const field = desc ? sort.slice(1) : sort;
        all.sort((a, b) => {
          if (field === 'unreadCount') {
            return desc ? b.unreadCount - a.unreadCount : a.unreadCount - b.unreadCount;
          }
          const av = field === 'title' ? a.title : field === 'updatedAt' ? a.updatedAt : (a.lastMessageAt ?? a.updatedAt);
          const bv = field === 'title' ? b.title : field === 'updatedAt' ? b.updatedAt : (b.lastMessageAt ?? b.updatedAt);
          return desc ? bv.localeCompare(av) : av.localeCompare(bv);
        });
        return all.map(toRow);
      },
      read: async (id, _instance, reader) => {
        const found = await store.getConversation(id);
        if (found === undefined || !canReadConversation(found, reader)) return undefined;
        return toRow(found);
      },
    },
    invoke: async (operation, row, input = {}) => {
      if (row === undefined) throw new Error(`Conversation operation ${operation} requires a target conversation`);
      const conv = await store.getConversation(row.id);
      if (conv === undefined) throw new Error(`Conversation ${row.id} not found`);
      if (operation === 'update') {
        const rawMode = typeof input['mode'] === 'string' && ['waiting', 'person', 'flow', 'bot', 'closed'].includes(input['mode'])
          ? input['mode'] as 'waiting' | 'person' | 'flow' | 'bot' | 'closed'
          : undefined;
        await hub.updateConversation(conv.id, {
          ...(typeof input['title'] === 'string' ? { title: input['title'] } : {}),
          ...(rawMode === undefined ? {} : { mode: rawMode }),
          ...(typeof input['responder'] === 'string' ? { responder: input['responder'] } : {}),
          ...(typeof input['assignee'] === 'string' ? { assignee: input['assignee'] } : {}),
          ...(typeof input['waitingTeam'] === 'string' ? { waitingTeam: input['waitingTeam'] } : {}),
        });
        return;
      }
      if (operation === 'take') {
        const assignee = typeof input['assignee'] === 'string' && input['assignee'].trim() !== '' ? input['assignee'].trim() : 'user:root';
        await hub.take(conv.id, assignee);
        return;
      }
      if (operation === 'release') {
        const rawTarget = String(input['target'] ?? 'waiting');
        const target = rawTarget === 'flow' || rawTarget === 'bot' ? rawTarget : 'waiting';
        const responder = typeof input['responder'] === 'string' && input['responder'].trim() !== '' ? input['responder'].trim() : undefined;
        await hub.release(conv.id, target, responder);
        return;
      }
      if (operation === 'assign') {
        const assignee = String(input['assignee'] ?? '').trim();
        if (assignee === '') throw new Error('assignee is required');
        await hub.assign(conv.id, assignee);
        return;
      }
      if (operation === 'send-template') {
        const name = String(input['name'] ?? '').trim();
        if (name === '') throw new Error('Template name is required');
        const language = typeof input['language'] === 'string' && input['language'].trim() !== '' ? input['language'].trim() : 'en_US';
        const values = Array.isArray(input['values']) ? input['values'].map(String) : undefined;
        await hub.sendTemplateToConversation(conv.id, 'messaging:operator', name, language, values);
        return;
      }
      if (operation === 'close') {
        await hub.closeConversation(conv.id);
        return;
      }
      if (operation === 'remove') {
        await hub.removeConversation(conv.id);
        return;
      }
      throw new Error(`Unknown conversation operation: ${operation}`);
    },
  };
}
