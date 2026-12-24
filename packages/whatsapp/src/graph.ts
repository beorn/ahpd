import { randomUUID } from 'node:crypto';
import type { ChoiceOption, FetchLike, OutboundMessage, PlatformAddress, WhatsAppConnectorConfig } from './types.js';

const GRAPH_BASE = 'https://graph.facebook.com';

const clamp = (value: string, max: number): string =>
  value.length <= max ? value : `${value.slice(0, Math.max(1, max - 1))}…`;

/**
 * Build a Meta Cloud API `/messages` JSON payload from a normalized `OutboundMessage`,
 * automatically honoring Meta's interactive limits:
 * - <=3 choices -> reply buttons (max 20-char labels, body max 1024)
 * - 4..10 choices -> interactive list (max 10 rows, 24-char title, 72-char description)
 * - >10 choices -> numbered plain text fallback
 */
export const buildMetaMessagePayload = (
  to: PlatformAddress,
  message: OutboundMessage,
): Record<string, unknown> => {
  const recipient = to.phone ?? to.chatId;
  const base: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type: to.isGroup ? 'group' : 'individual',
    to: recipient,
  };

  if (message.kind === 'text') {
    return {
      ...base,
      type: 'text',
      text: { preview_url: false, body: message.text },
      ...(message.replyTo ? { context: { message_id: message.replyTo } } : {}),
    };
  }

  if (message.kind === 'media') {
    const isUrl = /^https?:\/\//i.test(message.uri);
    const mediaBody: Record<string, unknown> = isUrl ? { link: message.uri } : { id: message.uri };
    if (message.caption && message.media !== 'audio') mediaBody['caption'] = message.caption;
    if (message.filename && message.media === 'document') mediaBody['filename'] = message.filename;
    return {
      ...base,
      type: message.media,
      [message.media]: mediaBody,
      ...(message.replyTo ? { context: { message_id: message.replyTo } } : {}),
    };
  }

  if (message.kind === 'choices') {
    const opts: ChoiceOption[] = message.options;
    const menu = message.menu ?? 'auto';
    if (opts.length > 0 && opts.length <= 3 && menu !== 'list') {
      // Reply buttons (up to 3, label <= 20 chars, unique)
      const seen = new Set<string>();
      const buttons = opts.map((opt, idx) => {
        let label = clamp(opt.label.trim() || opt.key, 20);
        if (seen.has(label.toLowerCase())) label = clamp(`${idx + 1}. ${label}`, 20);
        seen.add(label.toLowerCase());
        return { type: 'reply', reply: { id: clamp(opt.key, 256), title: label } };
      });
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'button',
          ...(message.header ? { header: { type: 'text', text: clamp(message.header, 60) } } : {}),
          body: { text: clamp(message.text, 1024) },
          ...(message.footer ? { footer: { text: clamp(message.footer, 60) } } : {}),
          action: { buttons },
        },
        ...(message.replyTo ? { context: { message_id: message.replyTo } } : {}),
      };
    }
    if (opts.length > 0 && opts.length <= 10) {
      return {
        ...base,
        type: 'interactive',
        interactive: {
          type: 'list',
          ...(message.header ? { header: { type: 'text', text: clamp(message.header, 60) } } : {}),
          body: { text: clamp(message.text, 1024) },
          ...(message.footer ? { footer: { text: clamp(message.footer, 60) } } : {}),
          action: {
            button: clamp(message.button ?? 'Options', 20),
            sections: [
              {
                title: 'Options',
                rows: opts.map((opt) => ({
                  id: clamp(opt.key, 200),
                  title: clamp(opt.label.trim() || opt.key, 24),
                  ...(opt.description ? { description: clamp(opt.description, 72) } : {}),
                })),
              },
            ],
          },
        },
        ...(message.replyTo ? { context: { message_id: message.replyTo } } : {}),
      };
    }
    // >10 options -> numbered plain text
    const numbered = opts.map((opt, i) => `${i + 1}. ${opt.label}`).join('\n');
    return {
      ...base,
      type: 'text',
      text: { preview_url: false, body: `${message.text}\n\n${numbered}` },
      ...(message.replyTo ? { context: { message_id: message.replyTo } } : {}),
    };
  }

  if (message.kind === 'template') {
    const paramValues = Array.isArray(message.values)
      ? message.values
      : message.values !== undefined
        ? Object.values(message.values)
        : [];
    const components = paramValues.length > 0
      ? [{ type: 'body', parameters: paramValues.map((val) => ({ type: 'text', text: String(val) })) }]
      : undefined;
    return {
      ...base,
      type: 'template',
      template: {
        name: message.name,
        language: { code: message.language },
        ...(components === undefined ? {} : { components }),
      },
    };
  }

  if (message.kind === 'location') {
    return {
      ...base,
      type: 'location',
      location: {
        latitude: message.lat,
        longitude: message.lng,
        ...(message.name ? { name: message.name } : {}),
        ...(message.address ? { address: message.address } : {}),
      },
    };
  }

  // Contact card
  return {
    ...base,
    type: 'contacts',
    contacts: [
      {
        name: { formatted_name: message.name, first_name: message.name },
        ...(message.phone ? { phones: [{ phone: message.phone, type: 'CELL' }] } : {}),
      },
    ],
  };
};

export interface TemplateListFilter {
  name?: string;
  status?: string;
  category?: string;
  language?: string;
  limit?: number;
}

export interface GraphClient {
  sendMessage(config: WhatsAppConnectorConfig, to: PlatformAddress, message: OutboundMessage): Promise<{ externalId: string; payload: Record<string, unknown> }>;
  sendRawMessage(config: WhatsAppConnectorConfig, payload: Record<string, unknown>): Promise<{ externalId: string; payload: Record<string, unknown> }>;
  react(config: WhatsAppConnectorConfig, to: PlatformAddress, targetExternalId: string, emoji: string): Promise<void>;
  markRead(config: WhatsAppConnectorConfig, messageId: string, typing?: boolean): Promise<void>;
  getMediaUrl(config: WhatsAppConnectorConfig, mediaId: string): Promise<Record<string, unknown>>;
  downloadMedia(config: WhatsAppConnectorConfig, mediaId: string): Promise<{ bytes: Uint8Array; mime: string }>;
  uploadMedia(config: WhatsAppConnectorConfig, bytes: Uint8Array, mime: string, filename?: string): Promise<{ id: string }>;
  getProfile(config: WhatsAppConnectorConfig, phoneNumberId?: string): Promise<Record<string, unknown>>;
  updateProfile(config: WhatsAppConnectorConfig, patch: Record<string, unknown>, phoneNumberId?: string): Promise<Record<string, unknown>>;
  setProfilePicture(config: WhatsAppConnectorConfig, mediaHandle: string, phoneNumberId?: string): Promise<Record<string, unknown>>;
  listTemplates(config: WhatsAppConnectorConfig, filter?: TemplateListFilter): Promise<Record<string, unknown>[]>;
  createTemplate(config: WhatsAppConnectorConfig, body: Record<string, unknown>): Promise<Record<string, unknown>>;
  editTemplate(config: WhatsAppConnectorConfig, templateId: string, body: Record<string, unknown>): Promise<Record<string, unknown>>;
  deleteTemplate(config: WhatsAppConnectorConfig, name: string, hsmId?: string): Promise<Record<string, unknown>>;
  listPhoneNumbers(config: WhatsAppConnectorConfig, wabaId?: string): Promise<Record<string, unknown>[]>;
  getPhoneNumber(config: WhatsAppConnectorConfig, phoneNumberId?: string): Promise<Record<string, unknown>>;
  createGroup(config: WhatsAppConnectorConfig, subject: string, description?: string): Promise<Record<string, unknown>>;
  getGroupInviteLink(config: WhatsAppConnectorConfig, groupId: string): Promise<{ inviteLink: string }>;
}

export function createGraphClient(fetchImpl: FetchLike = fetch): GraphClient {
  const requestJson = async (
    config: WhatsAppConnectorConfig,
    path: string,
    init: RequestInit = {},
  ): Promise<Record<string, unknown>> => {
    const version = config.graphVersion || 'v25.0';
    const url = `${GRAPH_BASE}/${version}/${path.replace(/^\/+/, '')}`;
    const headers: Record<string, string> = {
      authorization: `Bearer ${config.token}`,
      ...(init.body !== undefined && typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    };
    const response = await fetchImpl(url, { ...init, headers });
    const text = await response.text();
    let body: Record<string, unknown> = {};
    try { body = text === '' ? {} : JSON.parse(text) as Record<string, unknown>; }
    catch { body = { raw: text }; }
    if (!response.ok) {
      const errObj = typeof body['error'] === 'object' && body['error'] !== null ? body['error'] as Record<string, unknown> : undefined;
      const msg = typeof errObj?.['message'] === 'string' ? errObj['message'] : `Meta Graph API ${response.status}: ${text.slice(0, 200)}`;
      throw new Error(msg);
    }
    return body;
  };

  const sendRawMessage = async (
    config: WhatsAppConnectorConfig,
    payload: Record<string, unknown>,
  ): Promise<{ externalId: string; payload: Record<string, unknown> }> => {
    if (config.simulate) {
      return { externalId: `wamid.sim.${randomUUID()}`, payload };
    }
    const res = await requestJson(config, `${config.phoneNumberId}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const messages = Array.isArray(res['messages']) ? res['messages'] as Record<string, unknown>[] : [];
    const externalId = typeof messages[0]?.['id'] === 'string' ? messages[0]['id'] : `wamid.${randomUUID()}`;
    return { externalId, payload };
  };

  return {
    sendMessage: async (config, to, message) => await sendRawMessage(config, buildMetaMessagePayload(to, message)),
    sendRawMessage,

    react: async (config, to, targetExternalId, emoji) => {
      if (config.simulate) return;
      const payload = {
        messaging_product: 'whatsapp',
        recipient_type: to.isGroup ? 'group' : 'individual',
        to: to.phone ?? to.chatId,
        type: 'reaction',
        reaction: { message_id: targetExternalId, emoji },
      };
      await requestJson(config, `${config.phoneNumberId}/messages`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    markRead: async (config, messageId, typing) => {
      if (config.simulate) return;
      const payload: Record<string, unknown> = {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: messageId,
        ...(typing ? { typing_indicator: { type: 'text' } } : {}),
      };
      await requestJson(config, `${config.phoneNumberId}/messages`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    getMediaUrl: async (config, mediaId) => {
      if (config.simulate) {
        return {
          id: mediaId,
          url: `https://simulated.whatsapp.local/media/${encodeURIComponent(mediaId)}`,
          mime_type: 'application/octet-stream',
          file_size: 0,
          simulated: true,
        };
      }
      return await requestJson(config, mediaId, { method: 'GET' });
    },

    downloadMedia: async (config, mediaId) => {
      if (config.simulate) {
        return { bytes: new Uint8Array(), mime: 'application/octet-stream' };
      }
      const meta = await requestJson(config, mediaId, { method: 'GET' });
      const url = typeof meta['url'] === 'string' ? meta['url'] : '';
      if (url === '') throw new Error(`Meta Graph API returned no download URL for media ${mediaId}`);
      const res = await fetchImpl(url, { headers: { authorization: `Bearer ${config.token}` } });
      if (!res.ok) throw new Error(`Failed to download WhatsApp media ${mediaId}: HTTP ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      const mime = typeof meta['mime_type'] === 'string' ? meta['mime_type'] : (res.headers.get('content-type') ?? 'application/octet-stream');
      return { bytes: buf, mime };
    },

    uploadMedia: async (config, bytes, mime, filename) => {
      if (config.simulate) return { id: `media.sim.${randomUUID()}` };
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', mime);
      form.append('file', new Blob([bytes.slice()], { type: mime }), filename ?? 'file');
      const res = await requestJson(config, `${config.phoneNumberId}/media`, {
        method: 'POST',
        body: form,
      });
      const id = typeof res['id'] === 'string' ? res['id'] : '';
      if (id === '') throw new Error('Meta Graph API returned no media id on upload');
      return { id };
    },

    getProfile: async (config, phoneNumberId) => {
      const targetPhoneId = phoneNumberId && phoneNumberId.trim() !== '' ? phoneNumberId.trim() : config.phoneNumberId;
      if (config.simulate) {
        return { phoneNumberId: targetPhoneId, about: 'Simulated WhatsApp Business', description: 'Local test mode' };
      }
      const res = await requestJson(
        config,
        `${targetPhoneId}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites,vertical`,
        { method: 'GET' },
      );
      const data = Array.isArray(res['data']) ? res['data'] as Record<string, unknown>[] : [];
      return data[0] ?? res;
    },

    updateProfile: async (config, patch, phoneNumberId) => {
      const targetPhoneId = phoneNumberId && phoneNumberId.trim() !== '' ? phoneNumberId.trim() : config.phoneNumberId;
      if (config.simulate) return { success: true, simulated: true, phoneNumberId: targetPhoneId, ...patch };
      return await requestJson(config, `${targetPhoneId}/whatsapp_business_profile`, {
        method: 'POST',
        body: JSON.stringify({ messaging_product: 'whatsapp', ...patch }),
      });
    },

    setProfilePicture: async (config, mediaHandle, phoneNumberId) => {
      const targetPhoneId = phoneNumberId && phoneNumberId.trim() !== '' ? phoneNumberId.trim() : config.phoneNumberId;
      if (config.simulate) return { success: true, simulated: true, phoneNumberId: targetPhoneId, profile_picture_handle: mediaHandle };
      return await requestJson(config, `${targetPhoneId}/whatsapp_business_profile`, {
        method: 'POST',
        body: JSON.stringify({ messaging_product: 'whatsapp', profile_picture_handle: mediaHandle }),
      });
    },

    listTemplates: async (config, filter) => {
      if (config.simulate) {
        return [{ id: 'tpl.sim.1', name: 'hello_world', language: 'en_US', status: 'APPROVED', category: 'UTILITY' }];
      }
      if (!config.wabaId) throw new Error('wabaId is required on the WhatsApp connector to list message templates');
      const qs = new URLSearchParams();
      qs.set('limit', String(filter?.limit && filter.limit > 0 ? filter.limit : 100));
      if (filter?.name) qs.set('name', filter.name);
      if (filter?.status) qs.set('status', filter.status);
      if (filter?.category) qs.set('category', filter.category);
      if (filter?.language) qs.set('language', filter.language);
      const res = await requestJson(config, `${config.wabaId}/message_templates?${qs.toString()}`, { method: 'GET' });
      return Array.isArray(res['data']) ? res['data'] as Record<string, unknown>[] : [];
    },

    createTemplate: async (config, body) => {
      if (config.simulate) {
        return { id: `tpl.sim.${randomUUID().slice(0, 8)}`, status: 'PENDING', simulated: true, ...body };
      }
      if (!config.wabaId) throw new Error('wabaId is required on the WhatsApp connector to create a message template');
      return await requestJson(config, `${config.wabaId}/message_templates`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    editTemplate: async (config, templateId, body) => {
      if (config.simulate) {
        return { success: true, id: templateId, simulated: true, ...body };
      }
      return await requestJson(config, templateId, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    deleteTemplate: async (config, name, hsmId) => {
      if (config.simulate) {
        return { success: true, name, ...(hsmId ? { hsm_id: hsmId } : {}), simulated: true };
      }
      if (!config.wabaId) throw new Error('wabaId is required on the WhatsApp connector to delete a message template');
      const qs = new URLSearchParams({ name });
      if (hsmId) qs.set('hsm_id', hsmId);
      return await requestJson(config, `${config.wabaId}/message_templates?${qs.toString()}`, { method: 'DELETE' });
    },

    listPhoneNumbers: async (config, wabaId) => {
      const targetWabaId = wabaId && wabaId.trim() !== '' ? wabaId.trim() : config.wabaId;
      if (config.simulate) {
        return [{
          id: config.phoneNumberId,
          display_phone_number: '+1 555-0100',
          verified_name: 'Simulated WhatsApp Business',
          quality_rating: 'GREEN',
          status: 'CONNECTED',
        }];
      }
      if (!targetWabaId) throw new Error('wabaId is required on the WhatsApp connector (or pass waba_id) to list phone numbers');
      const res = await requestJson(config, `${targetWabaId}/phone_numbers`, { method: 'GET' });
      return Array.isArray(res['data']) ? res['data'] as Record<string, unknown>[] : [];
    },

    getPhoneNumber: async (config, phoneNumberId) => {
      const targetPhoneId = phoneNumberId && phoneNumberId.trim() !== '' ? phoneNumberId.trim() : config.phoneNumberId;
      if (config.simulate) {
        return {
          id: targetPhoneId,
          display_phone_number: '+1 555-0100',
          verified_name: 'Simulated WhatsApp Business',
          quality_rating: 'GREEN',
          status: 'CONNECTED',
          simulated: true,
        };
      }
      const fields = 'id,display_phone_number,verified_name,quality_rating,code_verification_status,name_status,messaging_limit_tier,status';
      return await requestJson(config, `${targetPhoneId}?fields=${fields}`, { method: 'GET' });
    },

    createGroup: async (config, subject, description) => {
      if (config.simulate) {
        return { id: `grp.sim.${randomUUID().slice(0, 8)}`, subject, invite_link: `https://chat.whatsapp.com/sim-${randomUUID().slice(0, 8)}` };
      }
      return await requestJson(config, `${config.phoneNumberId}/groups`, {
        method: 'POST',
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          subject,
          ...(description ? { description } : {}),
        }),
      });
    },

    getGroupInviteLink: async (config, groupId) => {
      if (config.simulate) {
        return { inviteLink: `https://chat.whatsapp.com/sim-${groupId}` };
      }
      const res = await requestJson(config, `${groupId}/invite_link`, { method: 'GET' });
      return { inviteLink: typeof res['invite_link'] === 'string' ? res['invite_link'] : '' };
    },
  };
}
