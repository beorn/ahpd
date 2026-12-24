import { createHash, randomInt, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import { reason } from '@ahpd/sdk';
import type { ConnectorOwner, PluginHost } from '@ahpd/sdk';
import { MESSAGING_PLATFORM_SLOT, MESSAGING_RESPONDER_SLOT } from './contract.js';
import type { InboundEvent, MessagingPlatform, MessagingResponder, OutboundMessage, PlatformAddress, ResponderMediaInfo } from './contract.js';
import { createMediaStore, mediaUriOf } from './media.js';
import type { MediaStore, StoredMediaMeta } from './media.js';
import type { MessagingStore } from './store.js';
import type { ContactRecord, ConversationMode, ConversationRecord, MessageMedia, MessageRecord, MessagingOptions, PendingLinkCode, PersonLink } from './types.js';

export const MESSAGING_META_KEY = 'ahpd.messaging';

/** Canonical URI for a messaging conversation (`conversation://<id>`). */
export const conversationUriOf = (id: string): string =>
  id.startsWith('conversation://') ? id : `conversation://${id}`;

/** Strip `conversation://` prefix if present. */
export const conversationIdOf = (raw: string): string =>
  raw.startsWith('conversation://') ? raw.slice('conversation://'.length).trim() : raw.trim();

/** Apply tag edits to a contact's tags: `label` adds it, `-label` removes it. */
export const mergeTags = (existing: readonly string[], edits: readonly string[]): string[] => {
  const out = new Set(existing);
  for (const raw of edits) {
    const tag = raw.trim();
    if (tag.startsWith('-')) out.delete(tag.slice(1).trim());
    else if (tag !== '') out.add(tag);
  }
  return [...out];
};

/** Parse a responder URI (`flow://id`, `flow:id`, `bot://slug`, `bot:slug`) into its participant id, bare id, and mode. */
export const responderParticipantOf = (responder: string | undefined): { participantId: string; id: string; mode: 'flow' | 'bot' } | undefined => {
  if (responder === undefined || responder.trim() === '') return undefined;
  const trimmed = responder.trim();
  if (trimmed.startsWith('flow://')) {
    const id = trimmed.slice('flow://'.length).trim();
    return id === '' ? undefined : { participantId: `flow:${id}`, id, mode: 'flow' };
  }
  if (trimmed.startsWith('flow:')) {
    const id = trimmed.slice('flow:'.length).trim();
    return id === '' ? undefined : { participantId: `flow:${id}`, id, mode: 'flow' };
  }
  if (trimmed.startsWith('bot://')) {
    const id = trimmed.slice('bot://'.length).trim();
    return id === '' ? undefined : { participantId: `bot:${id}`, id, mode: 'bot' };
  }
  if (trimmed.startsWith('bot:')) {
    const id = trimmed.slice('bot:'.length).trim();
    return id === '' ? undefined : { participantId: `bot:${id}`, id, mode: 'bot' };
  }
  return undefined;
};

const mediaPreviewLabel = (kind: MessageMedia['type']): string =>
  kind === 'image' ? '📷 Image'
    : kind === 'audio' ? '🎵 Audio'
      : kind === 'video' ? '🎬 Video'
        : kind === 'sticker' ? '🏷️ Sticker'
          : '📄 Document';

const isPlaceholderText = (text: string): boolean => {
  const trimmed = text.trim();
  return trimmed === '' || /^\[(image|audio|video|document|sticker|media)\b.*\]$/i.test(trimmed);
};

export interface ApprovalRequest {
  id: string;
  session: string;
  chat: string;
  person: string;
  title: string;
  description?: string;
}

export interface MessagingHubEvents {
  onConversationChanged(conversation: ConversationRecord): void;
  onConversationRemoved?(conversation: ConversationRecord): void;
  onMessageChanged(message: MessageRecord): void;
  onContactChanged(contactId: string): void;
}

export interface SendReplyOptions {
  replyTo?: string;
  takeover?: boolean;
  senderName?: string;
}

export interface MessagingHub {
  /** Discover and start all platforms contributed via `MESSAGING_PLATFORM_SLOT`, then wake each flow or bot conversation once. */
  startPlatforms(): Promise<void>;
  /** Stop all started platforms and internal connections. */
  close(): Promise<void>;
  /** Platform map by slug. */
  platform(name: string): MessagingPlatform | undefined;
  /** Ingest one normalized inbound event from any platform driver. */
  ingest(event: InboundEvent): Promise<void>;
  /** Open or find a conversation for a contact (used by contact `open` operation). */
  ensureConversationForContact(contact: ContactRecord): Promise<ConversationRecord>;
  /** Resolve a conversation by id, `conversation://<id>`, or legacy `sessionUri`. */
  findConversation(idOrUri: string): Promise<ConversationRecord | undefined>;

  // Outbound & conversation controls
  sendReply(conversationIdOrUri: string, senderParticipant: string, message: OutboundMessage, opts?: SendReplyOptions): Promise<MessageRecord>;
  sendTemplateToConversation(conversationIdOrUri: string, senderParticipant: string, name: string, language: string, values?: Record<string, string> | string[]): Promise<MessageRecord>;
  /** Post a reply from a bot via `post_message({ chat: 'conversation://<id>', text })`. */
  postFromBot(targetUri: string, botSlug: string, text: string): Promise<string | undefined>;
  react(conversationIdOrUri: string, targetExternalId: string, emoji: string): Promise<void>;
  markRead(conversationIdOrUri: string): Promise<ConversationRecord>;
  performMessageAction(params: {
    conversation: string;
    messageId: string;
    action: string;
    actor: string;
    input?: Record<string, unknown>;
  }): Promise<MessageRecord>;
  sendMediaToConversation(params: {
    conversation: string;
    sender: string;
    senderName?: string;
    type: 'image' | 'audio' | 'video' | 'document';
    mime: string;
    filename?: string;
    caption?: string;
    bytes: Uint8Array;
    replyTo?: string;
  }): Promise<MessageRecord>;
  readMedia(id: string): Promise<{ meta: StoredMediaMeta; bytes: Uint8Array } | undefined>;
  take(conversationIdOrUri: string, assignee: string): Promise<ConversationRecord>;
  release(conversationIdOrUri: string, target: 'waiting' | 'flow' | 'bot', responder?: string, team?: string): Promise<ConversationRecord>;
  assign(conversationIdOrUri: string, assignee: string): Promise<ConversationRecord>;
  closeConversation(conversationIdOrUri: string): Promise<ConversationRecord>;
  removeConversation(conversationIdOrUri: string): Promise<void>;
  updateConversation(id: string, patch: { title?: string; mode?: ConversationMode; responder?: string; assignee?: string; waitingTeam?: string }): Promise<ConversationRecord>;
  handoff(conversationIdOrUri: string, target: { team?: string; person?: string; bot?: string; flow?: string; note?: string }): Promise<ConversationRecord>;
  updateContact(contactId: string, patch: { vars?: Record<string, unknown>; tags?: string[]; verified?: boolean; optedOut?: boolean; client?: string }): Promise<ContactRecord>;

  // Linked persons & approvals
  issueLinkCode(person: string, connectorId?: string): PendingLinkCode;
  notifyApprovalNeeded(approval: ApprovalRequest): Promise<void>;
}

export function createMessagingHub(
  host: PluginHost,
  store: MessagingStore,
  options: MessagingOptions,
  events: MessagingHubEvents,
  mediaStore: MediaStore = createMediaStore(join(host.configDir, 'messaging-media')),
): MessagingHub {
  const platforms = new Map<string, MessagingPlatform>();
  const startedPlatforms = new Set<string>();
  const pendingCodes = new Map<string, PendingLinkCode>();
  const pendingApprovals = new Map<string, ApprovalRequest>();
  const inboundQueues = new Map<string, Promise<void>>();
  const outboundQueues = new Map<string, Promise<void>>();

  /** Serialize async work per key (conversation/chat) so inbound media downloads and outbound sends preserve order. */
  const enqueue = async <T>(queues: Map<string, Promise<void>>, key: string, fn: () => Promise<T>): Promise<T> => {
    const prev = queues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => { release = resolve; });
    const tail = prev.then(() => next);
    queues.set(key, tail);
    await prev;
    try {
      return await fn();
    }
    finally {
      release();
      if (queues.get(key) === tail) queues.delete(key);
    }
  };

  let pluginConn: Awaited<ReturnType<PluginHost['connect']>> | undefined;
  let pluginConnReady: Promise<ReturnType<PluginHost['connect']>> | undefined;
  const conn = async (): Promise<ReturnType<PluginHost['connect']>> => {
    if (pluginConnReady !== undefined) return await pluginConnReady;
    pluginConnReady = (async () => {
      const peer = host.connect();
      await peer.request('initialize', {
        clientId: 'messaging',
        protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
      });
      pluginConn = peer;
      return peer;
    })();
    return await pluginConnReady;
  };

  const resolveConv = async (idOrUri: string): Promise<ConversationRecord | undefined> => {
    const id = conversationIdOf(idOrUri);
    if (id === '') return undefined;
    return await store.getConversation(id) ?? await store.findConversationBySession(idOrUri);
  };

  const respondersFor = (mode: 'flow' | 'bot'): MessagingResponder[] =>
    host.contributions<MessagingResponder>(MESSAGING_RESPONDER_SLOT)
      .filter((one) => one !== undefined && one.mode === mode && typeof one.onMessage === 'function');

  const notifyResponderLeave = async (prev: ConversationRecord): Promise<void> => {
    if (prev.mode !== 'flow' && prev.mode !== 'bot') return;
    const parsed = responderParticipantOf(prev.responder);
    if (parsed === undefined || parsed.mode !== prev.mode) return;
    for (const responder of respondersFor(prev.mode)) {
      try {
        await responder.onLeave?.(prev.id, parsed.id);
      }
      catch (error) {
        host.log.warn(`messaging: responder ${prev.mode}:${parsed.id} onLeave failed: ${reason(error)}`);
      }
    }
  };

  const windowError = (conv: ConversationRecord, platform: MessagingPlatform): string | undefined => {
    if (platform.capabilities.window === undefined) return undefined;
    if (conv.windowUntil === undefined) {
      return `Messaging window is not open for ${conv.title}. Send an approved template with message_template instead.`;
    }
    if (Date.now() > Date.parse(conv.windowUntil)) {
      return `The ${platform.capabilities.window.hours}-hour messaging window for ${conv.title} has closed. Send an approved template with message_template instead.`;
    }
    return undefined;
  };

  const addressOf = (conv: ConversationRecord): PlatformAddress => ({
    chatId: conv.externalChatId,
    ...(conv.contactPhone === undefined ? {} : { phone: conv.contactPhone }),
    isGroup: conv.isGroup,
  });

  const claimConversation = async (conv: ConversationRecord, assignee: string): Promise<ConversationRecord> => {
    const now = new Date().toISOString();
    const { waitingTeam: _drop, ...rest } = conv;
    const updated: ConversationRecord = {
      ...rest,
      mode: 'person',
      assignee,
      unreadCount: 0,
      responderChangedAt: now,
      updatedAt: now,
    };
    await store.saveConversation(updated);
    events.onConversationChanged(updated);
    await notifyResponderLeave(conv);
    return updated;
  };

  const resolveContact = async (event: Extract<InboundEvent, { kind: 'message' }>): Promise<ContactRecord> => {
    const now = event.timestamp;
    const existing = await store.findContact(event.connectorId, event.senderId);
    if (existing !== undefined) {
      const updated: ContactRecord = {
        ...existing,
        ...(event.senderName ? { name: event.senderName } : {}),
        ...(event.senderPhone ? { phone: event.senderPhone } : {}),
        ...(event.senderUsername ? { username: event.senderUsername } : {}),
        lastSpoke: now,
        updatedAt: now,
      };
      await store.saveContact(updated);
      events.onContactChanged(updated.id);
      return updated;
    }
    const id = `c-${event.platform}-${createHash('sha256').update(`${event.connectorId}\u0000${event.senderId}`).digest('hex').slice(0, 10)}`;
    const created: ContactRecord = {
      id,
      platform: event.platform,
      connectorId: event.connectorId,
      externalUserId: event.senderId,
      ...(event.senderPhone ? { phone: event.senderPhone } : {}),
      name: event.senderName ?? event.senderPhone ?? event.senderId,
      ...(event.senderUsername ? { username: event.senderUsername } : {}),
      ...(event.owner === undefined ? {} : { owner: event.owner }),
      tags: [],
      vars: {},
      verified: false,
      optedOut: false,
      lastSpoke: now,
      createdAt: now,
      updatedAt: now,
    };
    await store.saveContact(created);
    events.onContactChanged(created.id);
    return created;
  };

  const createConversationRecord = async (params: {
    platform: string;
    connectorId: string;
    externalChatId: string;
    isGroup: boolean;
    title: string;
    owner?: ConnectorOwner;
    contact?: ContactRecord;
    responder?: string;
    windowUntil?: string;
  }): Promise<ConversationRecord> => {
    const responderUri = params.responder ?? options.defaultResponder;
    const responder = responderParticipantOf(responderUri);
    const now = new Date().toISOString();
    const record: ConversationRecord = {
      id: `conv-${randomUUID().slice(0, 12)}`,
      platform: params.platform,
      connectorId: params.connectorId,
      externalChatId: params.externalChatId,
      isGroup: params.isGroup,
      title: params.title,
      ...(params.owner === undefined ? {} : { owner: params.owner }),
      ...(params.contact === undefined ? {} : { contactId: params.contact.id }),
      ...(params.contact?.phone === undefined ? {} : { contactPhone: params.contact.phone }),
      mode: responder?.mode ?? 'waiting',
      ...(responderUri === undefined ? {} : { responder: responderUri }),
      ...(responder === undefined && params.owner?.startsWith('team:') === true ? { waitingTeam: params.owner } : {}),
      ...(params.windowUntil === undefined ? {} : { windowUntil: params.windowUntil }),
      unreadCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await store.saveConversation(record);
    events.onConversationChanged(record);
    return record;
  };

  /** Send a structured outbound message directly via platform driver and persist ONE `MessageRecord`. */
  const sendStructured = async (
    conversationIdOrUri: string,
    senderParticipant: string,
    message: OutboundMessage,
    opts: SendReplyOptions = {},
  ): Promise<MessageRecord> => {
    const initial = await resolveConv(conversationIdOrUri);
    if (initial === undefined) throw new Error(`Conversation ${conversationIdOrUri} not found`);
    return await enqueue(outboundQueues, initial.id, async () => {
      let conv = await store.getConversation(initial.id) ?? initial;
      const driver = platforms.get(conv.platform);
      if (driver === undefined) throw new Error(`Messaging platform ${conv.platform} is not loaded`);

      if (message.kind !== 'template') {
        const blocked = windowError(conv, driver);
        if (blocked !== undefined) throw new Error(blocked);
      }

      if (opts.takeover === true && (conv.mode !== 'person' || conv.assignee !== senderParticipant)) {
        conv = await claimConversation(conv, senderParticipant);
      }

      let outbound = message;
      let replyToExternal: string | undefined;
      if (opts.replyTo !== undefined) {
        const msgs = await store.listMessages(conv.id, 200);
        replyToExternal = msgs.find((one) => one.id === opts.replyTo || one.externalId === opts.replyTo || one.turnId === opts.replyTo)?.externalId;
        if (replyToExternal !== undefined && (message.kind === 'text' || message.kind === 'choices' || message.kind === 'media')) {
          outbound = { ...message, replyTo: replyToExternal };
        }
      }

      const sent = await driver.send(conv.connectorId, addressOf(conv), outbound);
      const renderedText = message.kind === 'text'
        ? message.text
        : message.kind === 'choices'
          ? `${message.text}\n${message.options.map((o, i) => `${i + 1}. ${o.label}`).join('\n')}`
          : message.kind === 'template'
            ? `[template: ${message.name}]`
            : message.kind === 'media'
              ? (message.caption ?? `[${message.media}: ${message.uri}]`)
              : message.kind === 'location'
                ? `[location: ${message.name ?? `${message.lat},${message.lng}`}]`
                : `[contact: ${message.name}]`;

      const now = new Date().toISOString();
      const record: MessageRecord = {
        id: `m-${randomUUID().slice(0, 12)}`,
        conversationId: conv.id,
        connectorId: conv.connectorId,
        platform: conv.platform,
        externalId: sent.externalId,
        direction: 'outbound',
        sender: senderParticipant,
        senderName: opts.senderName ?? senderParticipant.replace(/^(user:|root:|flow:|bot:)/, ''),
        ...(opts.replyTo === undefined ? {} : { replyTo: opts.replyTo }),
        text: renderedText,
        messageType: message.kind,
        status: 'sent',
        reactions: {},
        timestamp: now,
      };
      await store.saveMessage(record);
      events.onMessageChanged(record);

      const updated: ConversationRecord = {
        ...conv,
        lastMessageText: renderedText.slice(0, 200),
        lastMessageAt: now,
        updatedAt: now,
      };
      await store.saveConversation(updated);
      events.onConversationChanged(updated);
      return record;
    });
  };

  /** Apply a handoff transition to a conversation (team queue, person, bot, or flow). */
  const applyHandoff = async (
    conversationIdOrUri: string,
    target: { team?: string; person?: string; bot?: string; flow?: string; note?: string },
  ): Promise<ConversationRecord> => {
    const conv = await resolveConv(conversationIdOrUri);
    if (conv === undefined) throw new Error(`Conversation ${conversationIdOrUri} not found`);
    const now = new Date().toISOString();

    if (target.person !== undefined && target.person.trim() !== '') {
      const raw = target.person.trim();
      const assignee = raw.includes(':') ? raw : `user:${raw}`;
      return await claimConversation(conv, assignee);
    }

    if (target.bot !== undefined && target.bot.trim() !== '') {
      const slug = target.bot.trim().replace(/^bot:\/\/|^bot:/, '');
      const uri = `bot://${slug}`;
      const { assignee: _a, waitingTeam: _w, ...rest } = conv;
      const updated: ConversationRecord = { ...rest, mode: 'bot', responder: uri, responderChangedAt: now, updatedAt: now };
      await store.saveConversation(updated);
      events.onConversationChanged(updated);
      await notifyResponderLeave(conv);
      return updated;
    }

    if (target.flow !== undefined && target.flow.trim() !== '') {
      const id = target.flow.trim().replace(/^flow:\/\/|^flow:/, '');
      const uri = `flow://${id}`;
      const { assignee: _a, waitingTeam: _w, ...rest } = conv;
      const updated: ConversationRecord = { ...rest, mode: 'flow', responder: uri, responderChangedAt: now, updatedAt: now };
      await store.saveConversation(updated);
      events.onConversationChanged(updated);
      await notifyResponderLeave(conv);
      return updated;
    }

    // Team / general waiting queue
    const { assignee: _a, waitingTeam: _w, ...rest } = conv;
    const rawTeam = target.team?.trim();
    const waitingTeam = rawTeam !== undefined && rawTeam !== ''
      ? (rawTeam.includes(':') ? rawTeam : `team:${rawTeam}`)
      : (conv.owner?.startsWith('team:') ? conv.owner : undefined);
    const updated: ConversationRecord = {
      ...rest,
      mode: 'waiting',
      ...(waitingTeam === undefined ? {} : { waitingTeam }),
      responderChangedAt: now,
      updatedAt: now,
    };
    await store.saveConversation(updated);
    events.onConversationChanged(updated);
    await notifyResponderLeave(conv);
    host.fireTrigger('messaging', 'waiting', {
      conversationId: updated.id,
      conversationUri: conversationUriOf(updated.id),
      team: waitingTeam,
      ...(target.note === undefined ? {} : { note: target.note }),
    }, updated.owner);
    return updated;
  };

  /** Update persistent contact fields/vars. */
  const applyUpdateContact = async (
    contactId: string,
    patch: { vars?: Record<string, unknown>; tags?: string[]; verified?: boolean; optedOut?: boolean; client?: string },
  ): Promise<ContactRecord> => {
    const existing = await store.getContact(contactId);
    if (existing === undefined) throw new Error(`Contact ${contactId} not found`);
    const updated: ContactRecord = {
      ...existing,
      ...(patch.vars === undefined ? {} : { vars: { ...existing.vars, ...patch.vars } }),
      ...(patch.tags === undefined ? {} : { tags: mergeTags(existing.tags, patch.tags) }),
      ...(patch.verified === undefined ? {} : { verified: patch.verified }),
      ...(patch.optedOut === undefined ? {} : { optedOut: patch.optedOut }),
      ...(patch.client === undefined ? {} : { client: patch.client }),
      updatedAt: new Date().toISOString(),
    };
    await store.saveContact(updated);
    events.onContactChanged(updated.id);
    return updated;
  };

  /** Close a conversation: nobody answers it until the contact writes again. */
  const applyClose = async (conversationIdOrUri: string): Promise<ConversationRecord> => {
    const conv = await resolveConv(conversationIdOrUri);
    if (conv === undefined) throw new Error(`Conversation ${conversationIdOrUri} not found`);
    const { assignee: _a, waitingTeam: _w, ...rest } = conv;
    const now = new Date().toISOString();
    const updated: ConversationRecord = {
      ...rest,
      mode: 'closed',
      unreadCount: 0,
      responderChangedAt: now,
      updatedAt: now,
    };
    await store.saveConversation(updated);
    events.onConversationChanged(updated);
    await notifyResponderLeave(conv);
    return updated;
  };

  /**
   * Deliver an inbound message to the active contributed responder (`@ahpd/flow` or `@ahpd/bot`).
   * With no inbound message, wake the responder after a restart (`onWake`).
   */
  const dispatchToResponder = async (
    conv: ConversationRecord,
    contact: ContactRecord,
    inbound?: { msgRecord: MessageRecord; event: Extract<InboundEvent, { kind: 'message' }> },
  ): Promise<void> => {
    if (conv.mode !== 'flow' && conv.mode !== 'bot') return;
    const parsed = responderParticipantOf(conv.responder);
    if (parsed === undefined || parsed.mode !== conv.mode) return;
    const handlers = respondersFor(conv.mode).filter((one) => inbound !== undefined || typeof one.onWake === 'function');
    if (handlers.length === 0) return;

    const resolveMediaInfo = async (m: MessageMedia | undefined): Promise<ResponderMediaInfo | undefined> => {
      if (m === undefined) return undefined;
      const filePath = await mediaStore.pathOf(m.id);
      return {
        id: m.id,
        type: m.type,
        mime: m.mime,
        ...(m.filename === undefined ? {} : { filename: m.filename }),
        ...(m.caption === undefined ? {} : { caption: m.caption }),
        ...(m.uri === undefined ? {} : { uri: m.uri }),
        ...(filePath === undefined ? {} : { filePath }),
        ...(m.size === undefined ? {} : { size: m.size }),
      };
    };

    const rawRecent = inbound === undefined ? [] : await store.listMessages(conv.id, 30);
    const recent = await Promise.all(rawRecent.map(async (one) => {
      const media = await resolveMediaInfo(one.media);
      const mediaTag = media === undefined
        ? ''
        : `${mediaPreviewLabel(media.type)}${media.filename ? ` (${media.filename})` : ''}`;
      const text = one.text !== ''
        ? (mediaTag !== '' ? `${one.text} [${mediaTag}]` : one.text)
        : mediaTag;
      return {
        id: one.id,
        sender: one.sender,
        ...(one.senderName === undefined ? {} : { senderName: one.senderName }),
        direction: one.direction,
        text,
        messageType: one.messageType,
        ...(media === undefined ? {} : { media }),
        timestamp: one.timestamp,
      };
    }));

    const currentMedia = await resolveMediaInfo(inbound?.msgRecord.media);

    const responderEvent = {
      conversationId: conv.id,
      conversationUri: conversationUriOf(conv.id),
      platform: conv.platform,
      connectorId: conv.connectorId,
      responder: conv.responder!,
      responderId: parsed.id,
      ...(conv.owner === undefined ? {} : { owner: conv.owner }),
      isGroup: conv.isGroup,
      ...(conv.responderChangedAt === undefined ? {} : { responderChangedAt: conv.responderChangedAt }),
      contact: {
        id: contact.id,
        name: contact.name,
        ...(contact.phone === undefined ? {} : { phone: contact.phone }),
        vars: { ...contact.vars },
        tags: [...contact.tags],
      },
      message: inbound === undefined
        ? { id: '', externalId: '', text: '', messageType: 'text', timestamp: new Date().toISOString() }
        : {
            id: inbound.msgRecord.id,
            externalId: inbound.msgRecord.externalId,
            text: inbound.event.text,
            messageType: inbound.event.messageType,
            ...(inbound.event.choiceKey === undefined ? {} : { choiceKey: inbound.event.choiceKey }),
            ...(inbound.event.choiceLabel === undefined ? {} : { choiceLabel: inbound.event.choiceLabel }),
            ...(inbound.msgRecord.replyTo === undefined ? {} : { replyTo: inbound.msgRecord.replyTo }),
            ...(currentMedia === undefined ? {} : { media: currentMedia }),
            timestamp: inbound.msgRecord.timestamp,
          },
      recentMessages: recent,
      say: async (outbound: OutboundMessage): Promise<void> => {
        await sendStructured(conv.id, parsed.participantId, outbound, { senderName: parsed.id });
      },
      handoff: async (target: { team?: string; person?: string; bot?: string; flow?: string; note?: string }): Promise<void> => {
        await applyHandoff(conv.id, target);
      },
      setContactVars: async (vars: Record<string, unknown>): Promise<void> => {
        await applyUpdateContact(contact.id, { vars });
      },
      setContactTags: async (tags: string[]): Promise<void> => {
        await applyUpdateContact(contact.id, { tags });
      },
      close: async (): Promise<void> => {
        await applyClose(conv.id);
      },
      isActive: async (): Promise<boolean> => {
        const latest = await store.getConversation(conv.id);
        return latest !== undefined && latest.mode === conv.mode && latest.responder === conv.responder;
      },
    };

    for (const handler of handlers) {
      try {
        if (inbound === undefined) await handler.onWake?.(responderEvent);
        else await handler.onMessage(responderEvent);
      }
      catch (error) {
        host.problem(`messaging: responder ${parsed.participantId} failed on ${conv.id}: ${reason(error)}`);
      }
    }
  };

  /** Wake each flow or bot conversation once after the platforms start, so a responder can pick up dropped timers. */
  let woken = false;
  const wakeResponders = async (): Promise<void> => {
    if (woken) return;
    woken = true;
    for (const conv of await store.listConversations()) {
      if ((conv.mode !== 'flow' && conv.mode !== 'bot') || conv.contactId === undefined) continue;
      const contact = await store.getContact(conv.contactId);
      if (contact === undefined) continue;
      await dispatchToResponder(conv, contact);
    }
  };

  /** Handle an inbound message from a linked host person (`user:<id>`): approval replies or personal conversation. */
  const handleLinkedPersonMessage = async (
    link: PersonLink,
    event: Extract<InboundEvent, { kind: 'message' }>,
  ): Promise<void> => {
    const driver = platforms.get(event.platform);
    const addr: PlatformAddress = { chatId: event.chatId, ...(event.senderPhone ? { phone: event.senderPhone } : {}) };

    // Handle interactive approval replies (`approve:<id>` / `deny:<id>`).
    if (event.choiceKey !== undefined && (event.choiceKey.startsWith('approve:') || event.choiceKey.startsWith('deny:'))) {
      const approved = event.choiceKey.startsWith('approve:');
      const reqId = event.choiceKey.slice(event.choiceKey.indexOf(':') + 1);
      const pending = pendingApprovals.get(reqId);
      if (pending === undefined || pending.person !== link.person) {
        if (driver !== undefined) {
          await driver.send(event.connectorId, addr, { kind: 'text', text: 'That approval request is no longer pending.' });
        }
        return;
      }
      pendingApprovals.delete(reqId);
      const key = await host.personKey(link.person);
      if (key === undefined) {
        if (driver !== undefined) {
          await driver.send(event.connectorId, addr, { kind: 'text', text: `Cannot act as ${link.person}: user requires an external issuer.` });
        }
        return;
      }
      const client = await conn();
      await client.request('dispatchAction', {
        channel: pending.chat,
        action: { type: 'chat/toolCallConfirmed', toolCallId: pending.id, confirmed: approved },
      });
      if (driver !== undefined) {
        await driver.send(event.connectorId, addr, { kind: 'text', text: approved ? `Approved: ${pending.title}` : `Denied: ${pending.title}` });
      }
      return;
    }

    // Route regular linked-person messages through a personal conversation record owned by `link.person`.
    const key = await host.personKey(link.person);
    if (key === undefined) {
      if (driver !== undefined) {
        await driver.send(event.connectorId, addr, {
          kind: 'text',
          text: `Cannot route messages as ${link.person} because that account requires an external identity issuer.`,
        });
      }
      return;
    }

    const contact = await resolveContact(event);
    const windowHours = driver?.capabilities.window?.hours;
    const windowUntil = windowHours === undefined ? undefined : new Date(Date.now() + windowHours * 3600_000).toISOString();
    let conv = await store.findConversationByExternal(event.connectorId, event.chatId);
    if (conv === undefined) {
      conv = await createConversationRecord({
        platform: event.platform,
        connectorId: event.connectorId,
        externalChatId: event.chatId,
        isGroup: false,
        title: `${link.person} (${event.platform})`,
        owner: link.person as ConnectorOwner,
        contact,
        ...(event.responder === undefined ? {} : { responder: event.responder }),
        ...(windowUntil === undefined ? {} : { windowUntil }),
      });
    }
    const msgRecord: MessageRecord = {
      id: `m-${randomUUID().slice(0, 12)}`,
      conversationId: conv.id,
      connectorId: event.connectorId,
      platform: event.platform,
      externalId: event.externalId,
      direction: 'inbound',
      sender: link.person,
      senderName: link.person.replace(/^user:/, ''),
      text: event.text,
      messageType: event.messageType,
      status: 'delivered',
      reactions: {},
      timestamp: event.timestamp,
    };
    await store.saveMessage(msgRecord);
    events.onMessageChanged(msgRecord);
    await dispatchToResponder(conv, contact, { msgRecord, event });
  };

  /** Check for `link <code>` message and complete linking if valid. */
  const tryCompleteLinkCode = async (event: Extract<InboundEvent, { kind: 'message' }>): Promise<boolean> => {
    const match = /^\s*link\s+(\d{6})\s*$/i.exec(event.text);
    if (!match) return false;
    const code = match[1] as string;
    const pending = pendingCodes.get(code);
    const driver = platforms.get(event.platform);
    const addr: PlatformAddress = { chatId: event.chatId, ...(event.senderPhone ? { phone: event.senderPhone } : {}) };
    if (pending === undefined || pending.expiresAt < Date.now()) {
      pendingCodes.delete(code);
      if (driver !== undefined) {
        await driver.send(event.connectorId, addr, { kind: 'text', text: 'That link code is invalid or has expired.' });
      }
      return true;
    }
    if (pending.connectorId !== undefined && pending.connectorId !== event.connectorId) {
      return false;
    }
    pendingCodes.delete(code);
    const key = await host.personKey(pending.person);
    if (key === undefined) {
      if (driver !== undefined) {
        await driver.send(event.connectorId, addr, {
          kind: 'text',
          text: `Could not link ${pending.person}: account requires an external identity issuer.`,
        });
      }
      return true;
    }
    const link: PersonLink = {
      id: `link-${createHash('sha256').update(`${event.connectorId}\u0000${event.senderId}`).digest('hex').slice(0, 12)}`,
      platform: event.platform,
      connectorId: event.connectorId,
      externalUserId: event.senderId,
      person: pending.person,
      linkedAt: new Date().toISOString(),
    };
    await store.saveLink(link);
    if (driver !== undefined) {
      await driver.send(event.connectorId, addr, {
        kind: 'text',
        text: `Linked to ${pending.person}. You can now receive approval prompts and message your agents here.`,
      });
    }
    return true;
  };

  const ingest = async (event: InboundEvent): Promise<void> => {
    if (event.kind === 'message' || event.kind === 'group_update') {
      await enqueue(inboundQueues, `${event.connectorId}:${event.chatId}`, async () => await ingestNow(event));
      return;
    }
    await ingestNow(event);
  };

  const ingestNow = async (event: InboundEvent): Promise<void> => {
    if (event.kind === 'status') {
      const updated = await store.updateMessageStatus(event.connectorId, event.externalId, event.status, event.error);
      if (updated !== undefined) events.onMessageChanged(updated);
      return;
    }

    if (event.kind === 'reaction') {
      const updated = await store.updateMessageReaction(event.connectorId, event.targetExternalId, event.senderId, event.emoji);
      if (updated !== undefined) events.onMessageChanged(updated);
      return;
    }

    if (event.kind === 'group_update') {
      const conv = await store.findConversationByExternal(event.connectorId, event.chatId);
      if (conv === undefined) return;
      const participants = new Set(conv.participants ?? []);
      for (const added of event.added ?? []) {
        const contact = await store.findContact(event.connectorId, added.id);
        participants.add(contact === undefined ? `contact:${added.id}` : `contact:${contact.id}`);
      }
      for (const extId of event.removed ?? []) {
        const contact = await store.findContact(event.connectorId, extId);
        participants.delete(contact === undefined ? `contact:${extId}` : `contact:${contact.id}`);
      }
      const updated: ConversationRecord = {
        ...conv,
        ...(event.title !== undefined && event.title !== '' ? { title: event.title } : {}),
        participants: [...participants],
        updatedAt: new Date().toISOString(),
      };
      await store.saveConversation(updated);
      events.onConversationChanged(updated);
      return;
    }

    // Inbound message
    const fresh = await store.markSeen(event.connectorId, event.externalId);
    if (!fresh) return;

    // 1. Check link code handshake
    if (event.allowPersons !== false && await tryCompleteLinkCode(event)) return;

    // 2. Check linked host person (for 1:1 messages)
    if (!event.isGroup && event.allowPersons !== false) {
      const link = await store.findLink(event.connectorId, event.senderId);
      if (link !== undefined) {
        await handleLinkedPersonMessage(link, event);
        return;
      }
    }

    // 3. External contact conversation
    const contact = await resolveContact(event);
    const driver = platforms.get(event.platform);
    const windowHours = driver?.capabilities.window?.hours;
    const windowUntil = windowHours === undefined ? undefined : new Date(Date.now() + windowHours * 3600_000).toISOString();

    let conv = await store.findConversationByExternal(event.connectorId, event.chatId);
    if (conv === undefined) {
      conv = await createConversationRecord({
        platform: event.platform,
        connectorId: event.connectorId,
        externalChatId: event.chatId,
        isGroup: event.isGroup === true,
        title: event.isGroup ? (event.groupTitle ?? event.chatId) : contact.name,
        ...(event.owner === undefined ? {} : { owner: event.owner }),
        contact,
        ...(event.responder === undefined ? {} : { responder: event.responder }),
        ...(windowUntil === undefined ? {} : { windowUntil }),
      });
    }
    else {
      // Re-open closed conversation back to its configured responder
      let nextMode: ConversationMode = conv.mode;
      let nextResponder = conv.responder;
      let responderChangedAt = conv.responderChangedAt;
      if (conv.mode === 'closed') {
        const fallbackUri = conv.responder ?? event.responder ?? options.defaultResponder;
        const resp = responderParticipantOf(fallbackUri);
        nextMode = resp?.mode ?? 'waiting';
        if (resp !== undefined) nextResponder = fallbackUri;
        responderChangedAt = new Date().toISOString();
      }
      conv = {
        ...conv,
        mode: nextMode,
        ...(nextResponder === undefined ? {} : { responder: nextResponder }),
        ...(responderChangedAt === undefined ? {} : { responderChangedAt }),
        ...(windowUntil === undefined ? {} : { windowUntil }),
        ...(contact.phone === undefined ? {} : { contactPhone: contact.phone }),
        unreadCount: conv.unreadCount + 1,
        lastMessageText: event.text.slice(0, 200),
        lastMessageAt: event.timestamp,
        updatedAt: new Date().toISOString(),
      };
      await store.saveConversation(conv);
      events.onConversationChanged(conv);
    }

    // Map external replyTo to internal message id if known
    let replyToId: string | undefined;
    if (event.replyToExternalId !== undefined) {
      const parent = await store.findMessageByExternal(event.connectorId, event.replyToExternalId);
      replyToId = parent?.id;
    }

    // Download & persist inbound media when present so Inbox renders images/audio/video/docs
    let storedMedia: MessageMedia | undefined;
    if (event.media !== undefined) {
      const m = event.media;
      const mediaKind: MessageMedia['type'] =
        event.messageType === 'image' || event.messageType === 'audio' || event.messageType === 'video' || event.messageType === 'sticker'
          ? event.messageType
          : 'document';
      if (m.id !== undefined && driver?.downloadMedia !== undefined) {
        try {
          const downloaded = await driver.downloadMedia(event.connectorId, m.id);
          const saved = await mediaStore.save({
            bytes: downloaded.bytes,
            mime: downloaded.mime || m.mime || 'application/octet-stream',
            ...(m.filename === undefined ? {} : { filename: m.filename }),
            conversationId: conv.id,
          });
          storedMedia = {
            id: saved.id,
            uri: mediaUriOf(saved.id, saved.mime, saved.filename),
            type: mediaKind,
            mime: saved.mime,
            ...(saved.filename === undefined ? {} : { filename: saved.filename }),
            ...(m.caption === undefined ? {} : { caption: m.caption }),
            size: saved.size,
          };
        }
        catch (error) {
          host.log.warn(`messaging: failed to download inbound media ${m.id}: ${reason(error)}`);
        }
      }
      if (storedMedia === undefined && m.url !== undefined) {
        storedMedia = {
          id: m.id ?? `ext-${randomUUID().slice(0, 10)}`,
          type: mediaKind,
          mime: m.mime ?? 'application/octet-stream',
          ...(m.filename === undefined ? {} : { filename: m.filename }),
          ...(m.caption === undefined ? {} : { caption: m.caption }),
          url: m.url,
        };
      }
    }

    const cleanText = storedMedia !== undefined && isPlaceholderText(event.text)
      ? (storedMedia.caption ?? '')
      : event.text;

    if (storedMedia !== undefined) {
      const preview = cleanText !== '' ? cleanText : (storedMedia.filename ?? mediaPreviewLabel(storedMedia.type));
      conv = { ...conv, lastMessageText: preview.slice(0, 200), lastMessageAt: event.timestamp, updatedAt: event.timestamp };
      await store.saveConversation(conv);
      events.onConversationChanged(conv);
    }

    const msgRecord: MessageRecord = {
      id: `m-${randomUUID().slice(0, 12)}`,
      conversationId: conv.id,
      connectorId: event.connectorId,
      platform: event.platform,
      externalId: event.externalId,
      direction: 'inbound',
      sender: `contact:${contact.id}`,
      senderName: contact.name,
      ...(replyToId === undefined ? {} : { replyTo: replyToId }),
      text: cleanText,
      messageType: event.messageType,
      ...(storedMedia === undefined ? {} : { media: storedMedia }),
      status: 'delivered',
      reactions: {},
      timestamp: event.timestamp,
    };
    await store.saveMessage(msgRecord);
    events.onMessageChanged(msgRecord);

    // Fire automation trigger
    host.fireTrigger('messaging', 'message', {
      platform: event.platform,
      connectorId: event.connectorId,
      conversationId: conv.id,
      conversationUri: conversationUriOf(conv.id),
      contactId: contact.id,
      contactName: contact.name,
      text: event.text,
      messageType: event.messageType,
      ...(event.choiceKey === undefined ? {} : { choiceKey: event.choiceKey }),
      mode: conv.mode,
    }, conv.owner);

    // Dispatch directly to active responder (`@ahpd/flow` or `@ahpd/bot`)
    await dispatchToResponder(conv, contact, { msgRecord, event });
  };

  return {
    startPlatforms: async () => {
      const contributed = host.contributions<MessagingPlatform>(MESSAGING_PLATFORM_SLOT);
      for (const driver of contributed) {
        if (typeof driver?.platform !== 'string' || typeof driver.start !== 'function') continue;
        platforms.set(driver.platform, driver);
        if (startedPlatforms.has(driver.platform)) continue;
        startedPlatforms.add(driver.platform);
        await driver.start({ ingest });
      }
      await wakeResponders();
    },

    close: async () => {
      for (const driver of platforms.values()) {
        try { await driver.stop?.(); }
        catch { /* ignore shutdown errors */ }
      }
      platforms.clear();
      startedPlatforms.clear();
      pluginConn?.close();
      pluginConn = undefined;
    },

    platform: (name) => platforms.get(name),
    ingest,
    findConversation: resolveConv,

    ensureConversationForContact: async (contact) => {
      const existing = await store.findConversationByExternal(contact.connectorId, contact.externalUserId);
      if (existing !== undefined) return existing;
      return await createConversationRecord({
        platform: contact.platform,
        connectorId: contact.connectorId,
        externalChatId: contact.externalUserId,
        isGroup: false,
        title: contact.name,
        ...(contact.owner === undefined ? {} : { owner: contact.owner }),
        contact,
      });
    },

    sendReply: sendStructured,

    sendTemplateToConversation: async (conversationIdOrUri, senderParticipant, name, language, values) =>
      await sendStructured(conversationIdOrUri, senderParticipant, {
        kind: 'template',
        name,
        language,
        ...(values === undefined ? {} : { values }),
      }),

    postFromBot: async (targetUri, botSlug, text) => {
      const conv = await resolveConv(targetUri);
      if (conv === undefined) return `${targetUri} is no messaging conversation on this host, so nothing was posted.`;
      const parsed = responderParticipantOf(conv.responder);
      if (conv.mode !== 'bot' || parsed?.mode !== 'bot' || parsed.id !== botSlug) {
        return `${targetUri} is not currently assigned to bot:${botSlug} (mode: ${conv.mode}), so nothing was posted.`;
      }
      try {
        await sendStructured(conv.id, `bot:${botSlug}`, { kind: 'text', text }, { senderName: botSlug });
      }
      catch (error) {
        return `Nothing was posted to ${targetUri}: ${reason(error)}`;
      }
      return undefined;
    },

    react: async (conversationIdOrUri, targetExternalId, emoji) => {
      const conv = await resolveConv(conversationIdOrUri);
      if (conv === undefined) throw new Error(`Conversation ${conversationIdOrUri} not found`);
      const driver = platforms.get(conv.platform);
      if (driver?.react === undefined) throw new Error(`Platform ${conv.platform} does not support reactions`);
      await driver.react(conv.connectorId, addressOf(conv), targetExternalId, emoji);
      const updated = await store.updateMessageReaction(conv.connectorId, targetExternalId, 'self', emoji);
      if (updated !== undefined) events.onMessageChanged(updated);
    },

    take: async (conversationIdOrUri, assignee) => {
      const conv = await resolveConv(conversationIdOrUri);
      if (conv === undefined) throw new Error(`Conversation ${conversationIdOrUri} not found`);
      return await claimConversation(conv, assignee);
    },

    assign: async (conversationIdOrUri, assignee) => {
      const conv = await resolveConv(conversationIdOrUri);
      if (conv === undefined) throw new Error(`Conversation ${conversationIdOrUri} not found`);
      return await claimConversation(conv, assignee);
    },

    release: async (conversationIdOrUri, target, responder, team) => {
      const conv = await resolveConv(conversationIdOrUri);
      if (conv === undefined) throw new Error(`Conversation ${conversationIdOrUri} not found`);
      const now = new Date().toISOString();
      if (target === 'waiting') {
        const { assignee: _a, waitingTeam: _w, ...rest } = conv;
        const rawTeam = team?.trim();
        const explicitTeam = rawTeam !== undefined && rawTeam !== ''
          ? (rawTeam.includes(':') ? rawTeam : `team:${rawTeam}`)
          : undefined;
        const waitingTeam = explicitTeam ?? (conv.owner?.startsWith('team:') ? conv.owner : conv.waitingTeam);
        const updated: ConversationRecord = {
          ...rest,
          mode: 'waiting',
          ...(waitingTeam === undefined ? {} : { waitingTeam }),
          responderChangedAt: now,
          updatedAt: now,
        };
        await store.saveConversation(updated);
        events.onConversationChanged(updated);
        await notifyResponderLeave(conv);
        host.fireTrigger('messaging', 'waiting', {
          conversationId: updated.id,
          conversationUri: conversationUriOf(updated.id),
          team: updated.waitingTeam,
        }, updated.owner);
        return updated;
      }
      const nextResponder = responder ?? conv.responder ?? options.defaultResponder;
      const parsed = responderParticipantOf(nextResponder);
      if (parsed === undefined) throw new Error(`Release to ${target} requires a valid responder URI (flow://<id> or bot://<slug>)`);
      const { assignee: _a2, waitingTeam: _w2, ...rest2 } = conv;
      const updated: ConversationRecord = {
        ...rest2,
        mode: parsed.mode,
        responder: `${parsed.mode}://${parsed.id}`,
        responderChangedAt: now,
        updatedAt: now,
      };
      await store.saveConversation(updated);
      events.onConversationChanged(updated);
      await notifyResponderLeave(conv);
      return updated;
    },

    closeConversation: async (conversationIdOrUri) => await applyClose(conversationIdOrUri),

    removeConversation: async (conversationIdOrUri) => {
      const conv = await resolveConv(conversationIdOrUri);
      if (conv === undefined) throw new Error(`Conversation ${conversationIdOrUri} not found`);
      await notifyResponderLeave(conv);
      await store.deleteConversation(conv.id);
      events.onConversationRemoved?.(conv);
    },

    updateConversation: async (id, patch) => {
      const existing = await resolveConv(id);
      if (existing === undefined) throw new Error(`Conversation ${id} not found`);

      const rawResponder = patch.responder?.trim();
      const rawAssignee = patch.assignee?.trim();
      const rawWaitingTeam = patch.waitingTeam?.trim();
      const rawTitle = patch.title?.trim();

      let normalizedResponder = rawResponder !== undefined && rawResponder !== '' ? rawResponder : existing.responder;
      if (rawResponder !== undefined && rawResponder === '') {
        normalizedResponder = undefined;
      }
      else if (normalizedResponder !== undefined && !normalizedResponder.includes('://')) {
        if (normalizedResponder.startsWith('bot:')) normalizedResponder = `bot://${normalizedResponder.slice(4)}`;
        else if (normalizedResponder.startsWith('flow:')) normalizedResponder = `flow://${normalizedResponder.slice(5)}`;
        else if (patch.mode === 'bot') normalizedResponder = `bot://${normalizedResponder}`;
        else if (patch.mode === 'flow') normalizedResponder = `flow://${normalizedResponder}`;
      }

      const parsedResponder = responderParticipantOf(normalizedResponder);
      let nextMode: ConversationMode = patch.mode ?? existing.mode;
      if (patch.mode === undefined && rawResponder !== undefined && parsedResponder !== undefined) {
        nextMode = parsedResponder.mode;
      }
      if ((nextMode === 'bot' || nextMode === 'flow') && (parsedResponder === undefined || parsedResponder.mode !== nextMode)) {
        throw new Error(`Mode '${nextMode}' requires a valid responder URI (e.g. ${nextMode}://<name>).`);
      }

      const now = new Date().toISOString();
      const { responder: _r, assignee: _a, waitingTeam: _w, ...base } = existing;
      const finalAssignee = nextMode === 'person' ? (rawAssignee || existing.assignee || 'user:root') : undefined;
      const finalWaitingTeam = nextMode === 'waiting' ? (rawWaitingTeam || existing.waitingTeam) : undefined;
      const responderChanged = nextMode !== existing.mode || normalizedResponder !== existing.responder;

      const updated: ConversationRecord = {
        ...base,
        ...(rawTitle !== undefined && rawTitle !== '' ? { title: rawTitle } : {}),
        mode: nextMode,
        ...(normalizedResponder === undefined ? {} : { responder: normalizedResponder }),
        ...(finalAssignee === undefined ? {} : { assignee: finalAssignee }),
        ...(finalWaitingTeam === undefined ? {} : { waitingTeam: finalWaitingTeam }),
        ...(nextMode === 'closed' ? { unreadCount: 0 } : {}),
        ...(responderChanged ? { responderChangedAt: now } : {}),
        updatedAt: now,
      };
      await store.saveConversation(updated);
      events.onConversationChanged(updated);
      if (responderChanged) await notifyResponderLeave(existing);
      return updated;
    },

    handoff: applyHandoff,
    updateContact: applyUpdateContact,

    issueLinkCode: (person, connectorId) => {
      const code = String(randomInt(100_000, 1_000_000));
      const pending: PendingLinkCode = {
        code,
        person,
        ...(connectorId === undefined ? {} : { connectorId }),
        expiresAt: Date.now() + (options.linkCodeTtlSeconds ?? 600) * 1000,
      };
      pendingCodes.set(code, pending);
      return pending;
    },

    notifyApprovalNeeded: async (approval) => {
      const links = await store.findLinksForPerson(approval.person);
      if (links.length === 0) return;
      pendingApprovals.set(approval.id, approval);
      for (const link of links) {
        const driver = platforms.get(link.platform);
        if (driver === undefined) continue;
        try {
          const addr: PlatformAddress = { chatId: link.externalUserId };
          await driver.send(link.connectorId, addr, {
            kind: 'choices',
            text: `Approval needed: ${approval.title}${approval.description ? `\n${approval.description}` : ''}`,
            options: [
              { key: `approve:${approval.id}`, label: 'Approve' },
              { key: `deny:${approval.id}`, label: 'Deny' },
            ],
          });
        }
        catch (error) {
          host.log.warn(`messaging: failed to deliver approval notification to ${link.person} on ${link.platform}: ${reason(error)}`);
        }
      }
    },

    markRead: async (conversationIdOrUri) => {
      const conv = await resolveConv(conversationIdOrUri);
      if (conv === undefined) throw new Error(`Conversation ${conversationIdOrUri} not found`);
      if (conv.unreadCount === 0) return conv;
      const updated: ConversationRecord = {
        ...conv,
        unreadCount: 0,
        updatedAt: new Date().toISOString(),
      };
      await store.saveConversation(updated);
      events.onConversationChanged(updated);
      return updated;
    },

    performMessageAction: async ({ conversation, messageId, action, actor, input = {} }) => {
      const conv = await resolveConv(conversation);
      if (conv === undefined) throw new Error(`Conversation ${conversation} not found`);
      const messages = await store.listMessages(conv.id, 500);
      const target = messages.find((one) => one.id === messageId || one.turnId === messageId || one.externalId === messageId);
      if (target === undefined) throw new Error(`Message ${messageId} not found in conversation ${conv.id}`);

      if (action === 'conversation/react') {
        const emoji = String(input['emoji'] ?? '').trim();
        const driver = platforms.get(conv.platform);
        if (driver?.capabilities.reactions && driver.react !== undefined && target.externalId !== '') {
          await driver.react(conv.connectorId, addressOf(conv), target.externalId, emoji);
        }
        const reactions = { ...target.reactions };
        if (emoji === '') delete reactions[actor];
        else reactions[actor] = emoji;
        const updated: MessageRecord = { ...target, reactions };
        await store.saveMessage(updated);
        events.onMessageChanged(updated);
        return updated;
      }

      if (action === 'conversation/favorite') {
        const current = new Set(target.favorites ?? []);
        if (current.has(actor)) current.delete(actor);
        else current.add(actor);
        const updated: MessageRecord = { ...target, favorites: [...current] };
        await store.saveMessage(updated);
        events.onMessageChanged(updated);
        return updated;
      }

      if (action === 'conversation/pin') {
        const updated: MessageRecord = { ...target, pinned: target.pinned !== true };
        await store.saveMessage(updated);
        events.onMessageChanged(updated);
        return updated;
      }

      if (action === 'messaging/retry') {
        if (target.direction !== 'outbound') throw new Error('Only outbound messages can be retried');
        const driver = platforms.get(conv.platform);
        if (driver === undefined) throw new Error(`Platform ${conv.platform} is not loaded`);
        const sent = await driver.send(conv.connectorId, addressOf(conv), { kind: 'text', text: target.text });
        const { error: _drop, ...rest } = target;
        const updated: MessageRecord = {
          ...rest,
          externalId: sent.externalId,
          status: 'sent',
        };
        await store.saveMessage(updated);
        events.onMessageChanged(updated);
        return updated;
      }

      throw new Error(`Unsupported message action: ${action}`);
    },

    sendMediaToConversation: async ({ conversation, sender, senderName, type, mime, filename, caption, bytes, replyTo }) => {
      const initial = await resolveConv(conversation);
      if (initial === undefined) throw new Error(`Conversation ${conversation} not found`);
      return await enqueue(outboundQueues, initial.id, async () => {
        let conv = await store.getConversation(initial.id) ?? initial;
        const driver = platforms.get(conv.platform);
        if (driver === undefined) throw new Error(`Messaging platform ${conv.platform} is not loaded`);

        const supported = driver.capabilities.media ?? [];
        if (supported.length > 0 && !supported.includes(type)) {
          throw new Error(`${conv.platform} does not support ${type} attachments.`);
        }

        const blocked = windowError(conv, driver);
        if (blocked !== undefined) throw new Error(blocked);

        if ((sender.startsWith('user:') || sender.startsWith('root:')) && (conv.mode !== 'person' || conv.assignee !== sender)) {
          conv = await claimConversation(conv, sender);
        }

        let replyToExternal: string | undefined;
        if (replyTo !== undefined) {
          const msgs = await store.listMessages(conv.id, 200);
          replyToExternal = msgs.find((one) => one.id === replyTo || one.externalId === replyTo || one.turnId === replyTo)?.externalId;
        }

        const saved = await mediaStore.save({
          bytes,
          mime,
          ...(filename === undefined ? {} : { filename }),
          conversationId: conv.id,
        });

        let mediaId: string | undefined;
        if (driver.uploadMedia !== undefined) {
          const uploaded = await driver.uploadMedia(conv.connectorId, bytes, mime, filename);
          mediaId = uploaded.id;
        }

        const outbound: OutboundMessage = {
          kind: 'media',
          media: type,
          uri: mediaId ?? saved.id,
          mime,
          ...(filename === undefined ? {} : { filename }),
          ...(caption === undefined || caption === '' ? {} : { caption }),
          ...(replyToExternal === undefined ? {} : { replyTo: replyToExternal }),
        };
        const sent = await driver.send(conv.connectorId, addressOf(conv), outbound);

        const label = caption && caption.trim() !== ''
          ? caption.trim()
          : filename || mediaPreviewLabel(type);

        const storedMedia: MessageMedia = {
          id: saved.id,
          uri: mediaUriOf(saved.id, saved.mime, saved.filename),
          type,
          mime: saved.mime,
          ...(saved.filename === undefined ? {} : { filename: saved.filename }),
          ...(caption === undefined || caption === '' ? {} : { caption }),
          size: saved.size,
        };

        const now = new Date().toISOString();
        const record: MessageRecord = {
          id: `m-${randomUUID().slice(0, 12)}`,
          conversationId: conv.id,
          connectorId: conv.connectorId,
          platform: conv.platform,
          externalId: sent.externalId,
          direction: 'outbound',
          sender,
          senderName: senderName ?? sender.replace(/^(user:|root:|flow:|bot:)/, ''),
          ...(replyTo === undefined ? {} : { replyTo }),
          text: caption ?? '',
          messageType: type,
          media: storedMedia,
          status: 'sent',
          reactions: {},
          timestamp: now,
        };
        await store.saveMessage(record);
        events.onMessageChanged(record);

        const updated: ConversationRecord = {
          ...conv,
          lastMessageText: label.slice(0, 200),
          lastMessageAt: now,
          updatedAt: now,
        };
        await store.saveConversation(updated);
        events.onConversationChanged(updated);
        return record;
      });
    },

    readMedia: async (id) => await mediaStore.read(id),
  };
}
