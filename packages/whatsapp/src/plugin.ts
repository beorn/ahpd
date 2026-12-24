import { createHash, randomUUID } from 'node:crypto';
import { reason } from '@ahpd/sdk';
import type { PluginHost, StoredRecord } from '@ahpd/sdk';
import { createWhatsAppAdapter } from './adapter.js';
import { createGraphClient } from './graph.js';
import { MESSAGING_PLATFORM_SLOT } from './types.js';
import type {
  InboundEvent, MessagingRuntime, OutboundMessage, PlatformAddress,
  StoredWhatsAppMessage, WhatsAppConnectorConfig, WhatsAppPluginOptions,
} from './types.js';
import { handleVerifyChallenge, parseMetaWebhook, safeEqual, verifyMetaSignature } from './webhook.js';
import { createWebhookMonitor } from './views.js';

/** Safely peek `metadata.phone_number_id` values from raw webhook bytes for 401/diagnostic logging only. */
const peekWebhookPhoneIds = (rawBytes: Buffer): { phoneNumberId: string; displayPhone?: string }[] => {
  const found: { phoneNumberId: string; displayPhone?: string }[] = [];
  const seen = new Set<string>();
  try {
    const parsed = JSON.parse(rawBytes.toString('utf8')) as Record<string, unknown>;
    const entries = Array.isArray(parsed?.['entry']) ? parsed['entry'] as Record<string, unknown>[] : [];
    for (const entry of entries) {
      const changes = Array.isArray(entry?.['changes']) ? entry['changes'] as Record<string, unknown>[] : [];
      for (const change of changes) {
        const value = typeof change?.['value'] === 'object' && change['value'] !== null ? change['value'] as Record<string, unknown> : undefined;
        const meta = typeof value?.['metadata'] === 'object' && value['metadata'] !== null ? value['metadata'] as Record<string, unknown> : undefined;
        const pid = typeof meta?.['phone_number_id'] === 'string' && meta['phone_number_id'] !== '' ? meta['phone_number_id'] : undefined;
        if (pid !== undefined && !seen.has(pid)) {
          seen.add(pid);
          const display = typeof meta?.['display_phone_number'] === 'string' && meta['display_phone_number'] !== '' ? meta['display_phone_number'] : undefined;
          found.push({ phoneNumberId: pid, ...(display === undefined ? {} : { displayPhone: display }) });
        }
      }
    }
  }
  catch {
    // Non-JSON payload; ignore for peek diagnostics
  }
  return found;
};

export const name = 'whatsapp';
export const title = 'WhatsApp Business';
export const defaults: WhatsAppPluginOptions = {
  graphVersion: 'v25.0',
};

export function apply(host: PluginHost, rawOptions: Record<string, unknown> = {}): void {
  const defaultGraphVersion = typeof rawOptions['graphVersion'] === 'string' && rawOptions['graphVersion'].trim() !== ''
    ? rawOptions['graphVersion'].trim()
    : 'v25.0';
  const fetchImpl = typeof rawOptions['fetch'] === 'function' ? rawOptions['fetch'] as typeof fetch : fetch;

  const graph = createGraphClient(fetchImpl);
  const connectors = new Map<string, WhatsAppConnectorConfig>();
  const monitor = createWebhookMonitor();
  const messagesCollection = host.records('whatsapp-messages');
  let messagingRuntime: MessagingRuntime | undefined;

  const storeMessage = async (msg: StoredWhatsAppMessage): Promise<void> => {
    const id = `wa-${createHash('sha256').update(`${msg.connectorId}\u0000${msg.externalId}`, 'utf8').digest('hex').slice(0, 24)}`;
    await messagesCollection.put({ id, data: msg });
  };

  const readMessages = async (connectorId: string, chatId?: string, limit = 50): Promise<StoredWhatsAppMessage[]> => {
    const rows = await messagesCollection.list();
    const out: StoredWhatsAppMessage[] = [];
    for (const row of rows) {
      const parsed = (row as StoredRecord)['data'] as StoredWhatsAppMessage | undefined;
      if (parsed === undefined) continue;
      if (parsed.connectorId !== connectorId) continue;
      if (chatId !== undefined && parsed.chatId !== chatId && parsed.senderId !== chatId) continue;
      out.push(parsed);
    }
    out.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    return out.slice(-limit);
  };

  const emitInbound = async (event: InboundEvent): Promise<void> => {
    if (event.kind === 'message') {
      await storeMessage({
        id: `wa-${randomUUID().slice(0, 12)}`,
        connectorId: event.connectorId,
        externalId: event.externalId,
        chatId: event.chatId,
        senderId: event.senderId,
        ...(event.senderName ? { senderName: event.senderName } : {}),
        ...(event.senderPhone ? { senderPhone: event.senderPhone } : {}),
        direction: 'inbound',
        messageType: event.messageType,
        text: event.text,
        status: 'delivered',
        timestamp: event.timestamp,
      });
    }
    if (messagingRuntime !== undefined) {
      await messagingRuntime.ingest(event);
    }
  };

  const findByPhoneId = (phoneNumberId: string): WhatsAppConnectorConfig | undefined => {
    for (const one of connectors.values()) {
      if (one.phoneNumberId === phoneNumberId) return one;
    }
    return undefined;
  };

  // 1. Register the `whatsapp` Connector Adapter (MCP actions + connector form + vault secrets)
  host.registerAdapter(createWhatsAppAdapter({
    defaultGraphVersion,
    graph,
    connectors,
    storeMessage,
    readMessages,
    emitInbound,
    monitor,
  }));

  // 2. Register the Meta Cloud API webhook route at `/plugins/whatsapp`
  host.registerRoute(async (request) => {
    const url = new URL(request.url);
    if (request.method === 'GET') {
      const all = [...connectors.values()];
      const response = handleVerifyChallenge(url, all);
      if (response.status === 200) {
        const token = url.searchParams.get('hub.verify_token') ?? '';
        const matched = all.filter((one) => one.verifyToken.trim() !== '' && safeEqual(one.verifyToken, token)).map((one) => one.id);
        monitor.record({ status: '200 · Verify OK', detail: 'Meta GET webhook verification challenge accepted.' }, matched);
      }
      else {
        const reasonText = response.status === 403 ? 'Invalid hub.verify_token' : 'Missing hub verification parameters';
        const configured = all.map((one) => `${one.id}=${one.phoneNumberId} [verifyToken:${one.verifyToken ? 'set' : 'empty'}]`).join(', ');
        host.log.warn(`whatsapp webhook GET ${response.status}: ${reasonText}${configured ? ` (connectors: ${configured})` : ' (no connectors configured)'}`);
        monitor.record({ status: `${response.status} · Verify failed`, detail: `${reasonText}. Check Webhook Verify Token.` });
      }
      return response;
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const rawBytes = Buffer.from(await request.arrayBuffer());
    const signature = request.headers.get('x-hub-signature-256');
    const allConnectors = [...connectors.values()];
    if (allConnectors.length === 0) {
      host.log.warn('whatsapp webhook POST 404: received webhook with no WhatsApp connectors configured');
      return new Response('No WhatsApp connector configured', { status: 404 });
    }

    // Fail closed: require at least one configured connector whose appSecret verifies the HMAC signature
    // (unless ALL configured connectors are explicitly in local `simulate` mode and no signature was provided).
    const allSimulate = allConnectors.every((one) => one.simulate);
    const verified = allConnectors.some((one) => verifyMetaSignature(rawBytes, signature, one.appSecret));
    if (!verified && !(allSimulate && signature === null)) {
      const peeked = peekWebhookPhoneIds(rawBytes);
      const phoneHint = peeked.length > 0
        ? peeked.map((p) => (p.displayPhone ? `${p.phoneNumberId} (${p.displayPhone})` : p.phoneNumberId)).join(', ')
        : 'unknown';
      const sigReason = signature === null ? 'Missing X-Hub-Signature-256 header' : 'Invalid X-Hub-Signature-256 signature';
      const configured = allConnectors.map((one) => `${one.id}=${one.phoneNumberId} [appSecret:${one.appSecret ? 'set' : 'empty'}]`).join(', ');
      host.log.warn(`whatsapp webhook POST 401: ${sigReason} (incoming phone_number_id: ${phoneHint}; connectors: ${configured})`);
      const matchedIds = peeked
        .map((p) => findByPhoneId(p.phoneNumberId)?.id)
        .filter((id): id is string => id !== undefined);
      monitor.record({
        status: '401 · Auth failed',
        detail: `${sigReason} · phone_number_id: ${phoneHint} — check App Secret matches the Meta App sending this webhook.`,
      }, matchedIds.length > 0 ? matchedIds : undefined);
      return new Response('Invalid or missing X-Hub-Signature-256', { status: 401 });
    }

    let body: unknown;
    try {
      body = JSON.parse(rawBytes.toString('utf8'));
    }
    catch {
      host.log.warn('whatsapp webhook POST 400: invalid JSON body');
      monitor.record({ status: '400 · Bad JSON', detail: 'Webhook request body could not be parsed as JSON.' });
      return new Response('Invalid JSON body', { status: 400 });
    }

    const parsed = parseMetaWebhook(body, findByPhoneId);
    for (const p of parsed.problems) {
      const configured = [...connectors.values()].map((one) => `${one.id}=${one.phoneNumberId}`).join(', ');
      host.log.warn(`whatsapp webhook: ${p}${configured ? ` (configured connectors: ${configured})` : ''}`);
      monitor.record({ status: 'Warning · Webhook', detail: p });
    }

    // Persist & ingest events; return 200 to Meta cleanly
    const deliveredByConnector = new Map<string, number>();
    for (const ev of parsed.events) {
      try {
        await emitInbound(ev);
        deliveredByConnector.set(ev.connectorId, (deliveredByConnector.get(ev.connectorId) ?? 0) + 1);
      }
      catch (error) {
        const msg = reason(error);
        host.log.warn(`whatsapp webhook ingest failed (${ev.connectorId}): ${msg}`);
        monitor.record({
          status: 'Error · Ingest failed',
          detail: `${ev.kind} failed on ${ev.connectorId}: ${msg}`,
        }, [ev.connectorId]);
      }
    }
    for (const [connectorId, count] of deliveredByConnector) {
      const phoneId = connectors.get(connectorId)?.phoneNumberId ?? '';
      monitor.record({
        status: '200 · Delivered',
        detail: `Processed ${count} webhook event(s)${phoneId ? ` · phone_number_id: ${phoneId}` : ''}`,
      }, [connectorId]);
    }

    return new Response(JSON.stringify({ ok: true, received: parsed.events.length }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  // 3. Contribute the WhatsApp MessagingPlatform driver into `@ahpd/messaging` via the SDK hook
  host.contribute(MESSAGING_PLATFORM_SLOT, {
    platform: 'whatsapp',
    capabilities: {
      window: { hours: 24, template: true },
      choices: { buttons: 3, list: 10 },
      groups: { maxParticipants: 8, invite: 'link' as const },
      edit: false,
      delete: false,
      reactions: true,
      typing: true,
      media: ['image', 'audio', 'video', 'document'] as const,
    },
    start: (runtime: MessagingRuntime) => {
      messagingRuntime = runtime;
    },
    send: async (connectorId: string, to: PlatformAddress, message: OutboundMessage) => {
      const cfg = connectors.get(connectorId);
      if (cfg === undefined) throw new Error(`WhatsApp connector ${connectorId} is not open`);
      const sent = await graph.sendMessage(cfg, to, message);
      await storeMessage({
        id: `wa-${randomUUID().slice(0, 12)}`,
        connectorId: cfg.id,
        externalId: sent.externalId,
        chatId: to.chatId,
        senderId: cfg.phoneNumberId,
        direction: 'outbound',
        messageType: message.kind,
        text: message.kind === 'text' ? message.text : message.kind === 'choices' ? message.text : `[${message.kind}]`,
        status: 'sent',
        timestamp: new Date().toISOString(),
        payload: sent.payload,
      });
      return { externalId: sent.externalId };
    },
    react: async (connectorId: string, to: PlatformAddress, targetExternalId: string, emoji: string) => {
      const cfg = connectors.get(connectorId);
      if (cfg === undefined) throw new Error(`WhatsApp connector ${connectorId} is not open`);
      await graph.react(cfg, to, targetExternalId, emoji);
    },
    markRead: async (connectorId: string, externalId: string, typing?: boolean) => {
      const cfg = connectors.get(connectorId);
      if (cfg === undefined) throw new Error(`WhatsApp connector ${connectorId} is not open`);
      await graph.markRead(cfg, externalId, typing);
    },
    downloadMedia: async (connectorId: string, mediaId: string) => {
      const cfg = connectors.get(connectorId);
      if (cfg === undefined) throw new Error(`WhatsApp connector ${connectorId} is not open`);
      return await graph.downloadMedia(cfg, mediaId);
    },
    uploadMedia: async (connectorId: string, bytes: Uint8Array, mime: string, filename?: string) => {
      const cfg = connectors.get(connectorId);
      if (cfg === undefined) throw new Error(`WhatsApp connector ${connectorId} is not open`);
      return await graph.uploadMedia(cfg, bytes, mime, filename);
    },
    stop: () => {
      messagingRuntime = undefined;
      connectors.clear();
    },
  });
}
