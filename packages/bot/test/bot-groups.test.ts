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
import { privateRows, privatesOf } from '../src/names.js';
import { holders } from '../src/plugin.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * A bot's `readsGroups` on its entries in the host's group chats.
 *
 * The host shuts a group to a session that speaks for a participant whose
 * `reads` flag is off. A bot's flag is its own setting, which the plugin
 * copies when the bot joins a group and again when an edit changes it.
 */

const loose: string[] = [];
afterEach(() => { for (const dir of loose.splice(0)) clearFolder(dir); });

const RECORD = { resource: 'ahpd://users', resource_name: 'ahpd users', authorization_servers: ['https://example.test'], required: false };
const PEOPLE: Record<string, Grant[]> = { soft: ['bot:*', 'session:read', 'session:write', 'session:create', 'chat:*'] };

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
async function hosted(pluginOptions: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-bot-groups-'));
  loose.push(root);
  const context: LoaderContext = {
    path: root, paths: [root], version: sdkVersion(), hostName: 'test', configDir: join(root, 'config'), hasUsers: true,
    log: loggerOf(() => {}), say: () => {}, parseYaml, stringifyYaml,
  };
  const sessions = memorySessions();
  const records = memoryRecords();
  const groups = memoryConversations();
  // Whom an owner acts for, as the daemon answers it: the host's own, once it is built.
  let built: ReturnType<typeof createHost> | undefined;
  const { host: plugin, contribution } = pluginHost('bot', context, {
    contracts: CONTRACTS, sessions: () => sessions, records: () => records, grants: [],
    owners: async (owner) => await built?.actingFor(owner),
  });
  apply(plugin, { root: join(root, 'bots'), ...pluginOptions });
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
  return { client, groups, plugin, options };
}

/** A group of soft's with `participants`. */
const group = async (client: Awaited<ReturnType<typeof hosted>>['client'], channel: string, participants: unknown[]): Promise<void> => {
  await client.handle({ method: 'createSession', params: { channel, provider: 'conversation', config: { participants } } });
};

/** The entry of `bot:<slug>` in a group, as the store keeps it. */
const entry = async (groups: Awaited<ReturnType<typeof hosted>>['groups'], id: string, slug: string) =>
  (await groups.read(id))?.participants.find((one) => one.id === `bot:${slug}`);

it('copies a bot that reads no group onto its entry when it joins one', async () => {
  const { client, groups } = await hosted();
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', readsGroups: false }, createOnly: true } });

  await group(client, 'group:/g1', [{ id: 'bot:ello' }]);
  await until(async () => (await entry(groups, 'g1', 'ello'))?.reads === false);

  expect(await entry(groups, 'g1', 'ello')).toEqual({ id: 'bot:ello', reads: false });
});

it('leaves the entry of a bot that reads groups as it is', async () => {
  const { client, groups } = await hosted();
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'otto', record: { name: 'Otto' }, createOnly: true } });
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', readsGroups: false }, createOnly: true } });

  // Ello's copy is the moment both entries were seen.
  await group(client, 'group:/g1', [{ id: 'bot:otto' }, { id: 'bot:ello' }]);
  await until(async () => (await entry(groups, 'g1', 'ello'))?.reads === false);

  expect(await entry(groups, 'g1', 'otto')).toEqual({ id: 'bot:otto' });
});

it('copies an edit of the setting into every group the bot is in', async () => {
  const { client, groups } = await hosted();
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', readsGroups: false }, createOnly: true } });
  await group(client, 'group:/g1', [{ id: 'bot:ello' }]);
  await group(client, 'group:/g2', [{ id: 'bot:ello' }]);
  await until(async () => (await entry(groups, 'g1', 'ello'))?.reads === false && (await entry(groups, 'g2', 'ello'))?.reads === false);

  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { readsGroups: true } } });
  await until(async () => (await entry(groups, 'g1', 'ello'))?.reads === true && (await entry(groups, 'g2', 'ello'))?.reads === true);

  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { readsGroups: false } } });
  await until(async () => (await entry(groups, 'g1', 'ello'))?.reads === false && (await entry(groups, 'g2', 'ello'))?.reads === false);
});

it('wakes a mentioned bot\'s private session with the group\'s messages, through the plugin', async () => {
  const { client, plugin } = await hosted({ mentionDelay: 1 });
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', provider: 'base' }, createOnly: true } });
  await group(client, 'group:/g1', [{ id: 'bot:ello' }]);
  const opened = await client.handle({ method: 'subscribe', params: { channel: 'group:/g1' } }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  client.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 'm1', startedAt: new Date().toISOString(), message: { text: '@ello can you look?', origin: { kind: 'user' } } } } });

  const rows = privateRows((slug) => plugin.records(privatesOf(slug)));
  await until(async () => await rows.get('ello') !== undefined);
  const conn = plugin.connect();
  await conn.request('initialize', { clientId: 'groups-test', protocolVersions: ['0.9.0'] });
  const channels = holders(conn);
  const session = (await rows.get('ello'))!;
  const front = (await channels.hold(session, (state) => state?.['defaultChat'])) as string;
  const texts = async (): Promise<string[]> => ((await channels.hold(front, (state) => state?.['turns'])) as { message: { text: string } }[] ?? [])
    .map((turn) => turn.message.text);
  await until(async () => (await texts()).length > 0);

  const woke = (await texts())[0] ?? '';
  expect(woke).toMatch(/^<context>\ngroup: group:\/g1\nfrom: user:soft\n/);
  expect(woke).toContain('user:soft at ');
  expect(woke).toContain(': @ello can you look?\n</messages>');
});

it('posts into a group the bot is a participant of with post_message, and nowhere else', async () => {
  const { client, plugin, groups, options } = await hosted({ mentionDelay: 1 });
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', provider: 'base' }, createOnly: true } });
  await group(client, 'group:/g1', [{ id: 'bot:ello' }]);
  await group(client, 'group:/g2', []);
  // A talk of soft's with Ello, which is no group.
  await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/talk', provider: 'bot-chat', config: { bot: 'ello' } } });
  const opened = await client.handle({ method: 'subscribe', params: { channel: 'group:/g1' } }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  client.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 'm1', startedAt: new Date().toISOString(), message: { text: '@ello hello', origin: { kind: 'user' } } } } });
  // Ello's private session, once the mention woke it.
  const rows = privateRows((slug) => plugin.records(privatesOf(slug)));
  await until(async () => await rows.get('ello') !== undefined);
  const session = (await rows.get('ello'))!;
  const tool = (options.tools ?? []).find((one) => one.definition.name === 'post_message')!;
  const post = async (input: Record<string, unknown>): Promise<string> => String(await tool.run(input, { session, chat: `${session}#back` } as never));
  await until(async () => (await post({ text: 'probe', chat: 'group:/none' })).includes('no conversation you are a participant of'));

  expect(await post({ text: 'Hi Soft, here is my answer.', chat: 'group:/g1' })).toBe('Posted to the group chat group:/g1.');
  expect(await post({ text: 'sneaking in', chat: 'group:/g2' })).toBe('group:/g2 is no conversation you are a participant of, so nothing was posted.');
  expect(await post({ text: 'into a talk', chat: 'ahp-session:/talk' })).toBe('ahp-session:/talk is no conversation you are a participant of, so nothing was posted.');

  const posted = (await groups.turns('g1')).at(-1);
  expect((posted?.['message'] as { _meta: Record<string, unknown> })._meta['ahpd.participant']).toBe('bot:ello');
  expect(posted?.['responseParts']).toEqual([expect.objectContaining({ content: 'Hi Soft, here is my answer.' })]);
  expect(await groups.turns('g2')).toEqual([]);
});

it('makes a group chat with group_create that acts for the bot\'s owner, with the bot in it', async () => {
  const { client, plugin, groups, options } = await hosted({ mentionDelay: 1 });
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', provider: 'base', tools: ['group_create'] }, createOnly: true } });
  await group(client, 'group:/g1', [{ id: 'bot:ello' }]);
  const opened = await client.handle({ method: 'subscribe', params: { channel: 'group:/g1' } }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  client.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 'm1', startedAt: new Date().toISOString(), message: { text: '@ello make us a room', origin: { kind: 'user' } } } } });
  const rows = privateRows((slug) => plugin.records(privatesOf(slug)));
  await until(async () => await rows.get('ello') !== undefined);
  const session = (await rows.get('ello'))!;
  const tool = (options.tools ?? []).find((one) => one.definition.name === 'group_create')!;
  const make = async (): Promise<string> => String(await tool.run({ title: 'Room' }, { session, chat: `${session}#back` } as never));
  let said = '';
  await until(async () => { said = await make(); return said.startsWith('Made the group chat'); });

  const made = /ahp-session:\/[0-9a-f-]+/.exec(said)?.[0] as string;
  const id = made.slice('ahp-session:/'.length);
  // The owner first, then the bot: the group acts for Soft, who lists it and changes who is in it.
  expect((await groups.read(id))?.participants).toEqual([{ id: 'user:soft' }, { id: 'bot:ello' }]);
  expect((await groups.read(id))?.head.title).toBe('Room');
  const listed = await client.handle({ method: 'listSessions', params: { channel: ROOT } }) as { items: { resource: string }[] };
  expect(listed.items.map((one) => one.resource)).toContain(made);
});

