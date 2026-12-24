import { join } from 'node:path';
import { reason } from '@ahpd/sdk';
import type { ChannelHandle, PluginHost } from '@ahpd/sdk';
import {
  MESSAGES_CHANNEL, messagesChannel, messagingMethods,
  publishThreadConversationUpdate, publishThreadMessageUpdate,
} from './channel.js';
import { contactKind, contactListDeclaration } from './contacts.js';
import { bridgedConversationKind, conversationListDeclaration } from './conversations-list.js';
import { BOT_POST_TARGET_SLOT } from './contract.js';
import type { BotPostTarget } from './contract.js';
import { createMessagingHub } from './hub.js';
import { createMediaStore, MEDIA_SCHEME, mediaResourceProvider } from './media.js';
import { createMessagingStore } from './store.js';
import { messagingTools } from './tools.js';
import type { MessagingOptions } from './types.js';

export const name = 'messaging';
export const title = 'Messaging';
export const defaults: MessagingOptions = {
  linkCodeTtlSeconds: 600,
};

export function apply(host: PluginHost, rawOptions: Record<string, unknown> = {}): void {
  const options: MessagingOptions = {
    ...defaults,
    ...(typeof rawOptions['linkCodeTtlSeconds'] === 'number' ? { linkCodeTtlSeconds: rawOptions['linkCodeTtlSeconds'] } : {}),
    ...(typeof rawOptions['defaultResponder'] === 'string' ? { defaultResponder: rawOptions['defaultResponder'] } : {}),
  };

  // Claim `contact:<id>` as a participant kind this plugin answers for.
  host.registerParticipantKind('contact');
  host.registerGrants('messaging', {
    title: 'Messaging',
    description: 'View and manage bridged messaging conversations and linked accounts.',
    operations: ['view', 'manage'],
  });

  const store = createMessagingStore({
    contacts: host.records('messaging-contacts'),
    conversations: host.records('messaging-conversations'),
    messages: host.records('messaging-messages'),
    dedupe: host.records('messaging-dedupe'),
    links: host.records('messaging-links'),
  });

  const mediaStore = createMediaStore(join(host.configDir, 'messaging-media'));
  host.registerResourceProvider(MEDIA_SCHEME, mediaResourceProvider(mediaStore));

  let threadChannelHandle: ChannelHandle | undefined;
  let contactHandle: ReturnType<PluginHost['registerKind']> | undefined;
  let conversationHandle: ReturnType<PluginHost['registerKind']> | undefined;

  const hub = createMessagingHub(host, store, options, {
    onConversationChanged: (conversation) => {
      conversationHandle?.changed(undefined, conversation.id);
      publishThreadConversationUpdate(threadChannelHandle, conversation, hub);
    },
    onConversationRemoved: (conversation) => {
      conversationHandle?.changed(undefined, conversation.id);
      threadChannelHandle?.publish(`${MESSAGES_CHANNEL}://${conversation.id}`, {
        type: `${MESSAGES_CHANNEL}/conversationRemoved`,
        conversationId: conversation.id,
      });
    },
    onMessageChanged: (message) => {
      store.getConversation(message.conversationId).then((conv) => {
        publishThreadMessageUpdate(threadChannelHandle, conv, message, hub);
      }).catch(() => {});
    },
    onContactChanged: (contactId) => {
      contactHandle?.changed(undefined, contactId);
    },
  }, mediaStore);

  // Contacts list + kind (`x-ahpd-contacts://`)
  host.registerList(contactListDeclaration());
  contactHandle = host.registerKind(contactKind(store, {
    onChanged: (id) => { contactHandle?.changed(undefined, id); },
    onStartConversation: async (contact) => {
      const conv = await hub.ensureConversationForContact(contact);
      return conv.id;
    },
  }));

  // Conversations list + kind (`x-ahpd-conversations://`)
  host.registerList(conversationListDeclaration());
  conversationHandle = host.registerKind(bridgedConversationKind(store, hub));

  // Live flat thread messages & actions channel (`x-ahpd-messages://<convId>`)
  threadChannelHandle = host.registerChannel(MESSAGES_CHANNEL, messagesChannel(store, hub));

  // Let `@ahpd/bot`'s `post_message({ chat: 'conversation://<id>', text })` post straight to messaging conversations.
  host.contribute<BotPostTarget>(BOT_POST_TARGET_SLOT, {
    prefix: 'conversation://',
    post: (target, botSlug, text) => hub.postFromBot(target, botSlug, text),
  });

  // Responder tools (`message_reply`, `message_template`, `message_react`, `conversation_handoff`, `conversation_messages`, `contact_set`)
  for (const tool of messagingTools(hub, store)) {
    host.registerTool(tool);
  }

  // Control methods (`x-ahpd/messaging/*`)
  for (const [methodName, handler] of Object.entries(messagingMethods(hub, store))) {
    host.registerMethod(methodName, handler);
  }

  // Automation trigger type (`messaging`)
  host.registerTriggerType({
    type: 'messaging',
    title: 'Messaging',
    description: 'Fires when a message arrives or a conversation enters a waiting queue on any messaging platform.',
    events: [
      { id: 'message', title: 'Message arrived', description: 'An external contact sent a message on a bridged conversation.' },
      { id: 'waiting', title: 'Conversation waiting', description: 'A conversation was handed off to a team waiting queue.' },
    ],
  });

  // Deliver tool-approval prompts to linked host persons on WhatsApp/Telegram/etc.
  host.on('input_needed_set', (event) => {
    host.sessionOwner(event.session).then(async (owner) => {
      if (owner === undefined || !owner.startsWith('user:')) return;
      await hub.notifyApprovalNeeded({
        id: event.id,
        session: event.session,
        chat: event.chat,
        person: owner,
        title: event.kind,
      });
    }).catch((error: unknown) => {
      host.log.warn(`messaging: approval prompt failed: ${reason(error)}`);
    });
  });

  // Start all contributed platform drivers (`@ahpd/whatsapp`, etc.) once the host is folded and listening.
  // `hub.startPlatforms()` is idempotent per platform, so calling it both after the current tick
  // (for embedded hosts without a listener) and on `listening` guarantees discovery regardless of load order.
  const boot = (): void => {
    hub.startPlatforms().catch((error: unknown) => {
      host.problem(`messaging: failed to start platforms: ${reason(error)}`);
    });
  };
  host.on('listening', boot);
  const bootTimer = setTimeout(boot, 0);

  host.registerClose(async () => {
    clearTimeout(bootTimer);
    await hub.close();
  });
}
