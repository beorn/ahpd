import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import {
  connectorsChannel, createHost, foldHostOptions, holds, memoryConversations,
  memoryRecords, memorySessions, pluginHost, loggerOf, ROOT, sdkVersion,
} from '@ahpd/sdk';
import type { LoaderContext, Peer, Principal, Users } from '@ahpd/sdk';
import { apply as applyMessaging, CONVERSATIONS_CHANNEL, MESSAGES_CHANNEL } from '../src/index.js';
import { apply as applyWhatsApp } from '../../whatsapp/src/index.js';
import { apply as applyFlow } from '../../flow/src/index.js';

const WAIT_MS = 5_000;
const until = async (check: () => boolean | Promise<boolean>): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!await check()) {
    if (Date.now() > end) throw new Error('Timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 15));
  }
};

const sign = (body: string, secret: string): string =>
  `sha256=${createHmac('sha256', secret).update(Buffer.from(body, 'utf8')).digest('hex')}`;

/** Simple in-memory user directory with `ana` in `team:support` and `pedro` outside it. */
const testUsers = (): Users => {
  const people: Record<string, Principal> = {
    ana: {
      id: 'ana',
      roles: ['member'],
      memberships: ['support'],
      can: (grant) => holds(new Set(['session:read', 'session:write', 'chat:*', 'conversation:get', 'conversation:put']), grant),
    },
    pedro: {
      id: 'pedro',
      roles: ['member'],
      memberships: ['sales'],
      can: (grant) => holds(new Set(['session:read', 'session:write', 'chat:*', 'conversation:get']), grant),
    },
  };
  return {
    resource: { resource: 'https://test.local/ahp', authorization_servers: ['https://test.local'] },
    verify: async (token: string) => people[token],
    list: async () => [],
    grantsOfRoles: async () => [],
    grantsOfPerson: async () => undefined,
    add: async () => {},
    remove: async () => false,
    update: async () => false,
    roles: async () => [],
    addRole: async () => {},
    removeRole: async () => false,
    teams: async () => [{ id: 'support', title: 'Support' }, { id: 'sales', title: 'Sales' }],
    projects: async () => [],
    addTeam: async () => {},
    removeTeam: async () => false,
    addProject: async () => {},
    removeProject: async () => false,
  } as unknown as Users;
};

const signInClient = async (host: ReturnType<typeof createHost>, token: string) => {
  const peer: Peer = {
    send: () => {},
    request: async () => ({}),
    answered: () => {},
    notify: () => {},
    close: () => {},
  };
  const conn = host.accept(peer);
  await conn.handle({ method: 'initialize', params: { clientId: token, protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS], initialSubscriptions: [ROOT] } });
  await conn.handle({ method: 'authenticate', params: { channel: ROOT, resource: 'https://test.local/ahp', token } });
  return conn;
};

it('runs all 3 plugins end-to-end: signed WhatsApp webhook -> contact:<id> conversation -> @ahpd/flow buttons -> team access -> takeover -> 24h window rejection -> link code', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-e2e-3plugins-'));
  const flowsDir = join(dir, 'flows');
  mkdirSync(flowsDir, { recursive: true });
  writeFileSync(join(flowsDir, 'support-welcome.json'), JSON.stringify({
    id: 'support-welcome',
    title: 'Support Welcome',
    entry: 'menu',
    nodes: {
      menu: {
        type: 'ask',
        text: 'Oi {{contact.name}}! Como podemos ajudar?',
        options: [
          { key: 'billing', label: 'Segunda via', next: 'billing_reply' },
          { key: 'human', label: 'Falar com alguem', next: 'to_team' },
        ],
      },
      billing_reply: {
        type: 'say',
        text: 'Certo {{contact.name}}, vamos consultar sua segunda via.',
        next: 'done',
      },
      to_team: {
        type: 'handoff',
        team: 'team:support',
        say: 'Um atendente vai continuar por aqui.',
      },
      done: { type: 'end' },
    },
  }), 'utf8');

  const records = memoryRecords();
  const conversations = memoryConversations();
  const sessions = memorySessions();
  const outboundPayloads: { url: string; body: Record<string, unknown> }[] = [];
  const fakeFetch: typeof fetch = async (url, init) => {
    if (String(url).endsWith('/messages')) {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
      outboundPayloads.push({ url: String(url), body });
      return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${outboundPayloads.length}` }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: [{}] }), { status: 200 });
  };

  const ctxFor = (): LoaderContext => ({
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'softov.dev',
    configDir: dir,
    log: loggerOf(() => {}),
    say: () => {},
    parseYaml: (s) => JSON.parse(s),
    stringifyYaml: (v) => JSON.stringify(v, null, 2),
  });

  // Intentionally load `@ahpd/messaging` BEFORE `@ahpd/whatsapp` to prove SDK `contribute`/`contributions` is load-order independent!
  const msgPlugin = pluginHost('messaging', ctxFor(), {
    grants: ['session:create', 'session:read', 'session:write', 'session:state', 'chat:create', 'chat:turns', 'chat:send'],
    records: async () => records,
    personKey: async (person) => (person === 'user:ana' ? 'ana' : undefined),
  });
  const waPlugin = pluginHost('whatsapp', ctxFor(), {
    records: async () => records,
  });
  const flowPlugin = pluginHost('flow', ctxFor(), {
    grants: ['session:create', 'session:read', 'session:write', 'chat:send'],
    records: async () => records,
  });

  applyMessaging(msgPlugin.host, {});
  applyWhatsApp(waPlugin.host, { fetch: fakeFetch });
  applyFlow(flowPlugin.host, {});

  const { options, routes, problems } = foldHostOptions({
    path: dir,
    agents: [],
    sessions,
    conversations,
    records,
    users: testUsers(),
  }, [msgPlugin.contribution, waPlugin.contribution, flowPlugin.contribution]);

  expect(problems).toEqual([]);
  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => options.adapters ?? {},
    vault: () => undefined,
    check: () => {},
    onProblem: () => {},
  });
  const host = createHost({ ...options, connectors });
  msgPlugin.contribution.connects.host = host;
  waPlugin.contribution.connects.host = host;
  flowPlugin.contribution.connects.host = host;

  // Create the WhatsApp Business connector owned by `team:support`, with responder `flow://support-welcome`
  await connectors.methods['x-ahpd/connectors/put']!.handle({
    id: 'support-br',
    adapter: 'whatsapp',
    owner: 'team:support',
    config: {
      phoneNumberId: '1001001',
      wabaId: '9009009',
      token: 'tok-live',
      appSecret: 'my-app-secret',
      verifyToken: 'my-verify-token',
      responder: 'flow://support-welcome',
      simulate: false,
    },
  }, undefined, 'test');

  // Allow microtask boot of `@ahpd/messaging` platforms
  await new Promise((r) => setTimeout(r, 30));

  const waRoute = routes['whatsapp']!;
  expect(waRoute).toBeDefined();

  // 1. Inbound signed Meta webhook: Maria writes "oi" (BSUID-first!)
  const body1 = JSON.stringify({
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: '1001001' },
          contacts: [{ user_id: 'BR.maria.01', wa_id: '5511999990000', profile: { name: 'Maria Souza' } }],
          messages: [{ id: 'wamid.in.1', from: '5511999990000', from_user_id: 'BR.maria.01', timestamp: '1700000000', type: 'text', text: { body: 'oi' } }],
        },
      }],
    }],
  });
  const res1 = await waRoute(new Request('https://host/plugins/whatsapp', {
    method: 'POST',
    headers: { 'x-hub-signature-256': sign(body1, 'my-app-secret'), 'content-type': 'application/json' },
    body: body1,
  }));
  expect(res1.status).toBe(200);

  // Flow automatically answers with native WhatsApp interactive reply buttons!
  await until(() => outboundPayloads.length >= 1);
  expect(outboundPayloads[0]?.body['type']).toBe('interactive');
  expect((outboundPayloads[0]?.body['interactive'] as { type: string; body: { text: string } }).type).toBe('button');
  expect((outboundPayloads[0]?.body['interactive'] as { body: { text: string } }).body.text).toContain('Oi Maria Souza!');

  // Verify NO backing AHP `conversation` session is created for bridged messaging conversations!
  expect(await conversations.list()).toHaveLength(0);

  // 2. Team access check: `ana` (team:support) sees the conversation & messages; `pedro` (team:sales) does not!
  const anaConn = await signInClient(host, 'ana');
  const pedroConn = await signInClient(host, 'pedro');

  const inbox = await anaConn.handle({ method: 'subscribe', params: { channel: `${CONVERSATIONS_CHANNEL}://` } }) as {
    snapshot?: { state: { records: { id: string; kind: string; operations: string[]; record: { mode: string; title: string; conversationUri: string; sessionUri: string } }[] } };
  };
  expect(inbox.snapshot?.state.records).toHaveLength(1);
  const convListId = inbox.snapshot!.state.records[0]!.id;
  expect(inbox.snapshot?.state.records[0]?.record).toMatchObject({
    title: 'Maria Souza',
    mode: 'flow',
    conversationUri: `conversation://${convListId}`,
    sessionUri: '',
  });

  const pedroInbox = await pedroConn.handle({ method: 'subscribe', params: { channel: `${CONVERSATIONS_CHANNEL}://` } }) as {
    snapshot?: { state: { records: unknown[] } };
  };
  expect(pedroInbox.snapshot?.state.records).toHaveLength(0);

  const pedroThread = await pedroConn.handle({ method: 'subscribe', params: { channel: `${MESSAGES_CHANNEL}://${convListId}` } }) as {
    snapshot?: { state: { conversation: unknown; messages: unknown[] } };
  };
  expect(pedroThread.snapshot?.state.conversation).toBeNull();
  expect(pedroThread.snapshot?.state.messages).toHaveLength(0);

  // Check flat thread channel `x-ahpd-messages://<convId>` and message actions (favorite + react)
  const thread = await anaConn.handle({ method: 'subscribe', params: { channel: `${MESSAGES_CHANNEL}://${convListId}` } }) as {
    snapshot?: { state: { conversation: { id: string; title: string }; messages: { id: string; text: string; favorites: string[]; actions: string[] }[]; messageActions: { id: string }[] } };
  };
  expect(thread.snapshot?.state.conversation.title).toBe('Maria Souza');
  expect(thread.snapshot?.state.messageActions.some((a) => a.id === 'conversation/favorite')).toBe(true);
  const firstMsgId = thread.snapshot!.state.messages[0]!.id;
  const favRes = await anaConn.handle({
    method: 'x-ahpd/messaging/messageAction',
    params: { conversation: convListId, messageId: firstMsgId, action: 'conversation/favorite' },
  }) as { message: { favorites: string[] } };
  expect(favRes.message.favorites).toContain('user:ana');

  // 3. Maria taps button `billing` (`button_reply`) -> flow advances and replies!
  const body2 = JSON.stringify({
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: '1001001' },
          messages: [{
            id: 'wamid.in.2',
            from_user_id: 'BR.maria.01',
            timestamp: '1700000010',
            type: 'interactive',
            interactive: { type: 'button_reply', button_reply: { id: 'billing', title: 'Segunda via' } },
          }],
        },
      }],
    }],
  });
  await waRoute(new Request('https://host/plugins/whatsapp', {
    method: 'POST',
    headers: { 'x-hub-signature-256': sign(body2, 'my-app-secret'), 'content-type': 'application/json' },
    body: body2,
  }));
  await until(() => outboundPayloads.length >= 2);
  expect((outboundPayloads[1]?.body['text'] as { body: string }).body).toContain('segunda via');

  // 4. Implicit Takeover: Ana replies via `x-ahpd/messaging/send` -> claims takeover, delivers to WhatsApp!
  await anaConn.handle({
    method: 'x-ahpd/messaging/send',
    params: { conversation: convListId, text: 'Oi Maria, sou a Ana!' },
  });
  await until(() => outboundPayloads.length >= 3);
  expect((outboundPayloads[2]?.body['text'] as { body: string }).body).toBe('Oi Maria, sou a Ana!');
  const convCol = await records.collection('messaging-conversations');
  const afterTakeover = (await convCol.get(convListId))?.['data'] as { mode: string; assignee?: string } | undefined;
  expect(afterTakeover?.mode).toBe('person');
  expect(afterTakeover?.assignee).toBe('user:ana');

  // 5. 24-hour window guard: expire `windowUntil` and verify Ana's free-form message is rejected!
  const storedConv = (await convCol.get(convListId))!['data'] as Record<string, unknown>;
  await convCol.put({ id: convListId, data: { ...storedConv, windowUntil: '2020-01-01T00:00:00.000Z' } });

  const countBeforeExpired = outboundPayloads.length;
  await expect(anaConn.handle({
    method: 'x-ahpd/messaging/send',
    params: { conversation: convListId, text: 'Late free-form reply' },
  })).rejects.toThrow(/window/i);
  expect(outboundPayloads.length).toBe(countBeforeExpired);

  // Template send IS allowed outside the 24h window!
  await anaConn.handle({
    method: 'x-ahpd/messaging/send-template',
    params: { conversation: convListId, name: 'invoice_followup', language: 'pt_BR', values: ['Maria'] },
  });
  expect(outboundPayloads.length).toBe(countBeforeExpired + 1);
  expect(outboundPayloads.at(-1)?.body['type']).toBe('template');

  // 6. Account linking: Ana issues a 6-digit code and sends `link <code>` from WhatsApp
  const issued = await anaConn.handle({ method: 'x-ahpd/messaging/link', params: { connectorId: 'support-br' } }) as { code: string };
  expect(issued.code).toMatch(/^\d{6}$/);
  const linkBody = JSON.stringify({
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: '1001001' },
          messages: [{ id: 'wamid.link.1', from_user_id: 'BR.ana.staff', timestamp: '1700000100', type: 'text', text: { body: `link ${issued.code}` } }],
        },
      }],
    }],
  });
  await waRoute(new Request('https://host/plugins/whatsapp', {
    method: 'POST',
    headers: { 'x-hub-signature-256': sign(linkBody, 'my-app-secret'), 'content-type': 'application/json' },
    body: linkBody,
  }));
  await until(() => outboundPayloads.some((p) => (p.body['text'] as { body?: string } | undefined)?.body?.includes('Linked to user:ana')));

  anaConn.close();
  pedroConn.close();
  await host.close();
});

it('preserves message order when a slow inbound media download races with a following text message', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-e2e-order-'));
  const records = memoryRecords();
  const conversations = memoryConversations();
  const sessions = memorySessions();
  const fakeFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/media-slow-1')) {
      await new Promise((r) => setTimeout(r, 120));
      return new Response(JSON.stringify({ url: 'https://cdn.example/photo.jpg', mime_type: 'image/jpeg' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url === 'https://cdn.example/photo.jpg') {
      await new Promise((r) => setTimeout(r, 80));
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    }
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.out.1' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const ctxFor = (): LoaderContext => ({
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'order-host',
    configDir: dir,
    log: loggerOf(() => {}),
    say: () => {},
    parseYaml: (s) => JSON.parse(s),
    stringifyYaml: (v) => JSON.stringify(v, null, 2),
  });

  const msgPlugin = pluginHost('messaging', ctxFor(), {
    grants: ['session:create', 'session:read', 'session:write', 'session:state', 'chat:create', 'chat:turns', 'chat:send'],
    records: async () => records,
  });
  const waPlugin = pluginHost('whatsapp', ctxFor(), {
    records: async () => records,
  });
  applyMessaging(msgPlugin.host, {});
  applyWhatsApp(waPlugin.host, { fetch: fakeFetch });

  const { options, routes, problems } = foldHostOptions({
    path: dir,
    agents: [],
    sessions,
    conversations,
    records,
    users: testUsers(),
  }, [msgPlugin.contribution, waPlugin.contribution]);
  expect(problems).toEqual([]);

  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => options.adapters ?? {},
    vault: () => undefined,
    check: () => {},
    onProblem: () => {},
  });
  const host = createHost({ ...options, connectors });
  msgPlugin.contribution.connects.host = host;
  waPlugin.contribution.connects.host = host;

  await connectors.methods['x-ahpd/connectors/put']!.handle({
    id: 'wa-order',
    adapter: 'whatsapp',
    owner: 'team:support',
    config: {
      phoneNumberId: '2002002',
      wabaId: '9009009',
      token: 'tok',
      appSecret: 'sec',
      verifyToken: 'vt',
      simulate: false,
    },
  }, undefined, 'test');
  await new Promise((r) => setTimeout(r, 30));

  const waRoute = routes['whatsapp']!;
  expect(waRoute).toBeDefined();
  const anaConn = await signInClient(host, 'ana');

  const photoBody = JSON.stringify({
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: '2002002' },
          contacts: [{ wa_id: '5511888888888', profile: { name: 'Softov' } }],
          messages: [{
            id: 'wamid.photo.1',
            from: '5511888888888',
            timestamp: '1700000200',
            type: 'image',
            image: { id: 'media-slow-1', mime_type: 'image/jpeg', caption: 'Foto 01' },
          }],
        },
      }],
    }],
  });
  const textBody = JSON.stringify({
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: '2002002' },
          contacts: [{ wa_id: '5511888888888', profile: { name: 'Softov' } }],
          messages: [{
            id: 'wamid.text.2',
            from: '5511888888888',
            timestamp: '1700000201',
            type: 'text',
            text: { body: 'Mensagem' },
          }],
        },
      }],
    }],
  });

  // Fire both webhooks concurrently (text arrives 20ms after photo while photo is still downloading media)
  const p1 = waRoute(new Request('https://host/plugins/whatsapp', {
    method: 'POST',
    headers: { 'x-hub-signature-256': sign(photoBody, 'sec'), 'content-type': 'application/json' },
    body: photoBody,
  }));
  await new Promise((r) => setTimeout(r, 20));
  const p2 = waRoute(new Request('https://host/plugins/whatsapp', {
    method: 'POST',
    headers: { 'x-hub-signature-256': sign(textBody, 'sec'), 'content-type': 'application/json' },
    body: textBody,
  }));
  await Promise.all([p1, p2]);

  const convSnap = await anaConn.handle({ method: 'subscribe', params: { channel: `${CONVERSATIONS_CHANNEL}://` } }) as {
    snapshot?: { state: { records: Array<{ id: string }> } };
  };
  expect(convSnap.snapshot?.state.records).toHaveLength(1);
  const convId = convSnap.snapshot!.state.records[0]!.id;
  const threadSnap = await anaConn.handle({ method: 'subscribe', params: { channel: `${MESSAGES_CHANNEL}://${convId}` } }) as {
    snapshot?: { state: { messages: Array<{ text: string; media?: { type: string; mime: string } }> } };
  };

  const messages = threadSnap.snapshot!.state.messages;
  expect(messages).toHaveLength(2);
  expect(messages[0]!.text).toBe('Foto 01');
  expect(messages[0]!.media?.type).toBe('image');
  expect(messages[1]!.text).toBe('Mensagem');

  anaConn.close();
  await host.close();
});

it('persists contact.* vars captured in a WhatsApp flow onto the Contact record and restarts cleanly on flow re-entry after handoff', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-flow-reentry-e2e-'));
  const flowsDir = join(dir, 'flows');
  mkdirSync(flowsDir, { recursive: true });
  writeFileSync(join(flowsDir, 'lead.json'), JSON.stringify({
    id: 'lead',
    title: 'Lead intake',
    entry: 'ask_email',
    nodes: {
      ask_email: {
        type: 'ask',
        text: 'Qual seu email?',
        capture: { match: 'email', var: 'contact.email' },
        next: 'ask_topic',
      },
      ask_topic: {
        type: 'ask',
        text: 'Email {{contact.email}} salvo! Escolha um assunto:',
        options: [{ key: 'sales', label: 'Vendas', next: 'done' }],
      },
      done: { type: 'say', text: 'Obrigado!', next: 'end' },
      end: { type: 'end' },
    },
  }));

  const outboundTexts: string[] = [];
  const fakeFetch: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    if (String(url).endsWith('/messages') && body['status'] !== 'read') {
      const text = typeof (body['text'] as { body?: string } | undefined)?.body === 'string'
        ? (body['text'] as { body: string }).body
        : typeof ((body['interactive'] as { body?: { text?: string } } | undefined)?.body?.text) === 'string'
          ? (body['interactive'] as { body: { text: string } }).body.text
          : '';
      if (text !== '') outboundTexts.push(text);
    }
    return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${outboundTexts.length}` }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const records = memoryRecords();
  const conversations = memoryConversations();
  const sessions = memorySessions();
  const users = testUsers();
  const ctxFor = (): LoaderContext => ({
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'softov.dev',
    configDir: dir,
    log: loggerOf(() => {}),
    say: () => {},
    parseYaml: (s) => JSON.parse(s),
    stringifyYaml: (v) => JSON.stringify(v, null, 2),
  });
  const msgPlugin = pluginHost('messaging', ctxFor(), {
    grants: ['session:create', 'session:read', 'session:write', 'session:state', 'chat:create', 'chat:turns', 'chat:send'],
    records: async () => records,
  });
  const waPlugin = pluginHost('whatsapp', ctxFor(), { records: async () => records });
  const flowPlugin = pluginHost('flow', ctxFor(), {
    grants: ['session:create', 'session:read', 'session:write', 'chat:send'],
    records: async () => records,
  });
  applyMessaging(msgPlugin.host, { defaultResponder: 'flow://lead' });
  applyWhatsApp(waPlugin.host, { fetch: fakeFetch });
  applyFlow(flowPlugin.host, {});

  const { options, routes, problems } = foldHostOptions(
    { path: dir, agents: [], records, conversations, sessions, users },
    [msgPlugin.contribution, waPlugin.contribution, flowPlugin.contribution],
  );
  expect(problems).toEqual([]);
  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => options.adapters ?? {},
    vault: () => undefined,
    check: () => {},
    onProblem: () => {},
  });
  const host = createHost({ ...options, connectors });
  msgPlugin.contribution.connects.host = host;
  waPlugin.contribution.connects.host = host;
  flowPlugin.contribution.connects.host = host;

  await connectors.methods['x-ahpd/connectors/put']!.handle({
    id: 'wa-lead',
    adapter: 'whatsapp',
    owner: 'team:support',
    config: {
      phoneNumberId: '3003003',
      wabaId: '9009009',
      token: 'tok',
      appSecret: 'sec',
      verifyToken: 'vt',
      responder: 'flow://lead',
      simulate: false,
    },
  }, undefined, 'test');
  await new Promise((r) => setTimeout(r, 30));

  const waRoute = routes['whatsapp']!;
  expect(waRoute).toBeDefined();
  const ana = await signInClient(host, 'ana');

  const sendInbound = async (id: string, text: string): Promise<void> => {
    const body = JSON.stringify({
      entry: [{
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: '3003003' },
            contacts: [{ wa_id: '5511777777777', profile: { name: 'Carlos' } }],
            messages: [{ id, from: '5511777777777', timestamp: '1700000300', type: 'text', text: { body: text } }],
          },
        }],
      }],
    });
    const res = await waRoute!(new Request('https://host/plugins/whatsapp', {
      method: 'POST',
      headers: { 'x-hub-signature-256': sign(body, 'sec'), 'content-type': 'application/json' },
      body,
    }));
    expect(res.status).toBe(200);
  };

  // 1. First inbound message starts flow -> asks for email
  await sendInbound('wamid.l1', 'Oi');
  await until(() => outboundTexts.length >= 1);
  expect(outboundTexts[0]).toBe('Qual seu email?');

  // 2. Contact replies with email -> flow persists contact.email onto Contact record and advances to ask_topic
  await sendInbound('wamid.l2', 'Carlos@Example.com');
  await until(() => outboundTexts.length >= 2);
  expect(outboundTexts[1]).toContain('carlos@example.com');

  const contactsCol = await records.collection('messaging-contacts');
  const storedContacts = await contactsCol.list();
  expect(storedContacts).toHaveLength(1);
  expect((storedContacts[0]!['data'] as { vars: Record<string, unknown> }).vars).toMatchObject({ email: 'carlos@example.com' });

  // 3. Human takes over mid-flow (while flow is paused on ask_topic), then releases back to flow://lead
  const convSnap = await ana.handle({ method: 'subscribe', params: { channel: `${CONVERSATIONS_CHANNEL}://` } }) as {
    snapshot?: { state: { records: Array<{ id: string }> } };
  };
  const convId = convSnap.snapshot!.state.records[0]!.id;
  await ana.handle({ method: 'x-ahpd/messaging/take', params: { conversation: convId } });
  // Small tick so responderChangedAt is strictly newer than the paused run's updatedAt
  await new Promise((r) => setTimeout(r, 15));
  await ana.handle({ method: 'x-ahpd/messaging/release', params: { conversation: convId, target: 'flow', responder: 'flow://lead' } });

  // 4. Contact speaks again -> flow MUST restart cleanly at entry (`ask_email`), NOT stay stuck on stale `ask_topic`!
  await sendInbound('wamid.l3', 'Voltei');
  await until(() => outboundTexts.length >= 3);
  expect(outboundTexts[2]).toBe('Qual seu email?');

  ana.close();
  await host.close();
});

it('dispatches bridged conversations to a contributed bot responder and routes bot.postTarget replies to WhatsApp', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-bot-slot-e2e-'));
  const records = memoryRecords();
  const conversations = memoryConversations();
  const sessions = memorySessions();
  const outboundTexts: string[] = [];
  const fakeFetch: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    if (String(url).endsWith('/messages') && body['status'] !== 'read') {
      const text = (body['text'] as { body?: string } | undefined)?.body;
      if (typeof text === 'string') outboundTexts.push(text);
    }
    return new Response(JSON.stringify({ messages: [{ id: `wamid.bot.${outboundTexts.length}` }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const ctxFor = (): LoaderContext => ({
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'softov.dev',
    configDir: dir,
    log: loggerOf(() => {}),
    say: () => {},
    parseYaml: (s) => JSON.parse(s),
    stringifyYaml: (v) => JSON.stringify(v, null, 2),
  });

  const receivedEvents: Array<{
    conversationUri: string;
    responderId: string;
    text: string;
    media?: { id: string; type: string; mime: string; filePath?: string };
  }> = [];
  const msgPlugin = pluginHost('messaging', ctxFor(), {
    grants: ['session:create', 'session:read', 'session:write', 'session:state', 'chat:create', 'chat:turns', 'chat:send'],
    records: async () => records,
  });
  const waPlugin = pluginHost('whatsapp', ctxFor(), { records: async () => records });
  const fakeBotPlugin = pluginHost('bot', ctxFor(), { records: async () => records });

  const mediaFetch: typeof fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/wa-audio-1')) {
      return new Response(JSON.stringify({ url: 'https://cdn.example/voice.ogg', mime_type: 'audio/ogg; codecs=opus' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (u === 'https://cdn.example/voice.ogg') {
      return new Response(new Uint8Array([0x4f, 0x67, 0x67, 0x53]), {
        status: 200,
        headers: { 'content-type': 'audio/ogg; codecs=opus' },
      });
    }
    return await fakeFetch(url, init);
  };

  applyMessaging(msgPlugin.host, {});
  applyWhatsApp(waPlugin.host, { fetch: mediaFetch });
  fakeBotPlugin.host.contribute('messaging.responder', {
    mode: 'bot',
    onMessage: async (ev: {
      conversationUri: string;
      responderId: string;
      message: { text: string; media?: { id: string; type: string; mime: string; filePath?: string } };
    }) => {
      receivedEvents.push({
        conversationUri: ev.conversationUri,
        responderId: ev.responderId,
        text: ev.message.text,
        ...(ev.message.media === undefined ? {} : { media: ev.message.media }),
      });
      if (ev.message.media !== undefined) return;
      // Simulate `@ahpd/bot`'s `post_message({ chat: conversationUri, text })` calling `bot.postTarget`
      const targets = fakeBotPlugin.host.contributions<{ prefix: string; post(target: string, slug: string, text: string): Promise<string | undefined> }>('bot.postTarget');
      const target = targets.find((one) => ev.conversationUri.startsWith(one.prefix));
      expect(target).toBeDefined();
      const err = await target!.post(ev.conversationUri, ev.responderId, `Bot ${ev.responderId} heard: ${ev.message.text}`);
      expect(err).toBeUndefined();
      // A different bot slug is refused!
      const refused = await target!.post(ev.conversationUri, 'other-bot', 'unauthorized');
      expect(refused).toContain('not currently assigned');
    },
  });

  const { options, routes, problems } = foldHostOptions(
    { path: dir, agents: [], records, conversations, sessions, users: testUsers() },
    [msgPlugin.contribution, waPlugin.contribution, fakeBotPlugin.contribution],
  );
  expect(problems).toEqual([]);
  const connectors = connectorsChannel({
    collection: await records.collection('connectors'),
    adapters: () => options.adapters ?? {},
    vault: () => undefined,
    check: () => {},
    onProblem: () => {},
  });
  const host = createHost({ ...options, connectors });
  msgPlugin.contribution.connects.host = host;
  waPlugin.contribution.connects.host = host;
  fakeBotPlugin.contribution.connects.host = host;

  await connectors.methods['x-ahpd/connectors/put']!.handle({
    id: 'wa-bot',
    adapter: 'whatsapp',
    owner: 'team:support',
    config: {
      phoneNumberId: '4004004',
      wabaId: '9009009',
      token: 'tok',
      appSecret: 'sec',
      verifyToken: 'vt',
      responder: 'bot://exo',
      simulate: false,
    },
  }, undefined, 'test');
  await new Promise((r) => setTimeout(r, 30));

  const body = JSON.stringify({
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: '4004004' },
          contacts: [{ wa_id: '5511666666666', profile: { name: 'Luiz' } }],
          messages: [{ id: 'wamid.b1', from: '5511666666666', timestamp: '1700000400', type: 'text', text: { body: 'Hey Exo' } }],
        },
      }],
    }],
  });
  const res = await routes['whatsapp']!(new Request('https://host/plugins/whatsapp', {
    method: 'POST',
    headers: { 'x-hub-signature-256': sign(body, 'sec'), 'content-type': 'application/json' },
    body,
  }));
  expect(res.status).toBe(200);

  await until(() => outboundTexts.length >= 1);
  expect(receivedEvents).toHaveLength(1);
  expect(receivedEvents[0]!.conversationUri).toMatch(/^conversation:\/\/conv-/);
  expect(receivedEvents[0]!.responderId).toBe('exo');
  expect(outboundTexts[0]).toBe('Bot exo heard: Hey Exo');
  expect(await conversations.list()).toHaveLength(0);

  // Send an inbound audio message and verify the bot responder receives its stored `.ogg` filePath
  const audioBody = JSON.stringify({
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: '4004004' },
          contacts: [{ wa_id: '5511666666666', profile: { name: 'Luiz' } }],
          messages: [{
            id: 'wamid.b2',
            from: '5511666666666',
            timestamp: '1700000405',
            type: 'audio',
            audio: { id: 'wa-audio-1', mime_type: 'audio/ogg; codecs=opus' },
          }],
        },
      }],
    }],
  });
  const resAudio = await routes['whatsapp']!(new Request('https://host/plugins/whatsapp', {
    method: 'POST',
    headers: { 'x-hub-signature-256': sign(audioBody, 'sec'), 'content-type': 'application/json' },
    body: audioBody,
  }));
  expect(resAudio.status).toBe(200);
  await until(() => receivedEvents.length >= 2);
  expect(receivedEvents[1]!.media?.type).toBe('audio');
  expect(receivedEvents[1]!.media?.mime).toContain('audio/ogg');
  expect(receivedEvents[1]!.media?.filePath).toMatch(/\.ogg$/);

  // Verify `bridged/remove` deletes the conversation and its messages cleanly
  const botAna = await signInClient(host, 'ana');
  const botInbox = await botAna.handle({ method: 'subscribe', params: { channel: `${CONVERSATIONS_CHANNEL}://` } }) as {
    snapshot?: { state: { records: Array<{ id: string; record: Record<string, unknown> }> } };
  };
  const botConvRow = botInbox.snapshot!.state.records[0]!;
  const bridgedKind = msgPlugin.contribution.kinds?.[`${CONVERSATIONS_CHANNEL} bridged`];
  expect(bridgedKind).toBeDefined();
  await bridgedKind!.invoke('remove', { id: botConvRow.id, record: botConvRow.record });
  const afterRemove = await botAna.handle({ method: 'subscribe', params: { channel: `${MESSAGES_CHANNEL}://${botConvRow.id}` } }) as {
    snapshot?: { state: { conversation: unknown; messages: unknown[] } };
  };
  expect(afterRemove.snapshot?.state.conversation).toBeNull();
  expect(afterRemove.snapshot?.state.messages).toHaveLength(0);
  botAna.close();

  await host.close();
});

it('wakes each flow or bot conversation once after a restart, with no message', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-wake-e2e-'));
  const records = memoryRecords();
  const fakeFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ messages: [{ id: 'wamid.wake.out' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  const ctxFor = (): LoaderContext => ({
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'softov.dev',
    configDir: dir,
    log: loggerOf(() => {}),
    say: () => {},
    parseYaml: (s) => JSON.parse(s),
    stringifyYaml: (v) => JSON.stringify(v, null, 2),
  });

  interface Seen { kind: 'message' | 'wake'; conversationId: string; text: string; recent: number }
  /** One daemon over `records`: messaging, WhatsApp, and a bot responder that records what it is given. */
  const daemon = async (seen: Seen[]) => {
    const msgPlugin = pluginHost('messaging', ctxFor(), {
      grants: ['session:create', 'session:read', 'session:write', 'session:state', 'chat:create', 'chat:turns', 'chat:send'],
      records: async () => records,
    });
    const waPlugin = pluginHost('whatsapp', ctxFor(), { records: async () => records });
    const botPlugin = pluginHost('bot', ctxFor(), { records: async () => records });
    applyMessaging(msgPlugin.host, {});
    applyWhatsApp(waPlugin.host, { fetch: fakeFetch });
    type Event = { conversationId: string; message: { text: string }; recentMessages: unknown[] };
    const record = (kind: Seen['kind']) => async (ev: Event) => {
      seen.push({ kind, conversationId: ev.conversationId, text: ev.message.text, recent: ev.recentMessages.length });
    };
    botPlugin.host.contribute('messaging.responder', { mode: 'bot', onMessage: record('message'), onWake: record('wake') });
    const { options, routes, problems } = foldHostOptions(
      { path: dir, agents: [], records, conversations: memoryConversations(), sessions: memorySessions(), users: testUsers() },
      [msgPlugin.contribution, waPlugin.contribution, botPlugin.contribution],
    );
    expect(problems).toEqual([]);
    const connectors = connectorsChannel({
      collection: await records.collection('connectors'),
      adapters: () => options.adapters ?? {},
      vault: () => undefined,
      check: () => {},
      onProblem: () => {},
    });
    const host = createHost({ ...options, connectors });
    for (const one of [msgPlugin, waPlugin, botPlugin]) one.contribution.connects.host = host;
    return { routes, connectors };
  };

  // The first daemon: a contact writes, and the conversation goes to the bot
  const before: Seen[] = [];
  const first = await daemon(before);
  await first.connectors.methods['x-ahpd/connectors/put']!.handle({
    id: 'wa-wake',
    adapter: 'whatsapp',
    owner: 'team:support',
    config: { phoneNumberId: '5005005', token: 'tok', appSecret: 'sec', verifyToken: 'vt', responder: 'bot://exo', simulate: false },
  }, undefined, 'test');
  await new Promise((r) => setTimeout(r, 30));
  // No conversation existed when the platforms started, so nothing woke
  expect(before).toEqual([]);
  const body = JSON.stringify({
    entry: [{
      changes: [{
        field: 'messages',
        value: {
          metadata: { phone_number_id: '5005005' },
          contacts: [{ wa_id: '5511555555555', profile: { name: 'Rita' } }],
          messages: [{ id: 'wamid.w1', from: '5511555555555', timestamp: '1700000500', type: 'text', text: { body: 'Oi' } }],
        },
      }],
    }],
  });
  const res = await first.routes['whatsapp']!(new Request('https://host/plugins/whatsapp', {
    method: 'POST',
    headers: { 'x-hub-signature-256': sign(body, 'sec'), 'content-type': 'application/json' },
    body,
  }));
  expect(res.status).toBe(200);
  await until(() => before.length >= 1);
  expect(before[0]).toMatchObject({ kind: 'message', text: 'Oi' });
  const conversationId = before[0]!.conversationId;

  // The second daemon over the same records stands for the restart: the bot is woken once, with no message
  const after: Seen[] = [];
  await daemon(after);
  await until(() => after.length >= 1);
  await new Promise((r) => setTimeout(r, 30));
  expect(after).toEqual([{ kind: 'wake', conversationId, text: '', recent: 0 }]);
});
