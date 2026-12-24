import { createHmac } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import {
  connectorsChannel, createHost, foldHostOptions, memoryConversations,
  memoryRecords, memorySessions, pluginHost, loggerOf, sdkVersion,
} from '@ahpd/sdk';
import type { Connector, LoaderContext } from '@ahpd/sdk';
import {
  apply as applyWhatsApp, buildMetaMessagePayload, createGraphClient,
  createWhatsAppAdapter, handleVerifyChallenge, parseMetaWebhook, verifyMetaSignature,
} from '../src/index.js';
import type { InboundEvent, WhatsAppConnectorConfig } from '../src/index.js';

const sign = (body: string, secret: string): string =>
  `sha256=${createHmac('sha256', secret).update(Buffer.from(body, 'utf8')).digest('hex')}`;

const sampleConfig = (over: Partial<WhatsAppConnectorConfig> = {}): WhatsAppConnectorConfig => ({
  id: 'support-br',
  owner: 'team:support',
  phoneNumberId: '1001001',
  wabaId: '9009009',
  graphVersion: 'v25.0',
  token: 'tok-test',
  appSecret: 'sec-test',
  verifyToken: 'verify-me',
  responder: 'flow://support-welcome',
  allowPersons: true,
  simulate: true,
  ...over,
});

it('verifies Meta webhook GET challenges timing-safely', async () => {
  const cfg = sampleConfig();
  const ok = handleVerifyChallenge(new URL('https://host/plugins/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345'), [cfg]);
  expect(ok.status).toBe(200);
  expect(await ok.text()).toBe('12345');

  const bad = handleVerifyChallenge(new URL('https://host/plugins/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345'), [cfg]);
  expect(bad.status).toBe(403);

  const missing = handleVerifyChallenge(new URL('https://host/plugins/whatsapp?hub.mode=subscribe'), [cfg]);
  expect(missing.status).toBe(400);
});

it('fails closed on X-Hub-Signature-256 HMAC verification', () => {
  const raw = Buffer.from('{"entry":[]}', 'utf8');
  const valid = sign('{"entry":[]}', 'sec-test');
  expect(verifyMetaSignature(raw, valid, 'sec-test')).toBe(true);
  expect(verifyMetaSignature(raw, valid, 'other-secret')).toBe(false);
  expect(verifyMetaSignature(raw, null, 'sec-test')).toBe(false);
  expect(verifyMetaSignature(raw, valid, '')).toBe(false);
  expect(verifyMetaSignature(Buffer.from('{"entry":[1]}', 'utf8'), valid, 'sec-test')).toBe(false);
});

it('parses Meta webhooks BSUID-first across multiple numbers, choices, media, reactions, statuses and groups', () => {
  const cfg = sampleConfig();
  const payload = {
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '1001001' },
              contacts: [
                { user_id: 'BR.999000111', wa_id: '5511999990000', profile: { name: 'Maria Souza', username: 'mariasouza' } },
                { user_id: 'US.888777666', profile: { name: 'Alex HiddenPhone' } },
              ],
              messages: [
                { id: 'wamid.1', from: '5511999990000', from_user_id: 'BR.999000111', timestamp: '1700000000', type: 'text', text: { body: 'oi' } },
                { id: 'wamid.2', from_user_id: 'US.888777666', timestamp: '1700000005', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'billing', title: 'Segunda via' } } },
                { id: 'wamid.3', from_user_id: 'BR.999000111', timestamp: '1700000009', type: 'reaction', reaction: { message_id: 'wamid.1', emoji: '👍' } },
              ],
              statuses: [
                { id: 'wamid.out.1', status: 'read', timestamp: '1700000010' },
              ],
            },
          },
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'unknown-number' },
              messages: [],
            },
          },
          {
            field: 'group_participants_update',
            value: {
              metadata: { phone_number_id: '1001001' },
              group_id: 'grp-42',
              subject: 'Project Room',
              added_participants: [{ user_id: 'BR.999000111', name: 'Maria' }],
              timestamp: '1700000020',
            },
          },
        ],
      },
    ],
  };

  const parsed = parseMetaWebhook(payload, (id) => (id === cfg.phoneNumberId ? cfg : undefined));
  expect(parsed.problems).toEqual([expect.stringContaining('unknown-number')]);
  expect(parsed.events).toHaveLength(5);

  const m1 = parsed.events.find((e) => e.kind === 'message' && e.externalId === 'wamid.1') as Extract<InboundEvent, { kind: 'message' }>;
  expect(m1.senderId).toBe('BR.999000111');
  expect(m1.senderPhone).toBe('5511999990000');
  expect(m1.senderName).toBe('Maria Souza');
  expect(m1.senderUsername).toBe('mariasouza');

  const m2 = parsed.events.find((e) => e.kind === 'message' && e.externalId === 'wamid.2') as Extract<InboundEvent, { kind: 'message' }>;
  expect(m2.senderId).toBe('US.888777666');
  expect(m2.senderPhone).toBeUndefined();
  expect(m2.messageType).toBe('choice');
  expect(m2.choiceKey).toBe('billing');

  const react = parsed.events.find((e) => e.kind === 'reaction') as Extract<InboundEvent, { kind: 'reaction' }>;
  expect(react.emoji).toBe('👍');
  expect(react.targetExternalId).toBe('wamid.1');

  const st = parsed.events.find((e) => e.kind === 'status') as Extract<InboundEvent, { kind: 'status' }>;
  expect(st.status).toBe('read');

  const grp = parsed.events.find((e) => e.kind === 'group_update') as Extract<InboundEvent, { kind: 'group_update' }>;
  expect(grp.chatId).toBe('grp-42');
  expect(grp.added).toEqual([{ id: 'BR.999000111', name: 'Maria' }]);
});

it('builds Meta outbound payloads honoring 3-button, 10-row list, and >10 text limits', () => {
  const buttons = buildMetaMessagePayload({ chatId: 'BR.1' }, {
    kind: 'choices',
    text: 'Pick one',
    options: [
      { key: 'a', label: 'A very long button label exceeding twenty characters' },
      { key: 'b', label: 'Support' },
      { key: 'c', label: 'Human' },
    ],
  });
  expect(buttons['type']).toBe('interactive');
  const bAction = (buttons['interactive'] as { type: string; action: { buttons: { reply: { title: string } }[] } });
  expect(bAction.type).toBe('button');
  expect(bAction.action.buttons[0]?.reply.title.length).toBeLessThanOrEqual(20);

  const list = buildMetaMessagePayload({ chatId: 'BR.1' }, {
    kind: 'choices',
    text: 'Pick from list',
    options: Array.from({ length: 5 }, (_, i) => ({ key: `k${i}`, label: `Item ${i + 1}` })),
  });
  expect((list['interactive'] as { type: string }).type).toBe('list');

  const fallback = buildMetaMessagePayload({ chatId: 'BR.1' }, {
    kind: 'choices',
    text: 'Many items',
    options: Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, label: `Option ${i + 1}` })),
  });
  expect(fallback['type']).toBe('text');
  expect((fallback['text'] as { body: string }).body).toContain('12. Option 12');

  const tpl = buildMetaMessagePayload({ chatId: 'BR.1', phone: '5511999990000' }, {
    kind: 'template',
    name: 'invoice_open',
    language: 'pt_BR',
    values: ['Maria', 'R$ 99,00'],
  });
  expect(tpl['type']).toBe('template');
  expect(tpl['to']).toBe('5511999990000');
});

it('exposes WhatsApp connector actions as sessionless /mcp tools and stores messages for read_messages', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-wa-mcp-'));
  const context: LoaderContext = { path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf(() => {}), say: () => {} };
  const records = memoryRecords();
  const waPlugin = pluginHost('whatsapp', context, {
    records: async () => records,
  });
  applyWhatsApp(waPlugin.host, {});

  const { options, problems } = foldHostOptions({
    path: dir,
    agents: [],
    sessions: memorySessions(),
    conversations: memoryConversations(),
    records,
  }, [waPlugin.contribution]);
  expect(problems).toEqual([]);

  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => options.adapters ?? {},
    vault: () => undefined,
    check: () => {},
    onProblem: () => {},
  });
  const host = createHost({
    ...options,
    connectors,
    // A channel the host serves itself names its server as the one that registered it.
    channels: { ...options.channels, 'x-ahpd-connectors': { ...connectors.channel, by: 'host' } },
  });

  // Create a simulated WhatsApp connector
  await connectors.methods['x-ahpd/connectors/put']!.handle({
    id: 'support-br',
    adapter: 'whatsapp',
    owner: 'host',
    config: { phoneNumberId: '1001001', simulate: true, appSecret: 'sec', verifyToken: 'vt' },
  }, undefined, 'test');

  // Verify `/mcp` sessionlessTools automatically includes WhatsApp actions!
  const mcpTools = host.sessionlessTools({ root: true });
  const names = mcpTools.map((t) => t.definition.name);
  expect(names).toContain('whatsapp_send_message');
  expect(names).toContain('whatsapp_send_file');
  expect(names).toContain('whatsapp_send_template');
  expect(names).toContain('whatsapp_send_interactive_buttons');
  expect(names).toContain('whatsapp_send_interactive_list');
  expect(names).toContain('whatsapp_send_interactive_cta_url');
  expect(names).toContain('whatsapp_send_location');
  expect(names).toContain('whatsapp_send_contact');
  expect(names).toContain('whatsapp_send_reaction');
  expect(names).toContain('whatsapp_mark_message_as_read');
  expect(names).toContain('whatsapp_read_messages');
  expect(names).toContain('whatsapp_upload_media');
  expect(names).toContain('whatsapp_get_media_url');
  expect(names).toContain('whatsapp_download_media');
  expect(names).toContain('whatsapp_list_message_templates');
  expect(names).toContain('whatsapp_create_message_template');
  expect(names).toContain('whatsapp_edit_message_template');
  expect(names).toContain('whatsapp_delete_message_template');
  expect(names).toContain('whatsapp_list_phone_numbers');
  expect(names).toContain('whatsapp_get_phone_number');
  expect(names).toContain('whatsapp_get_business_profile');
  expect(names).toContain('whatsapp_update_business_profile');
  expect(names).toContain('whatsapp_set_profile_picture');
  expect(names).toContain('whatsapp_create_group');
  expect(names).toContain('whatsapp_get_group_invite_link');
  expect(names).toContain('whatsapp_simulate_inbound');

  // Call `whatsapp_send_message` then `whatsapp_read_messages` through `/mcp` tools!
  const sendTool = mcpTools.find((t) => t.definition.name === 'whatsapp_send_message')!;
  const readTool = mcpTools.find((t) => t.definition.name === 'whatsapp_read_messages')!;
  const sent = JSON.parse(await sendTool.run!({ to: 'BR.12345', text: 'Hello from MCP!' })) as { ok: boolean; externalId: string };
  expect(sent.ok).toBe(true);
  expect(sent.externalId).toMatch(/^wamid\.sim\./);

  const read = JSON.parse(await readTool.run!({ chatId: 'BR.12345' })) as { count: number; messages: { text: string }[] };
  expect(read.count).toBe(1);
  expect(read.messages[0]?.text).toBe('Hello from MCP!');

  await host.close();
});

it('runs adapter actions cleanly with injectable Graph API fetch', async () => {
  const calls: { url: string; method?: string; body?: string }[] = [];
  const fakeFetch: typeof fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, ...(init?.method ? { method: init.method } : {}), ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
    if (u.endsWith('/media')) {
      return new Response(JSON.stringify({ id: 'media-up-1' }), { status: 200 });
    }
    if (u.endsWith('/media-123')) {
      return new Response(JSON.stringify({ id: 'media-123', url: 'https://cdn.example/m123', mime_type: 'image/png', file_size: 4 }), { status: 200 });
    }
    if (u === 'https://cdn.example/m123') {
      return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (u.includes('/message_templates') && init?.method === 'GET') {
      return new Response(JSON.stringify({ data: [{ id: 't1', name: 'welcome', status: 'APPROVED' }] }), { status: 200 });
    }
    if (u.includes('/phone_numbers')) {
      return new Response(JSON.stringify({ data: [{ id: '777', display_phone_number: '+55 11 99999-0000' }] }), { status: 200 });
    }
    if (u.includes('/whatsapp_business_profile') && init?.method === 'GET') {
      return new Response(JSON.stringify({ data: [{ about: 'Hi', vertical: 'PROF_SERVICES' }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.live.1' }], success: true, id: 'tpl-1' }), { status: 200 });
  };
  const connectors = new Map<string, WhatsAppConnectorConfig>();
  const stored: unknown[] = [];
  const adapter = createWhatsAppAdapter({
    defaultGraphVersion: 'v25.0',
    graph: createGraphClient(fakeFetch),
    connectors,
    storeMessage: async (m) => { stored.push(m); },
    readMessages: async () => [],
    emitInbound: async () => {},
  });
  const connector: Connector = {
    id: 'live-1',
    adapter: 'whatsapp',
    owner: 'host',
    config: { phoneNumberId: '777', wabaId: '888', token: 'tok', simulate: false },
  };
  adapter.open(connector);

  const res = await adapter.run!(connector, 'send_message', { to: 'BR.42', text: 'Live test' });
  expect(res).toMatchObject({ ok: true, externalId: 'wamid.live.1', simulated: false });
  expect(calls[0]?.url).toBe('https://graph.facebook.com/v25.0/777/messages');

  await adapter.run!(connector, 'send_interactive_buttons', {
    to: 'BR.42',
    body: 'Pick one',
    buttons: [{ id: 'a', title: 'Yes' }, { id: 'b', title: 'No' }],
  });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'interactive', interactive: { type: 'button' } });

  await adapter.run!(connector, 'send_interactive_list', {
    to: 'BR.42',
    body: 'Choose',
    button: 'Menu',
    sections: [{ title: 'Main', rows: [{ id: 'r1', title: 'Support' }] }],
  });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'interactive', interactive: { type: 'list' } });

  await adapter.run!(connector, 'send_interactive_cta_url', {
    to: 'BR.42',
    body: 'Visit us',
    display_text: 'Open site',
    url: 'https://example.com',
  });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'interactive', interactive: { type: 'cta_url' } });

  await adapter.run!(connector, 'send_location', { to: 'BR.42', latitude: -23.55, longitude: -46.63, name: 'SP' });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'location', location: { latitude: -23.55, longitude: -46.63, name: 'SP' } });

  await adapter.run!(connector, 'send_contact', { to: 'BR.42', formatted_name: 'Alice', phone: '+5511999990000' });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'contacts' });

  await adapter.run!(connector, 'send_reaction', { to: 'BR.42', messageId: 'wamid.1', emoji: '👍' });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ type: 'reaction', reaction: { message_id: 'wamid.1', emoji: '👍' } });

  await adapter.run!(connector, 'mark_message_as_read', { messageId: 'wamid.1', typing: true });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ status: 'read', message_id: 'wamid.1', typing_indicator: { type: 'text' } });

  const uploaded = await adapter.run!(connector, 'upload_media', { data: Buffer.from('hi').toString('base64'), mime: 'text/plain', filename: 'hi.txt' });
  expect(uploaded).toMatchObject({ id: 'media-up-1', mime: 'text/plain', size: 2 });

  const mediaUrl = await adapter.run!(connector, 'get_media_url', { mediaId: 'media-123' });
  expect(mediaUrl).toMatchObject({ url: 'https://cdn.example/m123' });

  const downloaded = await adapter.run!(connector, 'download_media', { mediaId: 'media-123' });
  expect(downloaded).toMatchObject({ mediaId: 'media-123', mime: 'image/png', size: 4, base64: Buffer.from([1, 2, 3, 4]).toString('base64') });

  const tpls = await adapter.run!(connector, 'list_message_templates', { status: 'APPROVED' });
  expect(tpls).toMatchObject({ count: 1 });
  expect(calls.at(-1)?.url).toContain('888/message_templates');
  expect(calls.at(-1)?.url).toContain('status=APPROVED');

  await adapter.run!(connector, 'create_message_template', {
    name: 'order_ready',
    language: 'pt_BR',
    category: 'UTILITY',
    components: [{ type: 'BODY', text: 'Pedido pronto!' }],
  });
  expect(calls.at(-1)?.url).toBe('https://graph.facebook.com/v25.0/888/message_templates');

  await adapter.run!(connector, 'edit_message_template', { templateId: 'tpl-1', category: 'UTILITY' });
  expect(calls.at(-1)?.url).toBe('https://graph.facebook.com/v25.0/tpl-1');

  await adapter.run!(connector, 'delete_message_template', { name: 'order_ready', hsm_id: 'tpl-1' });
  expect(calls.at(-1)?.method).toBe('DELETE');
  expect(calls.at(-1)?.url).toContain('name=order_ready');
  expect(calls.at(-1)?.url).toContain('hsm_id=tpl-1');

  const nums = await adapter.run!(connector, 'list_phone_numbers', {});
  expect(nums).toMatchObject({ count: 1 });

  await adapter.run!(connector, 'get_phone_number', {});
  expect(calls.at(-1)?.url).toContain('https://graph.facebook.com/v25.0/777?fields=');

  const prof = await adapter.run!(connector, 'get_business_profile', {});
  expect(prof).toMatchObject({ about: 'Hi', vertical: 'PROF_SERVICES' });

  await adapter.run!(connector, 'update_business_profile', { about: 'New', vertical: 'RETAIL', websites: ['https://example.com'] });
  expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({ messaging_product: 'whatsapp', about: 'New', vertical: 'RETAIL', websites: ['https://example.com'] });

  expect(stored).toHaveLength(6);
});

it('logs 401 webhook auth failures with incoming phone_number_id and updates the connector main view (last 10 alerts)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-wa-view-'));
  const records = memoryRecords();
  const warnings: string[] = [];
  const ctx: LoaderContext = {
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'test-host',
    configDir: dir,
    log: loggerOf((line: string) => { warnings.push(line); }),
    say: () => {},
    parseYaml: (s) => JSON.parse(s),
    stringifyYaml: (v) => JSON.stringify(v, null, 2),
  };
  const waPlugin = pluginHost('whatsapp', ctx, { records: async () => records });
  applyWhatsApp(waPlugin.host, {});

  const { options, routes, problems } = foldHostOptions({
    path: dir,
    agents: [],
    sessions: memorySessions(),
    conversations: memoryConversations(),
    records,
  }, [waPlugin.contribution]);
  expect(problems).toEqual([]);

  const viewProblems: string[] = [];
  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => options.adapters ?? {},
    vault: () => undefined,
    check: () => {},
    onProblem: (msg) => { viewProblems.push(msg); },
  });
  const host = createHost({
    ...options,
    connectors,
    // A channel the host serves itself names its server as the one that registered it.
    channels: { ...options.channels, 'x-ahpd-connectors': { ...connectors.channel, by: 'host' } },
  });

  await connectors.methods['x-ahpd/connectors/put']!.handle({
    id: 'wa-main',
    adapter: 'whatsapp',
    owner: 'host',
    config: { phoneNumberId: '108515311876103', appSecret: 'real-secret', verifyToken: 'vt-ok', simulate: false },
  }, undefined, 'test');

  const route = routes['whatsapp']!;
  const badBody = JSON.stringify({
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: '108515311876103', display_phone_number: '+55 67 99999-0000' },
          messages: [{ id: 'wamid.bad', from: '5511999990000', timestamp: '1700000000', type: 'text', text: { body: 'hi' } }],
        },
      }],
    }],
  });
  const res = await route(new Request('https://host/plugins/whatsapp', {
    method: 'POST',
    headers: { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64), 'content-type': 'application/json' },
    body: badBody,
  }));
  expect(res.status).toBe(401);
  expect(warnings.some((w) => w.includes('401') && w.includes('108515311876103'))).toBe(true);
  expect(viewProblems).toEqual([]);

  const conn = host.accept({ send: () => {}, request: async () => ({}), answered: () => {}, notify: () => {}, close: () => {} });
  await conn.handle({ method: 'initialize', params: { clientId: 'test', protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS], initialSubscriptions: [] } });
  const sub = await conn.handle({ method: 'subscribe', params: { channel: 'x-ahpd-connectors://' } }) as {
    snapshot?: { state?: { records?: { id: string; record?: { views?: { main?: { dataModel?: { lastStatus?: string; alerts?: { status: string; detail: string }[] } } } } }[] } };
  };
  const row = sub.snapshot?.state?.records?.find((r) => r.id === 'wa-main');
  expect(row?.record?.views?.main?.dataModel?.lastStatus).toBe('401 · Auth failed');
  expect(row?.record?.views?.main?.dataModel?.alerts?.[0]?.detail).toContain('108515311876103');
  conn.close();

  await host.close();
});
