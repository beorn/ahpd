import type { HostTool } from '@ahpd/sdk';
import type { ChoiceOption, OutboundMessage } from './contract.js';
import { conversationUriOf } from './hub.js';
import type { MessagingHub } from './hub.js';
import type { MessagingStore } from './store.js';
import type { ConversationRecord } from './types.js';

/** Resolve which messaging conversation a tool call targets. */
const resolveTargetConversation = async (
  input: Record<string, unknown>,
  atSession: string | undefined,
  hub: MessagingHub,
): Promise<ConversationRecord> => {
  const explicit = typeof input['conversation'] === 'string' && input['conversation'].trim() !== ''
    ? input['conversation'].trim()
    : undefined;
  const raw = explicit ?? atSession;
  if (raw === undefined) {
    throw new Error('Which conversation? Provide `conversation` (e.g. `conversation://<id>`).');
  }
  const conv = await hub.findConversation(raw);
  if (conv === undefined) throw new Error(`Conversation ${raw} not found`);
  return conv;
};

export function messagingTools(hub: MessagingHub, store: MessagingStore): HostTool[] {
  const messageReply: HostTool = {
    definition: {
      name: 'message_reply',
      title: 'Message Reply',
      description: 'Send a reply (text, interactive choices/buttons, media, or location) to a bridged messaging conversation. Refuses outside the platform messaging window (use message_template instead).',
      inputSchema: {
        type: 'object',
        properties: {
          conversation: { type: 'string', description: 'Conversation URI (`conversation://<id>`) or conversation id.' },
          sender: { type: 'string', description: 'Optional participant id sending the reply (e.g. flow:<id> or bot:<slug>).' },
          text: { type: 'string', description: 'Message text.' },
          choices: {
            type: 'array',
            description: 'Interactive options (rendered as reply buttons / list on WhatsApp, inline keyboard on Telegram).',
            items: {
              type: 'object',
              properties: {
                key: { type: 'string' },
                label: { type: 'string' },
                description: { type: 'string' },
              },
              required: ['key', 'label'],
            },
          },
          button: { type: 'string', description: 'List button label when choices render as a list.' },
          media: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['image', 'audio', 'video', 'document'] },
              uri: { type: 'string' },
              caption: { type: 'string' },
              filename: { type: 'string' },
            },
            required: ['kind', 'uri'],
          },
          location: {
            type: 'object',
            properties: {
              lat: { type: 'number' },
              lng: { type: 'number' },
              name: { type: 'string' },
              address: { type: 'string' },
            },
            required: ['lat', 'lng'],
          },
          replyTo: { type: 'string', description: 'Optional external message id to reply to.' },
        },
      },
      annotations: { title: 'Message Reply', readOnlyHint: false, destructiveHint: false },
    },
    confirm: false,
    run: async (input, at) => {
      const conv = await resolveTargetConversation(input, at.session, hub);
      const sender = typeof input['sender'] === 'string' && input['sender'].includes(':')
        ? input['sender']
        : 'messaging:responder';

      let outbound: OutboundMessage;
      if (Array.isArray(input['choices']) && input['choices'].length > 0) {
        const options: ChoiceOption[] = input['choices'].map((one: Record<string, unknown>) => ({
          key: String(one['key']),
          label: String(one['label']),
          ...(typeof one['description'] === 'string' ? { description: one['description'] } : {}),
        }));
        outbound = {
          kind: 'choices',
          text: typeof input['text'] === 'string' ? input['text'] : 'Choose an option:',
          options,
          ...(typeof input['button'] === 'string' ? { button: input['button'] } : {}),
          ...(typeof input['replyTo'] === 'string' ? { replyTo: input['replyTo'] } : {}),
        };
      }
      else if (typeof input['media'] === 'object' && input['media'] !== null) {
        const m = input['media'] as Record<string, unknown>;
        outbound = {
          kind: 'media',
          media: String(m['kind']) as 'image' | 'audio' | 'video' | 'document',
          uri: String(m['uri']),
          ...(typeof m['caption'] === 'string' ? { caption: m['caption'] } : {}),
          ...(typeof m['filename'] === 'string' ? { filename: m['filename'] } : {}),
          ...(typeof input['replyTo'] === 'string' ? { replyTo: input['replyTo'] } : {}),
        };
      }
      else if (typeof input['location'] === 'object' && input['location'] !== null) {
        const loc = input['location'] as Record<string, unknown>;
        outbound = {
          kind: 'location',
          lat: Number(loc['lat']),
          lng: Number(loc['lng']),
          ...(typeof loc['name'] === 'string' ? { name: loc['name'] } : {}),
          ...(typeof loc['address'] === 'string' ? { address: loc['address'] } : {}),
        };
      }
      else {
        const text = typeof input['text'] === 'string' ? input['text'].trim() : '';
        if (text === '') throw new Error('message_reply requires text, choices, media, or location.');
        outbound = {
          kind: 'text',
          text,
          ...(typeof input['replyTo'] === 'string' ? { replyTo: input['replyTo'] } : {}),
        };
      }

      const sent = await hub.sendReply(conv.id, sender, outbound);
      return JSON.stringify({ ok: true, id: sent.id, externalId: sent.externalId, conversation: conversationUriOf(conv.id) });
    },
  };

  const messageTemplate: HostTool = {
    definition: {
      name: 'message_template',
      title: 'Send Template Message',
      description: 'Send an approved template message to a conversation or contact. Allowed outside the 24-hour messaging window.',
      inputSchema: {
        type: 'object',
        properties: {
          conversation: { type: 'string', description: 'Conversation URI (`conversation://<id>`) or id.' },
          contact: { type: 'string', description: 'Optional contact id when starting a conversation with a template.' },
          name: { type: 'string', description: 'Approved template name.' },
          language: { type: 'string', description: 'Template language code (e.g. pt_BR, en_US).' },
          values: { description: 'Template body parameter values (array or object).' },
          sender: { type: 'string', description: 'Optional participant id.' },
        },
        required: ['name'],
      },
      annotations: { title: 'Send Template Message', readOnlyHint: false, destructiveHint: false },
    },
    sessionless: true,
    run: async (input, at) => {
      let conv: ConversationRecord;
      if (typeof input['contact'] === 'string' && input['contact'].trim() !== '') {
        const contact = await store.getContact(input['contact'].trim());
        if (contact === undefined) throw new Error(`Contact ${input['contact']} not found`);
        conv = await hub.ensureConversationForContact(contact);
      }
      else {
        conv = await resolveTargetConversation(input, at.session, hub);
      }
      const name = String(input['name'] ?? '').trim();
      if (name === '') throw new Error('message_template requires a template name');
      const language = typeof input['language'] === 'string' && input['language'].trim() !== '' ? input['language'].trim() : 'en_US';
      const sender = typeof input['sender'] === 'string' && input['sender'].includes(':') ? input['sender'] : 'messaging:responder';
      const values = Array.isArray(input['values'])
        ? input['values'].map(String)
        : typeof input['values'] === 'object' && input['values'] !== null
          ? Object.fromEntries(Object.entries(input['values'] as Record<string, unknown>).map(([k, v]) => [k, String(v)]))
          : undefined;

      const sent = await hub.sendTemplateToConversation(conv.id, sender, name, language, values);
      return JSON.stringify({ ok: true, id: sent.id, externalId: sent.externalId, conversation: conversationUriOf(conv.id) });
    },
  };

  const messageReact: HostTool = {
    definition: {
      name: 'message_react',
      title: 'React to Message',
      description: 'Send or clear an emoji reaction on an external message in a bridged conversation.',
      inputSchema: {
        type: 'object',
        properties: {
          conversation: { type: 'string', description: 'Conversation URI (`conversation://<id>`) or id.' },
          messageId: { type: 'string', description: 'External message id (e.g. wamid...).' },
          emoji: { type: 'string', description: 'Emoji to react with, or empty string to remove.' },
        },
        required: ['messageId', 'emoji'],
      },
      annotations: { title: 'React to Message', readOnlyHint: false, destructiveHint: false },
    },
    confirm: false,
    run: async (input, at) => {
      const conv = await resolveTargetConversation(input, at.session, hub);
      await hub.react(conv.id, String(input['messageId']), String(input['emoji'] ?? ''));
      return JSON.stringify({ ok: true });
    },
  };

  const conversationHandoff: HostTool = {
    definition: {
      name: 'conversation_handoff',
      title: 'Handoff Conversation',
      description: 'Hand off a messaging conversation to a human team queue, a specific person, a bot, or a flow.',
      inputSchema: {
        type: 'object',
        properties: {
          conversation: { type: 'string', description: 'Conversation URI (`conversation://<id>`) or id.' },
          team: { type: 'string', description: 'Team queue (e.g. team:support).' },
          person: { type: 'string', description: 'Host person (e.g. user:ana).' },
          bot: { type: 'string', description: 'Bot URI or slug (e.g. bot://support).' },
          flow: { type: 'string', description: 'Flow URI or id (e.g. flow://welcome).' },
          note: { type: 'string', description: 'Optional handoff note.' },
        },
      },
      annotations: { title: 'Handoff Conversation', readOnlyHint: false, destructiveHint: false },
    },
    confirm: false,
    instruction: 'To transfer a bridged messaging conversation (e.g. WhatsApp) to another responder or mode, call `conversation_handoff` with `conversation` set to the conversation URI (such as `conversation://<id>`) and one target: `team` (human waiting queue, e.g. `team:support`), `person` (specific human, e.g. `user:root`), `flow` (deterministic flow, e.g. `flow://welcome`), or `bot` (another bot, e.g. `bot://sales`). Leave all targets empty to return to the general waiting queue.',
    run: async (input, at) => {
      const conv = await resolveTargetConversation(input, at.session, hub);
      const updated = await hub.handoff(conv.id, {
        ...(typeof input['team'] === 'string' ? { team: input['team'] } : {}),
        ...(typeof input['person'] === 'string' ? { person: input['person'] } : {}),
        ...(typeof input['bot'] === 'string' ? { bot: input['bot'] } : {}),
        ...(typeof input['flow'] === 'string' ? { flow: input['flow'] } : {}),
        ...(typeof input['note'] === 'string' ? { note: input['note'] } : {}),
      });
      return JSON.stringify({ ok: true, mode: updated.mode, assignee: updated.assignee, waitingTeam: updated.waitingTeam, responder: updated.responder });
    },
  };

  const conversationMessages: HostTool = {
    definition: {
      name: 'conversation_messages',
      title: 'Conversation Messages',
      description: 'Read recent messages and status of a messaging conversation (`conversation://<id>`).',
      inputSchema: {
        type: 'object',
        properties: {
          conversation: { type: 'string', description: 'Conversation URI (`conversation://<id>`) or id.' },
          limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Maximum number of recent messages to return (default 30).' },
        },
        required: ['conversation'],
      },
      annotations: { title: 'Conversation Messages', readOnlyHint: true, destructiveHint: false },
    },
    confirm: false,
    run: async (input, at) => {
      const conv = await resolveTargetConversation(input, at.session, hub);
      const rawLimit = typeof input['limit'] === 'number' && Number.isFinite(input['limit']) ? Math.floor(input['limit']) : 30;
      const limit = Math.max(1, Math.min(200, rawLimit));
      const messages = await store.listMessages(conv.id, limit);
      return JSON.stringify({
        conversation: conversationUriOf(conv.id),
        title: conv.title,
        platform: conv.platform,
        mode: conv.mode,
        ...(conv.responder === undefined ? {} : { responder: conv.responder }),
        ...(conv.contactId === undefined ? {} : { contactId: conv.contactId }),
        messages: messages.map((one) => ({
          id: one.id,
          direction: one.direction,
          sender: one.sender,
          ...(one.senderName === undefined ? {} : { senderName: one.senderName }),
          text: one.text,
          messageType: one.messageType,
          ...(one.media === undefined ? {} : {
            media: {
              id: one.media.id,
              type: one.media.type,
              mime: one.media.mime,
              ...(one.media.uri === undefined ? {} : { uri: one.media.uri }),
              ...(one.media.filename === undefined ? {} : { filename: one.media.filename }),
            },
          }),
          status: one.status,
          timestamp: one.timestamp,
        })),
      });
    },
  };

  const contactSet: HostTool = {
    definition: {
      name: 'contact_set',
      title: 'Update Contact',
      description: 'Set persistent vars, tags, verified flag, or CRM client link on a contact.',
      inputSchema: {
        type: 'object',
        properties: {
          conversation: { type: 'string', description: 'Optional conversation URI (`conversation://<id>`) or id (resolves its contact).' },
          contactId: { type: 'string', description: 'Optional explicit contact id.' },
          vars: { type: 'object', description: 'Persistent key/value vars merged onto the contact.' },
          tags: { type: 'array', items: { type: 'string' }, description: 'Tags added to the contact.' },
          verified: { type: 'boolean' },
          optedOut: { type: 'boolean' },
          client: { type: 'string' },
        },
      },
      annotations: { title: 'Update Contact', readOnlyHint: false, destructiveHint: false },
    },
    confirm: false,
    run: async (input, at) => {
      let contactId = typeof input['contactId'] === 'string' && input['contactId'].trim() !== '' ? input['contactId'].trim() : undefined;
      if (contactId === undefined) {
        const conv = await resolveTargetConversation(input, at.session, hub);
        contactId = conv.contactId;
      }
      if (contactId === undefined) throw new Error('No contact associated with this conversation.');
      const updated = await hub.updateContact(contactId, {
        ...(typeof input['vars'] === 'object' && input['vars'] !== null ? { vars: input['vars'] as Record<string, unknown> } : {}),
        ...(Array.isArray(input['tags']) ? { tags: input['tags'].map(String) } : {}),
        ...(typeof input['verified'] === 'boolean' ? { verified: input['verified'] } : {}),
        ...(typeof input['optedOut'] === 'boolean' ? { optedOut: input['optedOut'] } : {}),
        ...(typeof input['client'] === 'string' ? { client: input['client'] } : {}),
      });
      return JSON.stringify({ ok: true, contactId: updated.id, vars: updated.vars, tags: updated.tags, verified: updated.verified });
    },
  };

  return [messageReply, messageTemplate, messageReact, conversationHandoff, conversationMessages, contactSet];
}
