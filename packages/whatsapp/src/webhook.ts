import { createHmac, timingSafeEqual } from 'node:crypto';
import type { DeliveryStatus, InboundEvent, WhatsAppConnectorConfig } from './types.js';

/** Timing-safe UTF-8 string comparison. */
export const safeEqual = (a: string, b: string): boolean => {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
};

/**
 * Verify Meta's `X-Hub-Signature-256` HMAC-SHA256 header over the raw request body.
 * Fails closed whenever `appSecret` is empty or the header is missing/malformed.
 */
export const verifyMetaSignature = (rawBody: Buffer, signatureHeader: string | null, appSecret: string): boolean => {
  if (appSecret.trim() === '' || signatureHeader === null) return false;
  if (!signatureHeader.startsWith('sha256=')) return false;
  const givenHex = signatureHeader.slice('sha256='.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(givenHex)) return false;
  const expectedHex = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  return safeEqual(givenHex, expectedHex);
};

/** Handle Meta's webhook verification `GET` challenge. */
export const handleVerifyChallenge = (
  url: URL,
  connectors: readonly WhatsAppConnectorConfig[],
): Response => {
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');
  if (mode !== 'subscribe' || token === null || challenge === null) {
    return new Response('Missing hub verification parameters', { status: 400 });
  }
  const matched = connectors.some((one) => one.verifyToken.trim() !== '' && safeEqual(one.verifyToken, token));
  if (!matched) {
    return new Response('Invalid verify token', { status: 403 });
  }
  return new Response(challenge, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
};

const isoFromUnix = (value: unknown): string => {
  const secs = Number(value);
  return Number.isFinite(secs) && secs > 0 ? new Date(secs * 1000).toISOString() : new Date().toISOString();
};

const asObj = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

const asStr = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

export interface ParsedWebhook {
  events: InboundEvent[];
  problems: string[];
}

/**
 * Parse a Meta WhatsApp Business Cloud API webhook envelope into normalized `InboundEvent`s.
 *
 * - Routes each `change` by `metadata.phone_number_id` so one Meta app URL serves multiple numbers.
 * - Isolates per-change errors so one malformed change never drops the rest of the envelope.
 * - Prefers BSUID (`from_user_id` / `user_id`) over phone number (`from`), keeping phone optional.
 */
export const parseMetaWebhook = (
  envelope: unknown,
  findConnectorByPhoneId: (phoneNumberId: string) => WhatsAppConnectorConfig | undefined,
): ParsedWebhook => {
  const events: InboundEvent[] = [];
  const problems: string[] = [];
  const root = asObj(envelope);
  if (root === undefined || !Array.isArray(root['entry'])) {
    return { events, problems: ['Webhook payload has no entry array'] };
  }

  for (const rawEntry of root['entry']) {
    const entry = asObj(rawEntry);
    if (entry === undefined || !Array.isArray(entry['changes'])) continue;
    for (const rawChange of entry['changes']) {
      try {
        const change = asObj(rawChange);
        if (change === undefined) continue;
        const field = asStr(change['field']) ?? 'messages';
        const value = asObj(change['value']);
        if (value === undefined) continue;
        const metadata = asObj(value['metadata']);
        const phoneNumberId = asStr(metadata?.['phone_number_id']);
        if (phoneNumberId === undefined) {
          problems.push('Webhook change omitted metadata.phone_number_id');
          continue;
        }
        const connector = findConnectorByPhoneId(phoneNumberId);
        if (connector === undefined) {
          problems.push(`No WhatsApp connector registered for phone_number_id ${phoneNumberId}`);
          continue;
        }

        // Index contact metadata by wa_id and user_id (BSUID)
        const contactMeta = new Map<string, { name?: string | undefined; phone?: string | undefined; username?: string | undefined; userId?: string | undefined }>();
        if (Array.isArray(value['contacts'])) {
          for (const rawContact of value['contacts']) {
            const c = asObj(rawContact);
            if (c === undefined) continue;
            const profile = asObj(c['profile']);
            const info = {
              name: asStr(profile?.['name']),
              username: asStr(profile?.['username']) ?? asStr(c['username']),
              phone: asStr(c['wa_id']),
              userId: asStr(c['user_id']),
            };
            if (info.userId !== undefined) contactMeta.set(info.userId, info);
            if (info.phone !== undefined) contactMeta.set(info.phone, info);
          }
        }

        // Group lifecycle / participant updates
        if (field === 'group_participants_update' || field === 'group_settings_update') {
          const groupId = asStr(value['group_id']);
          if (groupId !== undefined) {
            const addedRaw = Array.isArray(value['added_participants']) ? value['added_participants'] : [];
            const removedRaw = Array.isArray(value['removed_participants']) ? value['removed_participants'] : [];
            const added = addedRaw
              .map((one) => asObj(one))
              .filter((one): one is Record<string, unknown> => one !== undefined)
              .map((one) => {
                const nm = asStr(one['name']);
                const ph = asStr(one['wa_id']);
                return {
                  id: asStr(one['user_id']) ?? ph ?? asStr(one['input']) ?? '',
                  ...(nm === undefined ? {} : { name: nm }),
                  ...(ph === undefined ? {} : { phone: ph }),
                };
              })
              .filter((one) => one.id !== '');
            const removed = removedRaw
              .map((one) => {
                const obj = asObj(one);
                return obj === undefined ? asStr(one) : (asStr(obj['user_id']) ?? asStr(obj['wa_id']));
              })
              .filter((one): one is string => one !== undefined);
            const subject = asStr(value['subject']);
            events.push({
              kind: 'group_update',
              platform: 'whatsapp',
              connectorId: connector.id,
              chatId: groupId,
              ...(subject === undefined ? {} : { title: subject }),
              ...(added.length > 0 ? { added } : {}),
              ...(removed.length > 0 ? { removed } : {}),
              timestamp: isoFromUnix(value['timestamp']),
            });
          }
          continue;
        }

        // Delivery statuses
        if (Array.isArray(value['statuses'])) {
          for (const rawStatus of value['statuses']) {
            const st = asObj(rawStatus);
            if (st === undefined) continue;
            const externalId = asStr(st['id']);
            const rawState = asStr(st['status']);
            if (externalId === undefined || (rawState !== 'sent' && rawState !== 'delivered' && rawState !== 'read' && rawState !== 'failed')) {
              continue;
            }
            const errors = Array.isArray(st['errors']) ? st['errors'] : [];
            const firstErr = asObj(errors[0]);
            const errorMsg = asStr(firstErr?.['message']) ?? asStr(firstErr?.['title']);
            events.push({
              kind: 'status',
              platform: 'whatsapp',
              connectorId: connector.id,
              externalId,
              status: rawState as DeliveryStatus,
              timestamp: isoFromUnix(st['timestamp']),
              ...(errorMsg === undefined ? {} : { error: errorMsg }),
            });
          }
        }

        // Inbound messages & reactions
        if (Array.isArray(value['messages'])) {
          for (const rawMsg of value['messages']) {
            const msg = asObj(rawMsg);
            if (msg === undefined) continue;
            const externalId = asStr(msg['id']);
            // BSUID-first identity: prefer `from_user_id` / `user_id`, fallback to `from`
            const phone = asStr(msg['from']);
            const bsuid = asStr(msg['from_user_id']) ?? asStr(msg['user_id']);
            const contactInfo = (bsuid !== undefined ? contactMeta.get(bsuid) : undefined)
              ?? (phone !== undefined ? contactMeta.get(phone) : undefined);
            const senderId = bsuid ?? contactInfo?.userId ?? phone;
            if (externalId === undefined || senderId === undefined) continue;

            const groupId = asStr(msg['group_id']);
            const chatId = groupId ?? senderId;
            const timestamp = isoFromUnix(msg['timestamp']);
            const msgType = asStr(msg['type']) ?? 'text';
            const context = asObj(msg['context']);
            const replyToExternalId = asStr(context?.['id']);

            // Reaction event
            if (msgType === 'reaction') {
              const reaction = asObj(msg['reaction']);
              const targetExternalId = asStr(reaction?.['message_id']);
              if (targetExternalId !== undefined) {
                events.push({
                  kind: 'reaction',
                  platform: 'whatsapp',
                  connectorId: connector.id,
                  chatId,
                  senderId,
                  targetExternalId,
                  emoji: typeof reaction?.['emoji'] === 'string' ? reaction['emoji'] : '',
                  timestamp,
                });
              }
              continue;
            }

            let text = '';
            let normalizedType: Extract<InboundEvent, { kind: 'message' }>['messageType'] = 'text';
            let choiceKey: string | undefined;
            let choiceLabel: string | undefined;
            let media: { id?: string; url?: string; mime?: string; filename?: string; caption?: string } | undefined;
            let location: { lat: number; lng: number; name?: string; address?: string } | undefined;

            if (msgType === 'text') {
              text = asStr(asObj(msg['text'])?.['body']) ?? '';
              normalizedType = 'text';
            }
            else if (msgType === 'interactive') {
              const inter = asObj(msg['interactive']);
              const interType = asStr(inter?.['type']);
              if (interType === 'button_reply') {
                const br = asObj(inter?.['button_reply']);
                choiceKey = asStr(br?.['id']);
                choiceLabel = asStr(br?.['title']);
                text = choiceLabel ?? choiceKey ?? '';
                normalizedType = 'choice';
              }
              else if (interType === 'list_reply') {
                const lr = asObj(inter?.['list_reply']);
                choiceKey = asStr(lr?.['id']);
                choiceLabel = asStr(lr?.['title']);
                text = choiceLabel ?? choiceKey ?? '';
                normalizedType = 'choice';
              }
              else if (interType === 'nfm_reply') {
                const nfm = asObj(inter?.['nfm_reply']);
                text = asStr(nfm?.['response_json']) ?? asStr(nfm?.['body']) ?? '[form reply]';
                normalizedType = 'text';
              }
            }
            else if (msgType === 'button') {
              const btn = asObj(msg['button']);
              choiceKey = asStr(btn?.['payload']);
              choiceLabel = asStr(btn?.['text']);
              text = choiceLabel ?? choiceKey ?? '';
              normalizedType = 'choice';
            }
            else if (msgType === 'image' || msgType === 'audio' || msgType === 'video' || msgType === 'document' || msgType === 'sticker') {
              const m = asObj(msg[msgType]);
              const mId = asStr(m?.['id']);
              const mMime = asStr(m?.['mime_type']);
              const mFile = asStr(m?.['filename']);
              const mCap = asStr(m?.['caption']);
              media = {
                ...(mId === undefined ? {} : { id: mId }),
                ...(mMime === undefined ? {} : { mime: mMime }),
                ...(mFile === undefined ? {} : { filename: mFile }),
                ...(mCap === undefined ? {} : { caption: mCap }),
              };
              text = media.caption ?? `[${msgType}${media.filename ? `: ${media.filename}` : ''}]`;
              normalizedType = msgType;
            }
            else if (msgType === 'location') {
              const loc = asObj(msg['location']);
              const lat = Number(loc?.['latitude'] ?? 0);
              const lng = Number(loc?.['longitude'] ?? 0);
              const locName = asStr(loc?.['name']);
              const locAddr = asStr(loc?.['address']);
              location = {
                lat,
                lng,
                ...(locName === undefined ? {} : { name: locName }),
                ...(locAddr === undefined ? {} : { address: locAddr }),
              };
              text = location.name ? `Location: ${location.name} (${lat}, ${lng})` : `Location: ${lat}, ${lng}`;
              normalizedType = 'location';
            }
            else if (msgType === 'contacts') {
              const first = Array.isArray(msg['contacts']) ? asObj(msg['contacts'][0]) : undefined;
              const formatted = asStr(asObj(first?.['name'])?.['formatted_name']) ?? 'Contact';
              text = `Contact card: ${formatted}`;
              normalizedType = 'contact';
            }
            else if (msgType === 'system') {
              text = asStr(asObj(msg['system'])?.['body']) ?? '[system]';
              normalizedType = 'system';
            }
            else {
              text = `[${msgType}]`;
            }

            const finalPhone = phone ?? contactInfo?.phone;
            events.push({
              kind: 'message',
              platform: 'whatsapp',
              connectorId: connector.id,
              ...(connector.owner === undefined ? {} : { owner: connector.owner }),
              ...(connector.responder === undefined ? {} : { responder: connector.responder }),
              allowPersons: connector.allowPersons,
              externalId,
              timestamp,
              chatId,
              ...(groupId === undefined ? {} : { isGroup: true }),
              senderId,
              ...(contactInfo?.name === undefined ? {} : { senderName: contactInfo.name }),
              ...(finalPhone === undefined ? {} : { senderPhone: finalPhone }),
              ...(contactInfo?.username === undefined ? {} : { senderUsername: contactInfo.username }),
              text,
              messageType: normalizedType,
              ...(replyToExternalId === undefined ? {} : { replyToExternalId }),
              ...(choiceKey === undefined ? {} : { choiceKey }),
              ...(choiceLabel === undefined ? {} : { choiceLabel }),
              ...(media === undefined ? {} : { media }),
              ...(location === undefined ? {} : { location }),
              raw: msg,
            });
          }
        }
      }
      catch (error) {
        problems.push(`Failed to parse webhook change: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  return { events, problems };
};
