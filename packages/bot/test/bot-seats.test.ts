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

/*
 * A bot's `reaches`, set on the host for the participant it speaks for.
 *
 * The host lets a bot's private session open only its own sessions, and what
 * `reaches` names. It holds that in memory, so the plugin sets each bot that
 * reaches something at load, at each edit that changes it, and back to
 * nothing when the bot is removed.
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
async function hosted(at?: { root: string; records: ReturnType<typeof memoryRecords> }) {
  const root = at?.root ?? mkdtempSync(join(tmpdir(), 'ahpd-bot-seats-'));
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
  apply(Object.create(plugin, { seatReaches: { value: seatReaches } }) as typeof plugin, { root: join(root, 'bots') });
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
  return { client, root, records, seats };
}

it('sets what a bot reaches on the host when it is made, edited and removed', async () => {
  const { client, seats } = await hosted();
  // A bot that names nothing reaches nothing, which is what the host holds already.
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'otto', record: { name: 'Otto' }, createOnly: true } });
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', reaches: ['owner', 'bot:otto'] }, createOnly: true } });
  await until(async () => seats.length === 1);
  expect(seats).toEqual([['bot:ello', ['owner', 'bot:otto']]]);

  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello 2' } } });
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { reaches: ['owner'] } } });
  await until(async () => seats.length === 2);
  expect(seats[1]).toEqual(['bot:ello', ['owner']]);

  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { reaches: [] } } });
  await until(async () => seats.length === 3);
  expect(seats[2]).toEqual(['bot:ello', []]);
  await client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { reaches: ['owner'] } } });
  await client.handle({ method: 'x-ahpd/bots/remove', params: { id: 'ello' } });
  await until(async () => seats.length === 5);
  expect(seats.slice(3)).toEqual([['bot:ello', ['owner']], ['bot:ello', []]]);
});

it('sets each bot that reaches something again when the plugin loads', async () => {
  const first = await hosted();
  await first.client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', reaches: ['owner'] }, createOnly: true } });
  await first.client.handle({ method: 'x-ahpd/bots/put', params: { id: 'otto', record: { name: 'Otto' }, createOnly: true } });

  const again = await hosted(first);
  await until(async () => again.seats.length === 1);
  expect(again.seats).toEqual([['bot:ello', ['owner']]]);
});

it('refuses a reach that is not owner or bot:<slug>', async () => {
  const { client } = await hosted();
  for (const reaches of ['owner', ['user:soft'], ['bot:'], ['bot:Bad'], [7]]) {
    await expect(client.handle({ method: 'x-ahpd/bots/put', params: { id: 'ello', record: { name: 'Ello', reaches }, createOnly: true } })).rejects.toThrow();
  }
});
