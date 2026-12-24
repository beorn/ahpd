import { WAIT_MS } from '../../../tools/wait.ts';
import { loggerOf } from '@ahpd/sdk';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { parseYaml, stringifyYaml } from '@cofold/yaml';
import { createHost, ROOT } from '../../sdk/src/host.js';
import { foldHostOptions, pluginHost } from '../../sdk/src/plugins/plugins.js';
import { memoryConversations } from '../../sdk/src/conversations/memory.js';
import { memoryRecords } from '../../sdk/src/resources/records.js';
import { fileResources } from '../../sdk/src/resources/resources.js';
import { memorySessions } from '../../sdk/src/sessions/sessions.js';
import { sdkVersion } from '../../sdk/src/version.js';
import { holds } from '../../sdk/src/access/users.js';
import { echo } from '../../../examples/echo/agent.js';
import { apply } from '../src/plugin.js';
import type { LoaderContext } from '../../sdk/src/types/plugin.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import type { Grant, Users } from '../../sdk/src/types/users.js';
import { CONTRACTS } from './manifest.js';
import { clearFolder } from '../../../tools/holders.ts';
import { privateRows, privatesOf } from '../src/names.js';
import { holders } from '../src/plugin.js';

/*
 * A bot's manager.
 *
 * A worker names its manager, of the same owner and with no loop. Each
 * manager reaches every bot below it, set on the host with `seatReaches`. A
 * removed manager's workers move up to its own manager. A turn the manager
 * sent into a worker's private session wakes the manager when it ends, unless
 * the worker says `wakesManager: false`.
 */

const loose: string[] = [];
afterEach(() => { for (const dir of loose.splice(0)) clearFolder(dir); });

const RECORD = { resource: 'ahpd://users', resource_name: 'ahpd users', authorization_servers: ['https://example.test'], required: false };
const PEOPLE: Record<string, Grant[]> = { soft: ['bot:*', 'session:read', 'session:write', 'session:create', 'chat:*'], boss: ['*:*'] };

const directory = (): Users => ({
  resource: RECORD,
  verify: async (token) => (PEOPLE[token] === undefined ? undefined : { id: token, roles: ['r'], can: (one) => holds(new Set<string>(PEOPLE[token]), one) }),
  principalOf: async (id) => (PEOPLE[id] === undefined ? undefined : { id, roles: ['r'], can: (one) => holds(new Set<string>(PEOPLE[id]), one) }),
  list: async () => [], grantsOfRoles: async () => [], grantsOfPerson: async () => undefined, add: async () => {},
  roles: async () => [], addRole: async () => {}, removeRole: async () => false, teams: async () => [], projects: async () => [],
  addTeam: async () => {}, addProject: async () => {}, removeTeam: async () => false, removeProject: async () => false,
  remove: async () => false, mint: async () => '',
});

const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });

/** Wait by the clock until `check` holds. */
const until = async (check: () => Promise<boolean>): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!await check()) {
    if (Date.now() > end) throw new Error('still waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** A host with users, group chats and the bot plugin, soft signed in. */
async function hosted(at?: { root: string; records: ReturnType<typeof memoryRecords> }, pluginOptions: Record<string, unknown> = {}) {
  const root = at?.root ?? mkdtempSync(join(tmpdir(), 'ahpd-bot-managers-'));
  if (at === undefined) loose.push(root);
  const context: LoaderContext = {
    path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: join(root, 'config'), hasUsers: true,
    log: loggerOf(() => {}), say: () => {}, parseYaml, stringifyYaml,
  };
  const sessions = memorySessions();
  // A second host over the same folder and records is the daemon after a restart.
  const records = at?.records ?? memoryRecords();
  const groups = memoryConversations();
  // Whom an owner acts for, as the daemon answers it: the host's own, once it is built.
  let built: ReturnType<typeof createHost> | undefined;
  const { host: plugin, contribution } = pluginHost('bot', context, {
    contracts: CONTRACTS, sessions: () => sessions, records: () => records, grants: [],
    owners: async (owner) => await built?.actingFor(owner),
  });
  // What the plugin tells the host of each seat, in order.
  const seats: [string, readonly string[]][] = [];
  // The plugin host is frozen, so the plugin is handed one that inherits it and spies on this one call.
  const seatReaches: typeof plugin.seatReaches = async (participant, reach) => { seats.push([participant, reach]); await plugin.seatReaches(participant, reach); };
  apply(Object.create(plugin, { seatReaches: { value: seatReaches } }) as typeof plugin, { root: join(root, 'bots'), ...pluginOptions });
  const { options } = foldHostOptions({
    path: root,
    agents: [{ ...echo({ path: root, pace: 0 }), provider: 'base', displayName: 'Base' }],
    resources: fileResources(), sessions, records, users: directory(), conversations: groups,
  }, [contribution]);
  const host = createHost(options);
  built = host;
  contribution.connects.host = host;
  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'soft', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token: 'soft' } });
  /** Another person, signed in on a connection of their own. */
  const as = async (who: string) => {
    const other = host.accept(peer());
    await other.handle({ method: 'initialize', params: { clientId: who, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
    await other.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token: who } });
    return other;
  };
  return { client, root, records, seats, plugin, as };
}

type Client = Awaited<ReturnType<typeof hosted>>['client'];

const put = (client: Client, id: string, record: Record<string, unknown>, createOnly = false) =>
  client.handle({ method: 'x-ahpd/bots/put', params: { id, record, ...(createOnly ? { createOnly } : {}) } });

/** The last reach the host was told of each participant. */
const lastOf = (seats: [string, readonly string[]][]): Record<string, readonly string[]> =>
  Object.fromEntries(seats.map(([participant, reach]) => [participant, reach]));

it('sets each manager to reach every bot below it, and no worker to reach its manager', async () => {
  const { client, seats } = await hosted();
  await put(client, 'lead', { name: 'Lead' }, true);
  await put(client, 'mid', { name: 'Mid', manager: 'lead' }, true);
  await put(client, 'w1', { name: 'W1', manager: 'mid' }, true);
  await put(client, 'w2', { name: 'W2', manager: 'mid', reaches: ['owner'] }, true);
  await until(async () => (lastOf(seats)['bot:lead'] ?? []).length === 3 && lastOf(seats)['bot:w2'] !== undefined);

  const last = lastOf(seats);
  expect([...last['bot:lead']!].sort()).toEqual(['bot:mid', 'bot:w1', 'bot:w2']);
  expect([...last['bot:mid']!].sort()).toEqual(['bot:w1', 'bot:w2']);
  // A worker's own reaches stay its own, and pass to no manager.
  expect(last['bot:w2']).toEqual(['owner']);
  expect(last['bot:w1']).toBeUndefined();
});

it('refuses a manager that is the bot itself, no bot, another owner\'s, or a loop', async () => {
  const { client, as } = await hosted();
  await put(client, 'lead', { name: 'Lead' }, true);
  await put(client, 'mid', { name: 'Mid', manager: 'lead' }, true);
  const boss = await as('boss');
  await put(boss, 'other', { name: 'Other', owner: 'user:boss' }, true);

  await expect(put(client, 'lead', { manager: 'lead' })).rejects.toThrow(/its own manager/);
  await expect(put(client, 'lead', { manager: 'nobody' })).rejects.toThrow(/no bot nobody/);
  await expect(put(client, 'mid', { manager: 'other' })).rejects.toThrow(/same owner/);
  await expect(put(client, 'lead', { manager: 'mid' })).rejects.toThrow(/works under lead/);
  await expect(put(client, 'lead', { manager: 'Not A Slug' })).rejects.toThrow(/manager is the slug/);
});

it('moves a removed manager\'s workers up to its own manager, and a cleared one is unmanaged', async () => {
  const { client, seats } = await hosted();
  await put(client, 'lead', { name: 'Lead' }, true);
  await put(client, 'mid', { name: 'Mid', manager: 'lead' }, true);
  await put(client, 'w1', { name: 'W1', manager: 'mid' }, true);
  await put(client, 'w2', { name: 'W2', manager: 'mid' }, true);
  await until(async () => (lastOf(seats)['bot:lead'] ?? []).length === 3);

  await client.handle({ method: 'x-ahpd/bots/remove', params: { id: 'mid' } });
  await until(async () => (lastOf(seats)['bot:mid'] ?? ['x']).length === 0 && (lastOf(seats)['bot:lead'] ?? []).length === 2);
  expect([...lastOf(seats)['bot:lead']!].sort()).toEqual(['bot:w1', 'bot:w2']);

  await put(client, 'w1', { manager: '' });
  await until(async () => (lastOf(seats)['bot:lead'] ?? []).length === 1);
  expect(lastOf(seats)['bot:lead']).toEqual(['bot:w2']);
});

it('sets every manager again when the plugin loads', async () => {
  const first = await hosted();
  await put(first.client, 'lead', { name: 'Lead' }, true);
  await put(first.client, 'w1', { name: 'W1', manager: 'lead' }, true);

  const again = await hosted(first);
  await until(async () => lastOf(again.seats)['bot:lead'] !== undefined);
  expect(lastOf(again.seats)).toEqual({ 'bot:lead': ['bot:w1'] });
});

/** The private sessions of `bots`, made by a mention of each in one group, and a connection that reads their chats. */
const privates = async (made: Awaited<ReturnType<typeof hosted>>, bots: string[]) => {
  const { client, plugin } = made;
  await client.handle({ method: 'createSession', params: { channel: 'group:/g1', provider: 'conversation', config: { participants: bots.map((id) => ({ id: `bot:${id}` })) } } });
  const opened = await client.handle({ method: 'subscribe', params: { channel: 'group:/g1' } }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  client.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 'm1', startedAt: new Date().toISOString(), message: { text: bots.map((id) => `@${id}`).join(' '), origin: { kind: 'user' } } } } });
  const conn = plugin.connect();
  await conn.request('initialize', { clientId: 'managers-test', protocolVersions: ['0.9.0'] });
  const channels = holders(conn);
  const sessions: Record<string, { session: string; front: string }> = {};
  for (const id of bots) {
    const rows = privateRows((slug) => plugin.records(privatesOf(slug)));
    await until(async () => await rows.get(id) !== undefined);
    const session = (await rows.get(id))!;
    const front = (await channels.hold(session, (state) => state?.['defaultChat'])) as string;
    sessions[id] = { session, front };
  }
  const texts = async (front: string): Promise<string[]> => ((await channels.hold(front, (state) => state?.['turns'])) as { message: { text: string } }[] ?? [])
    .map((turn) => turn.message.text);
  const done = async (front: string): Promise<number> => ((await channels.hold(front, (state) => state?.['turns'])) as unknown[] ?? []).length;
  return { conn, sessions, texts, done };
};

/** A message into `to`'s private session, sent from `from`'s, as `send_message` writes its delegation. */
const sendFrom = async (on: Awaited<ReturnType<typeof privates>>, from: string, to: string, text: string, turnId: string) => {
  const target = on.sessions[to]!;
  await on.conn.request('subscribe', { channel: target.front });
  on.conn.notify('dispatchAction', {
    channel: target.front, clientSeq: 1,
    action: {
      type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(),
      message: { text, origin: { kind: 'agent' }, _meta: { 'vscode.chat.delegation': { sourceSession: on.sessions[from]!.session } } },
    },
  });
};

it('wakes the manager when a turn it sent into a worker ends', async () => {
  const made = await hosted(undefined, { mentionDelay: 1 });
  await put(made.client, 'lead', { name: 'Lead', provider: 'base' }, true);
  await put(made.client, 'w1', { name: 'W1', provider: 'base', manager: 'lead' }, true);
  const on = await privates(made, ['lead', 'w1']);
  // Each mention's wake, which no manager sent, wakes nobody.
  await until(async () => (await on.texts(on.sessions['lead']!.front)).length >= 1);
  const before = (await on.texts(on.sessions['lead']!.front)).length;

  await sendFrom(on, 'lead', 'w1', 'build the thing', 'from-lead');
  await until(async () => (await on.texts(on.sessions['lead']!.front)).some((text) => text.startsWith('<context>\nworker: w1\n')));

  const woke = (await on.texts(on.sessions['lead']!.front)).slice(before).find((text) => text.startsWith('<context>\nworker: w1\n')) ?? '';
  expect(woke).toContain(`session: ${on.sessions['w1']!.session}\n`);
  expect(woke).toContain('status: success\n');
  expect(woke).toContain('get_session_context');
});

it('wakes no manager for a worker that says wakesManager: false, nor for a turn another bot sent', async () => {
  const made = await hosted(undefined, { mentionDelay: 1 });
  await put(made.client, 'lead', { name: 'Lead', provider: 'base' }, true);
  await put(made.client, 'peer', { name: 'Peer', provider: 'base' }, true);
  await put(made.client, 'w1', { name: 'W1', provider: 'base', manager: 'lead', wakesManager: false }, true);
  await put(made.client, 'w2', { name: 'W2', provider: 'base', manager: 'lead' }, true);
  const on = await privates(made, ['lead', 'peer', 'w1', 'w2']);
  await until(async () => (await on.texts(on.sessions['lead']!.front)).length >= 1);

  await sendFrom(on, 'lead', 'w1', 'quiet work', 'quiet');
  await sendFrom(on, 'peer', 'w2', 'not from your manager', 'peer-sent');
  // Both turns end: each worker's Front holds its turn with an answer.
  await until(async () => (await on.texts(on.sessions['w1']!.front)).includes('quiet work') && (await on.texts(on.sessions['w2']!.front)).includes('not from your manager'));
  await new Promise((resolve) => setTimeout(resolve, 500));

  expect((await on.texts(on.sessions['lead']!.front)).some((text) => text.includes('worker: '))).toBe(false);
});
