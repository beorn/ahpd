import type { ConnectorOwner } from '@ahpd/sdk';

/** SDK contribution slot shared with `@ahpd/messaging`. */
export const MESSAGING_PLATFORM_SLOT = 'messaging.platform';

/** Configuration of one WhatsApp Business connector instance. */
export interface WhatsAppConnectorConfig {
  id: string;
  owner?: ConnectorOwner;
  phoneNumberId: string;
  wabaId?: string;
  graphVersion: string;
  token: string;
  appSecret: string;
  verifyToken: string;
  /** Default responder URI (e.g. `flow://support-welcome` or `bot://support`). */
  responder?: string;
  /** Whether linked host persons are recognised on this number (default true). */
  allowPersons: boolean;
  /**
   * When true, skips live HTTP requests to `graph.facebook.com` and records
   * outbound payloads locally so the full stack can be validated without Meta credentials.
   */
  simulate: boolean;
}

/** One stored WhatsApp message kept for `read_messages` MCP calls and audit. */
export interface StoredWhatsAppMessage {
  id: string;
  connectorId: string;
  externalId: string;
  chatId: string;
  senderId: string;
  senderName?: string;
  senderPhone?: string;
  direction: 'inbound' | 'outbound';
  messageType: string;
  text: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  timestamp: string;
  payload?: Record<string, unknown>;
}

/** Injectable fetch function type for Graph API client and tests. */
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** Structural types matching `@ahpd/messaging`'s `MessagingPlatform` contract (zero runtime coupling). */
/** How a `choices` message draws its options. */
export type ChoiceMenu = 'auto' | 'buttons' | 'list';

export interface ChoiceOption {
  key: string;
  label: string;
  description?: string;
}

export interface PlatformAddress {
  chatId: string;
  phone?: string;
  isGroup?: boolean;
}

export type OutboundMessage =
  | { kind: 'text'; text: string; replyTo?: string }
  | { kind: 'media'; media: 'image' | 'audio' | 'video' | 'document'; uri: string; caption?: string; filename?: string; mime?: string; replyTo?: string }
  /**
   * A question with options. `menu` says how they are drawn where the platform can choose: `auto`
   * (default) picks reply buttons for up to 3 and a list for up to 10, `buttons` and `list` ask for
   * one, and anything a platform cannot draw falls back to numbered text. `button` is the text on the
   * button that opens a list.
   */
  | { kind: 'choices'; text: string; options: ChoiceOption[]; menu?: ChoiceMenu; button?: string; header?: string; footer?: string; replyTo?: string }
  | { kind: 'template'; name: string; language: string; values?: Record<string, string> | string[] }
  | { kind: 'location'; lat: number; lng: number; name?: string; address?: string }
  | { kind: 'contact'; name: string; phone?: string; vcard?: string };

export type DeliveryStatus = 'sent' | 'delivered' | 'read' | 'failed';

export type InboundEvent =
  | {
    kind: 'message';
    platform: string;
    connectorId: string;
    owner?: ConnectorOwner;
    responder?: string;
    allowPersons?: boolean;
    externalId: string;
    timestamp: string;
    chatId: string;
    isGroup?: boolean;
    groupTitle?: string;
    senderId: string;
    senderName?: string;
    senderPhone?: string;
    senderUsername?: string;
    text: string;
    messageType: 'text' | 'image' | 'audio' | 'video' | 'document' | 'sticker' | 'location' | 'contact' | 'choice' | 'system';
    replyToExternalId?: string;
    choiceKey?: string;
    choiceLabel?: string;
    media?: { id?: string; url?: string; mime?: string; filename?: string; caption?: string };
    location?: { lat: number; lng: number; name?: string; address?: string };
    raw?: Record<string, unknown>;
  }
  | {
    kind: 'status';
    platform: string;
    connectorId: string;
    externalId: string;
    status: DeliveryStatus;
    timestamp: string;
    error?: string;
  }
  | {
    kind: 'reaction';
    platform: string;
    connectorId: string;
    chatId: string;
    senderId: string;
    targetExternalId: string;
    emoji: string;
    timestamp: string;
  }
  | {
    kind: 'group_update';
    platform: string;
    connectorId: string;
    chatId: string;
    title?: string;
    added?: { id: string; name?: string; phone?: string }[];
    removed?: string[];
    timestamp: string;
  };

export interface MessagingRuntime {
  ingest(event: InboundEvent): Promise<void>;
}

export interface WhatsAppPluginOptions {
  /** Default Graph API version (default `v25.0`). */
  graphVersion?: string;
  /** Optional custom fetch (primarily for tests). */
  fetch?: FetchLike;
}
