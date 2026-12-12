import { createServer } from 'node:http';
import { once } from 'node:events';
import { loggerOf } from '@ahpd/sdk';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseYaml, stringifyYaml } from '@cofold/yaml';
import { fileRecords } from '../../server/src/records.js';
import { createHost, ROOT } from '../../sdk/src/host.js';
import { foldHostOptions, pluginHost } from '../../sdk/src/plugins/plugins.js';
import { memoryRecords } from '../../sdk/src/resources/records.js';
import { fileResources } from '../../sdk/src/resources/resources.js';
import { memorySessions } from '../../sdk/src/sessions/sessions.js';
import { sdkVersion } from '../../sdk/src/version.js';
import { holds } from '../../sdk/src/access/users.js';
import { echo } from '../../../examples/echo/agent.js';
import { apply } from '../src/plugin.js';
import type { Agent } from '../../sdk/src/types/agent.js';
import type { Bag } from '../../sdk/src/types/common.js';
import type { HostOptions } from '../../sdk/src/types/host.js';
import type { LoaderContext } from '../../sdk/src/types/plugin.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import type { Grant, Principal, Users } from '../../sdk/src/types/users.js';
import { CONTRACTS } from './manifest.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * Agents as bots, through a host that has people in it.
 *
 * A bot belongs to a team, so the people of that team can read it, open its
 * talk and drive its Front. A person outside the team is refused, and stays
 * refused after the bot's agent is swapped, because the refusal is about the
 * talk and the record and not about which provider answers.
 *
 * The Front of a bot with `frontTools` gets its reply from a loopback server on
 * one authenticated turn. A provider change between turns keeps that Front, and
 * keeps its answers honest: an answer from before the change is not posted any
 * more, and neither a changed nor a repeated `post_message` gets a second one.
 */

let loose: string[] = [];
beforeEach(() => { loose = []; });
afterEach(() => {
  for (const dir of loose) clearFolder(dir);
  loose = [];
});

const RECORD = {
  resource: 'ahpd://users',
  resource_name: 'ahpd users',
  authorization_servers: ['https://example.test/users'],
  required: false,
};

/**
 * A directory whose tokens are decided by hand.
 *
 * `members` is what each person belongs to, which is what a talk owned by a
 * team and a record owned by one are both checked against.
 */
const directory = (tokens: Record<string, Grant[]>, members: Record<string, string[]> = {}): Users => ({
  resource: RECORD,
  verify: async (token) => {
    const held = tokens[token];
    if (held === undefined) return undefined;
    const belongs = members[token];
    const person: Principal = {
      id: token,
      roles: ['r'],
      can: (one) => holds(new Set<string>(held), one),
      ...(belongs === undefined ? {} : { memberships: belongs }),
    };
    return person;
  },
  list: async () => [],
  grantsOfRoles: async () => [],
  grantsOfPerson: async () => undefined,
  add: async () => {},
  roles: async () => [],
  addRole: async () => {},
  removeRole: async () => false,
  teams: async () => [],
  projects: async () => [],
  addTeam: async () => {},
  addProject: async () => {},
  removeTeam: async () => false,
  removeProject: async () => false,
  remove: async () => false,
  mint: async () => '',
});

const peer = (): Peer => ({
  send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
});

/**
 * A host with the bot plugin on it, folded in the way the loader folds it.
 *
 * The sessions and the record store are real and read live off the host, so the
 * plugin and the host hold the same ones. `extra` is the providers this host
 * serves besides `base`, which is how a bot's agent is swapped between turns.
 */
function made(
  tokens: Record<string, Grant[]>,
  members: Record<string, string[]>,
  over: Partial<HostOptions> = {},
  extra: Agent[] = [],
  pluginOptions: Bag = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-bot-front-'));
  loose.push(root);
  const bots = join(root, 'bots');
  const configDir = join(root, 'config');
  const context: LoaderContext = {
    path: root,
    paths: [root],
    version: sdkVersion(),
    hostName: 'test',
    configDir,
    hasUsers: true,
    log: loggerOf(() => {}),
    say: () => {},
    parseYaml,
    stringifyYaml,
  };
  const sessions = memorySessions();
  const records = fileRecords(configDir);
  const reported: string[] = [];
  const agents: Agent[] = [{ ...echo({ path: root, pace: 0 }), provider: 'base', displayName: 'Base' }, ...extra];
  const { host: plugin, contribution } = pluginHost('bot', context, {
    contracts: CONTRACTS,
    sessions: () => sessions,
    records: () => records,
    agents: () => agents,
    alert: (alert) => { reported.push(alert.text); },
    grants: [],
  });
  apply(plugin, { root: bots, ...pluginOptions });

  const base: HostOptions = {
    path: root,
    agents,
    resources: fileResources(),
    sessions,
    records,
    users: directory(tokens, members),
    ...over,
  };
  const { options } = foldHostOptions(base, [contribution]);
  const host = createHost(options);
  contribution.connects.host = host;
  return { plugin, host, bots, root, configDir, reported, sessions, records };
}

type Client = ReturnType<ReturnType<typeof createHost>['accept']>;

/** A client signed in as `token`, which is what the gate reads a grant off. */
async function as(host: ReturnType<typeof createHost>, token: string): Promise<Client> {
  const client = host.accept(peer());
  await client.handle({
    method: 'initialize',
    params: { clientId: token, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] },
  });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token } });
  return client;
}

/** The host's own key: signed in as nobody, answerable to no grant. */
async function door(host: ReturnType<typeof createHost>): Promise<Client> {
  const client = host.accept(peer(), undefined, true);
  await client.handle({
    method: 'initialize',
    params: { clientId: 'root', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] },
  });
  return client;
}

/** The result, or the refusal, whichever the host answered with. */
const call = async (client: Client, method: string, params: Bag) => client.handle({ method, params }).then(
  (result) => ({ result: result as Bag }),
  (error: { code: number; message: string; data?: unknown }) => error,
);

const write = (client: Client, uri: string, body: unknown, extra: Bag = {}) =>
  call(client, 'x-ahpd/bots/put', { id: uri.slice('bot://'.length), record: body, ...extra });

/** The result of an answer the test expects to be one, or the refusal it named. */
const got = (answer: Awaited<ReturnType<typeof call>>): Bag => {
  if (!('result' in answer)) throw new Error(`refused: ${answer.code} ${answer.message}`);
  return answer.result;
};

/** One bot's record as a client reads it. */
const record = async (client: Client, uri: string): Promise<Bag> => {
  const answer = got(await call(client, 'resourceRead', { uri }));
  expect(answer['encoding']).toBe('utf-8');
  return JSON.parse(String(answer['data'])) as Bag;
};

/** The instructions the fixture bot answers by: one post_message with the marker. */
const INSTRUCTIONS = 'Use the host post_message tool once to return the requested marker from the signed question. '
  + 'Supply only the marker as text. Plain assistant text is invisible to the user. Do not call any other tool.';

/** The bot, as a root writer makes it: owned by a team, answered by `luna-test` to start. */
const SAVED = {
  name: 'Luna test',
  body: 'smash',
  color: 'red',
  provider: 'luna-test',
  labels: [],
  owner: 'team:luna',
  instructions: INSTRUCTIONS,
};

/** The grants a member of the team holds to read and drive the talk. */
const MEMBER: Grant[] = ['session:read', 'chat:turns', 'chat:send'];

it('refuses a nonmember on the record, the talk and its Front, and stays refused after the agent changes', async () => {
  const started: string[] = [];
  const local = (provider: string): Agent => {
    const impl = echo({ path: tmpdir(), pace: 0 });
    return { ...impl, provider, displayName: provider, create(start) { started.push(provider); return impl.create(start); } };
  };
  const { host, bots, plugin } = made(
    { ana: MEMBER, bob: MEMBER, outside: MEMBER },
    { ana: ['luna'], bob: ['luna'] },
    {},
    [local('luna-test'), local('replacement')],
  );
  const root = await door(host);
  const name = 'bot://luna-check';
  got(await write(root, name, SAVED, { createOnly: true }));

  const [ana, bob] = await Promise.all(['ana', 'bob'].map((id) => as(host, id)));

  const refused: string[] = [];
  const outside = host.accept({
    ...peer(),
    notify(method, params: { rejectionReason?: string }) {
      if (method === 'action' && params.rejectionReason) refused.push(params.rejectionReason);
    },
  });
  await outside.handle({ method: 'initialize', params: { clientId: 'outside', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await outside.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token: 'outside' } });

  // A member reads the record; a nonmember is refused it.
  for (const client of [ana, bob]) expect(await record(client!, name)).toMatchObject({ provider: 'luna-test', owner: 'team:luna' });
  expect(await call(outside, 'resourceRead', { uri: name })).toMatchObject({ code: -32009 });

  const session = await plugin.startSession({ provider: 'bot-chat', owner: 'team:luna', config: { bot: 'luna-check' }, workingDirectory: join(bots, 'luna-check') });
  const state = async (client: Client, channel: string) =>
    (got(await call(client, 'subscribe', { channel })) as { snapshot: { state: Bag } }).snapshot.state;

  const front = String((await state(ana!, session)).defaultChat);
  expect((await state(bob!, session)).defaultChat).toBe(front);
  // A nonmember is refused the talk and its Front, and may not drive a turn in it.
  for (const channel of [session, front]) expect(await call(outside, 'subscribe', { channel })).toMatchObject({ code: -32009 });

  const post = (client: Client, turnId: string) => call(client, 'dispatchAction', {
    channel: front,
    action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: `proof-${turnId}`, origin: { kind: 'user' } } },
  });
  await post(outside, 'denied');
  expect(refused).toEqual([expect.stringContaining('session:others')]);

  const send = async (client: Client, id: string) => {
    got(await post(client, id));
    await vi.waitFor(async () => {
      for (const reader of [ana!, bob!]) {
        const chat = await state(reader, front);
        expect(chat.activeTurn).toBeUndefined();
        const last = (chat.turns as Bag[]).at(-1);
        expect(last?.id).toBe(id);
        expect(JSON.stringify(last?.responseParts)).toContain(`proof-${id}`);
      }
    }, { timeout: 6000 });
  };
  await send(ana!, 'one');
  await send(bob!, 'two');
  expect(started).toEqual(['luna-test']);

  // The bot's agent is swapped between turns: the same Front keeps the talk on
  // the current provider, and the nonmember is still refused everywhere.
  got(await write(root, name, { provider: 'replacement' }));
  expect(await call(outside, 'resourceRead', { uri: name })).toMatchObject({ code: -32009 });
  for (const channel of [session, front]) expect(await call(outside, 'subscribe', { channel })).toMatchObject({ code: -32009 });
  await send(bob!, 'three');
  expect(started).toEqual(['luna-test', 'replacement']);
  for (const reader of [ana!, bob!]) {
    expect((await state(reader, session)).defaultChat).toBe(front);
    expect(((await state(reader, front)).turns as Bag[]).map((t) => t.id)).toEqual(['one', 'two', 'three']);
  }
}, 30000);

it('posts only the current turn answer once, and refuses a stale, changed or repeated post across a provider change', async () => {
  const ops: [string, string, Bag][] = [];
  const deliveries = new Map<string, string>();
  const work: {
    provider: string;
    turnId: string;
    text: string;
    toolCallId: string;
    call: (text: string, toolCallId?: string) => Promise<string>;
    end: () => void;
  }[] = [];

  // The loopback Front server: a read answers the delivery's marker, a reply is
  // recorded. A credential names one delivery, as the host signed it.
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { method, params, id } = JSON.parse(body) as { method: string; params: Bag; id: unknown };
    const delivery = deliveries.get(req.headers.authorization ?? '');
    if (method !== 'initialize' && delivery === undefined) { res.writeHead(401).end(); return; }
    if (method === 'tools/call') ops.push([String(params['name']), delivery ?? '', (params['arguments'] ?? {}) as Bag]);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result: method === 'initialize' ? {} : { content: [{ type: 'text', text: `proof-${delivery}` }] } }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
    const started: string[] = [];
    const local = (provider: string): Agent => {
      const impl = echo({ path: tmpdir(), pace: 0 });
      return {
        ...impl,
        provider,
        displayName: provider,
        create(start) {
          started.push(provider);
          const backend = impl.create(start);
          let active: Bag | undefined;
          return {
            ...backend,
            chatState: () => ({ ...backend.chatState(), ...(active === undefined ? {} : { activeTurn: active }) }),
            sendMessage(turnId: string, text: string) {
              const toolCallId = `call-${turnId}`;
              const tool = start.tools?.find((one) => one.definition.name === 'post_message');
              const emit = (type: string, extra: Bag = {}) => start.emit('chat', { type: `chat/${type}`, turnId, ...extra });
              active = {
                id: turnId,
                message: { text },
                startedAt: new Date().toISOString(),
                responseParts: [{ kind: 'toolCall', toolCall: { toolCallId, toolName: 'post_message', displayName: 'post_message', status: 'running' } }],
              };
              emit('toolCallStart', { toolCallId, toolName: 'post_message', displayName: 'post_message' });
              emit('toolCallReady', { toolCallId, invocationMessage: 'reply', toolInput: JSON.stringify({ text }), confirmed: 'not-needed' });
              work.push({
                provider,
                turnId,
                text,
                toolCallId,
                call: (answer, called = toolCallId) => tool!.run({ text: answer }, { toolCallId: called }),
                end() {
                  emit('toolCallComplete', { toolCallId, result: { success: true, pastTenseMessage: 'posted', content: [] } });
                  active = undefined;
                  emit('turnComplete', { duration: 10 });
                },
              });
            },
          };
        },
      };
    };

    const { host, bots, plugin } = made(
      { ana: MEMBER, bob: MEMBER, outside: MEMBER },
      { ana: ['luna'], bob: ['luna'] },
      { mcpServers: { local: { type: 'http', url } } },
      [local('luna-test'), local('replacement')],
      { frontTools: { bot: 'luna-check', server: 'local', read: 'question', reply: 'answer' } },
    );
    const root = await door(host);
    const name = 'bot://luna-check';
    got(await write(root, name, SAVED, { createOnly: true }));

    const [ana, bob] = await Promise.all(['ana', 'bob'].map((id) => as(host, id)));
    const refused: string[] = [];
    const outside = host.accept({
      ...peer(),
      notify(method, params: { rejectionReason?: string }) {
        if (method === 'action' && params.rejectionReason) refused.push(params.rejectionReason);
      },
    });
    await outside.handle({ method: 'initialize', params: { clientId: 'outside', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
    await outside.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token: 'outside' } });

    for (const client of [ana, bob]) expect(await record(client!, name)).toMatchObject({ provider: 'luna-test', owner: 'team:luna' });
    expect(await call(outside, 'resourceRead', { uri: name })).toMatchObject({ code: -32009 });

    const session = await plugin.startSession({ provider: 'bot-chat', owner: 'team:luna', config: { bot: 'luna-check' }, workingDirectory: join(bots, 'luna-check') });
    const state = async (client: Client, channel: string) =>
      (got(await call(client, 'subscribe', { channel })) as { snapshot: { state: Bag } }).snapshot.state;
    const front = String((await state(ana!, session)).defaultChat);
    expect((await state(bob!, session)).defaultChat).toBe(front);
    for (const channel of [session, front]) expect(await call(outside, 'subscribe', { channel })).toMatchObject({ code: -32009 });

    const post = (client: Client, turnId: string) => call(client, 'dispatchAction', {
      channel: front,
      action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: `proof-${turnId}`, origin: { kind: 'user' } } },
    });
    await post(outside, 'denied');
    expect(refused).toEqual([expect.stringContaining('session:others')]);

    // Sign a credential naming one Front turn and delivery, as the host does.
    const admit = async (id: string) => {
      const token = `fixture.${Buffer.from(JSON.stringify({ chatId: front, turnId: id, deliveryId: id, exp: Date.now() / 1000 + 120 })).toString('base64url')}.fixture`;
      deliveries.set(`Bearer ${token}`, id);
      got(await call(root, 'authenticate', { channel: ROOT, resource: url, token, target: { kind: 'mcpServer', session, customizationId: 'bot-internal:/mcp/local#mcp=local' } }));
    };

    /** Drive one Front turn and take it up where the Back's tool call runs. */
    const open = async (client: Client, id: string) => {
      await admit(id);
      const count = work.length;
      got(await post(client, id));
      await vi.waitFor(async () => {
        const chat = await state(bob!, front);
        expect(work.length, JSON.stringify({ ops, last: (chat.turns as Bag[]).at(-1) })).toBe(count + 1);
      }, { timeout: 4000 });
      return work.at(-1)!;
    };

    const send = async (client: Client, id: string) => {
      const current = await open(client, id);
      expect(current.text).toContain(`proof-${id}`);
      expect(await current.call(`proof-${id}`)).toContain('Posted to the main chat');
      current.end();
      await vi.waitFor(async () => {
        for (const reader of [ana!, bob!]) {
          const chat = await state(reader, front);
          expect(chat.activeTurn).toBeUndefined();
          const last = (chat.turns as Bag[]).at(-1);
          expect(last?.id).toBe(id);
          expect(JSON.stringify(last?.responseParts)).toContain(`proof-${id}`);
        }
      }, { timeout: 6000 });
    };

    await send(ana!, 'one');
    await send(bob!, 'two');
    expect(started).toEqual(['luna-test']);

    // The agent is swapped between turns; the next message continues in the same
    // Front on the current provider.
    got(await write(root, name, { provider: 'replacement' }));

    // A nonmember stays refused after the swap.
    expect(await call(outside, 'resourceRead', { uri: name })).toMatchObject({ code: -32009 });
    for (const channel of [session, front]) expect(await call(outside, 'subscribe', { channel })).toMatchObject({ code: -32009 });

    const third = await open(bob!, 'three');
    expect(third.provider).toBe('replacement');
    expect(third.text).toContain('proof-three');

    // An answer from before the swap is not posted any more.
    expect(await work[1]!.call('stale')).toContain('nothing to post');

    // A changed message - a call id the live turn did not post - gets no answer.
    expect(await third.call('changed', 'call-someone-else')).toContain('nothing to post');

    // The current turn answers once.
    expect(await third.call('proof-three')).toContain('Posted to the main chat');
    third.end();
    await vi.waitFor(async () => {
      for (const reader of [ana!, bob!]) {
        const chat = await state(reader, front);
        expect(chat.activeTurn).toBeUndefined();
        const last = (chat.turns as Bag[]).at(-1);
        expect(last?.id).toBe('three');
        expect(JSON.stringify(last?.responseParts)).toContain('proof-three');
      }
    }, { timeout: 6000 });

    // A repeated message on an answered turn gets no second answer.
    expect(await third.call('again')).toContain('nothing to post');

    expect(started).toEqual(['luna-test', 'replacement']);
    expect(ops.filter(([tool]) => tool === 'answer')).toEqual([
      ['answer', 'one', { text: 'proof-one' }],
      ['answer', 'two', { text: 'proof-two' }],
      ['answer', 'three', { text: 'proof-three' }],
    ]);
    for (const reader of [ana!, bob!]) {
      expect((await state(reader, session)).defaultChat).toBe(front);
      expect(((await state(reader, front)).turns as Bag[]).map((t) => t.id)).toEqual(['one', 'two', 'three']);
    }
  } finally {
    server.close();
  }
}, 40000);
