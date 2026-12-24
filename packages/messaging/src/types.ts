import type { ConnectorOwner } from '@ahpd/sdk';
import type { DeliveryStatus } from './contract.js';

/** Conversation lifecycle mode. */
export type ConversationMode = 'flow' | 'bot' | 'waiting' | 'person' | 'closed';

/** External contact stored in the `contact` list (participant id `contact:<id>`). */
export interface ContactRecord {
  id: string;
  platform: string;
  connectorId: string;
  /** Platform-scoped user id (e.g. WhatsApp BSUID). */
  externalUserId: string;
  /** Optional phone number (may be absent when user uses a WhatsApp username/BSUID). */
  phone?: string;
  name: string;
  username?: string;
  owner?: ConnectorOwner;
  tags: string[];
  vars: Record<string, unknown>;
  /** Optional CRM client URI (e.g. `client://acme`). */
  client?: string;
  verified: boolean;
  optedOut: boolean;
  lastSpoke: string;
  createdAt: string;
  updatedAt: string;
}

/** One bridged conversation record mirrored on `x-ahpd-conversations://`. */
export interface ConversationRecord {
  id: string;
  /** Optional host session URI (legacy or linked-person sessions); omitted on standard bridged conversations. */
  sessionUri?: string;
  platform: string;
  connectorId: string;
  externalChatId: string;
  isGroup: boolean;
  /** External participant ids tracked for platform groups. */
  participants?: string[];
  title: string;
  owner?: ConnectorOwner;
  /** Primary contact id for 1:1 conversations. */
  contactId?: string;
  /** Optional contact phone fallback. */
  contactPhone?: string;
  mode: ConversationMode;
  /** Active responder URI (e.g. `flow://support-welcome` or `bot://support`). */
  responder?: string;
  /** Host user holding takeover (e.g. `user:ana`). */
  assignee?: string;
  /** Team queue when waiting (e.g. `team:support`). */
  waitingTeam?: string;
  /** Last time the active mode or responder changed (used to reset stale paused flows on re-entry). */
  responderChangedAt?: string;
  /** End of free-form messaging window (ISO timestamp), when the platform enforces one. */
  windowUntil?: string;
  unreadCount: number;
  lastMessageText?: string;
  lastMessageAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** Stored media attachment on a bridged message (flat on `MessageRecord`). */
export interface MessageMedia {
  id: string;
  /** Canonical AHP resource URI (`messaging-media://<id>/<filename>`) readable via `resourceRead`. */
  uri?: string;
  type: 'image' | 'audio' | 'video' | 'document' | 'sticker';
  mime: string;
  filename?: string;
  caption?: string;
  size?: number;
  url?: string;
}

/** One message record tracked for receipts, reactions, favorites, pins, media, and idempotency. */
export interface MessageRecord {
  id: string;
  conversationId: string;
  connectorId: string;
  platform: string;
  externalId: string;
  /** Corresponding host conversation turn id, once mirrored. */
  turnId?: string;
  direction: 'inbound' | 'outbound';
  sender: string;
  senderName?: string;
  replyTo?: string;
  text: string;
  messageType: string;
  media?: MessageMedia;
  status: DeliveryStatus;
  error?: string;
  reactions: Record<string, string>;
  favorites?: string[];
  pinned?: boolean;
  timestamp: string;
}

/** Declarative message action advertised on `x-ahpd-messages://<convId>`. */
export interface MessageActionDeclaration {
  id: string;
  label: string;
  icon?: string;
  placement: 'quick' | 'menu';
  clientAction?: 'quoteReply';
  input?: Record<string, unknown>;
  confirmation?: string;
  toggle?: { field: 'favorites' | 'pinned'; containsSelf?: boolean };
}

/** Binding between a platform account and a host person (`user:<id>`). */
export interface PersonLink {
  id: string;
  platform: string;
  connectorId: string;
  externalUserId: string;
  person: string;
  /** Personal session URI for this linked person on this connector. */
  sessionUri?: string;
  linkedAt: string;
}

/** Short-lived one-time code issued to link a host person's messaging account. */
export interface PendingLinkCode {
  code: string;
  person: string;
  connectorId?: string;
  expiresAt: number;
}

/** Plugin options for `@ahpd/messaging`. */
export interface MessagingOptions {
  /** Link code TTL in seconds (default 600). */
  linkCodeTtlSeconds?: number;
  /** Default responder URI when a connector does not specify one. */
  defaultResponder?: string;
}
