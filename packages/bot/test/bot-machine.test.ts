import { loggerOf, machinePathOf } from '@ahpd/sdk';
import { WAIT_MS } from '../../../tools/wait.ts';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseYaml, stringifyYaml } from '@cofold/yaml';
import { createHost, ROOT } from '../../sdk/src/host.js';
import { foldHostOptions, pluginHost } from '../../sdk/src/plugins/plugins.js';
import { memoryRecords } from '../../sdk/src/resources/records.js';
import { fileResources } from '../../sdk/src/resources/resources.js';
import { memorySessions } from '../../sdk/src/sessions/sessions.js';
import { sdkVersion } from '../../sdk/src/version.js';
import { holds } from '../../sdk/src/access/users.js';
import { echo } from '../../../examples/echo/agent.js';
import { apply } from '../src/plugin.js';
import { CONTRACTS } from './manifest.js';
import { clearFolder } from '../../../tools/holders.ts';
import type { Agent } from '../../sdk/src/types/agent.js';
import type { Bag } from '../../sdk/src/types/common.js';
import type { ComputerPort, MachinePlaceAsked, MachineSource } from '../../sdk/src/types/computers.js';
import type { HostOptions } from '../../sdk/src/types/host.js';
import type { LoaderContext } from '../../sdk/src/types/plugin.js';
import type { Peer } from '../../sdk/src/types/rpc.js';
import type { Grant, Principal, Users } from '../../sdk/src/types/users.js';

/*
 * A bot that names a machine.
 *
 * The bot plugin asks the host about the one value a write names, and the host
 * asks the port that makes the machines. The port here is a hand-written one,
 * so what is under test is the bot's side of that question: the shape, the
 * maker's `computer:write`, the refusal a port gives, and where the folder is.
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

/** A directory whose tokens and memberships are decided by hand. */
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

/** What one test's port was asked, in order. */
interface Asked {
  places: { value: string; asked: MachinePlaceAsked }[];
}

/**
 * A host with the bot plugin on it and `port` as its machines, or none.
 */
function made(
  port: ComputerPort | undefined,
  tokens: Record<string, Grant[]> = {},
  members: Record<string, string[]> = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-bot-machine-'));
  loose.push(root);
  const bots = join(root, 'bots');
  const context: LoaderContext = {
    path: root,
    paths: [root],
    version: sdkVersion(),
    hostName: 'test',
    configDir: join(root, 'config'),
    hasUsers: true,
    log: loggerOf(() => {}),
    say: () => {},
    parseYaml,
    stringifyYaml,
  };
  const sessions = memorySessions();
  const records = memoryRecords();
  const reported: string[] = [];
  const agents: Agent[] = [{ ...echo({ path: root, pace: 0 }), provider: 'base', displayName: 'Base' }];
  const { host: plugin, contribution } = pluginHost('bot', context, {
    contracts: CONTRACTS,
    sessions: () => sessions,
    records: () => records,
    agents: () => agents,
    alert: (alert) => { reported.push(alert.text); },
    grants: [],
    computers: () => port,
  });
  apply(plugin, { root: bots });
  const base: HostOptions = {
    path: root,
    agents,
    resources: fileResources(),
    sessions,
    records,
    users: directory(tokens, members),
    ...(port === undefined ? {} : { computers: port }),
  };
  const { options } = foldHostOptions(base, [contribution]);
  const host = createHost(options);
  contribution.connects.host = host;
  return { host, bots, reported };
}

type Client = ReturnType<ReturnType<typeof createHost>['accept']>;

async function as(host: ReturnType<typeof createHost>, token: string): Promise<Client> {
  const client = host.accept(peer());
  await client.handle({
    method: 'initialize',
    params: { clientId: token, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] },
  });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token } });
  return client;
}

const call = async (client: Client, method: string, params: Bag) => client.handle({ method, params }).then(
  (result) => ({ result: result as Bag }),
  (error: { code: number; message: string }) => ({ code: error.code, message: error.message }),
);

const write = (client: Client, slug: string, body: Bag, extra: Bag = {}) =>
  call(client, 'x-ahpd/bots/put', { id: slug, record: body, ...extra });

const read = async (client: Client, slug: string): Promise<Bag> => {
  const answer = await call(client, 'resourceRead', { uri: `bot://${slug}` });
  if (!('result' in answer)) throw new Error(`refused: ${answer.code} ${answer.message}`);
  return JSON.parse(String(answer.result['data'])) as Bag;
};

/** A port that answers each value with `answer`, and records what it was asked. */
const placing = (answer: (value: string) => Awaited<ReturnType<NonNullable<ComputerPort['place']>>>, asked: Asked = { places: [] }): ComputerPort & { asked: Asked } => ({
  how: async () => undefined,
  place: async (value, one) => {
    asked.places.push({ value, asked: one });
    return answer(value);
  },
  asked,
});

it('refuses a person without computer:write who names a machine, with a sentence, for every owner kind', async () => {
  const port = placing(() => ({ folder: 'inside' }));
  const { host } = made(port, { soft: ['bot:*'] }, { soft: ['crew'] });
  const soft = await as(host, 'soft');

  const own = await write(soft, 'motion', { name: 'Motion', computer: 'disposable:claude' }, { createOnly: true });
  expect(own).toMatchObject({ code: -32009 });
  expect((own as { message: string }).message).toBe('soft may not computer:write here, and a bot that names disposable:claude runs in a machine made or used for it');

  const team = await write(soft, 'crewbot', { name: 'Crew', owner: 'team:crew', computer: 'computer://box' }, { createOnly: true });
  expect(team).toMatchObject({ code: -32009 });
  expect((team as { message: string }).message).toContain('soft may not computer:write here');

  // Refused before the host was asked anything about the machine.
  expect(port.asked.places).toEqual([]);
  // And a bot that names no machine needs no such grant.
  expect(await write(soft, 'plain', { name: 'Plain' }, { createOnly: true })).toEqual({ result: {} });
});

it('refuses a value that is not a machine, and one the port refuses, with the port\'s sentence', async () => {
  const port = placing((value) => (value === 'disposable:gone'
    ? { refusal: 'This host has no profile called gone; it has claude' }
    : { folder: 'inside' }));
  const { host } = made(port, { ada: ['bot:*', 'computer:write'] });
  const ada = await as(host, 'ada');

  expect(await write(ada, 'odd', { name: 'Odd', computer: 'box' }, { createOnly: true })).toEqual({
    code: -32602,
    message: 'box is not a machine a bot runs in; name disposable:<profile> or computer://<id>',
  });
  expect(await write(ada, 'gone', { name: 'Gone', computer: 'disposable:gone' }, { createOnly: true })).toEqual({
    code: -32602,
    message: 'This host has no profile called gone; it has claude',
  });
  // The port is asked about the one value, for the bot that would hold it.
  expect(port.asked.places).toHaveLength(1);
  expect(port.asked.places[0]?.value).toBe('disposable:gone');
  expect(port.asked.places[0]?.asked.keeper).toBe('bot:gone');
});

it('refuses a bot that names a machine on a host with no computers port, or a port without place', async () => {
  const none = made(undefined, { ada: ['bot:*', 'computer:write'] });
  const first = await write(await as(none.host, 'ada'), 'lonely', { name: 'Lonely', computer: 'disposable:claude' }, { createOnly: true });
  expect(first).toEqual({ code: -32602, message: 'This host has no computer plugin, so disposable:claude is not a machine anything here can run in' });

  const old: ComputerPort = { how: async () => undefined };
  const older = made(old, { ada: ['bot:*', 'computer:write'] });
  const second = await write(await as(older.host, 'ada'), 'lonely', { name: 'Lonely', computer: 'computer://box' }, { createOnly: true });
  expect(second).toEqual({ code: -32602, message: 'This host\'s computer plugin cannot say whether computer://box is a machine to run in, so it cannot be named here' });
});

it('makes the folder on this host for a machine that mounts it, and none for a folder inside the machine', async () => {
  const port = placing((value) => ({ folder: value === 'disposable:docker' ? 'mounted' : 'inside' }));
  const { host, bots } = made(port, { ada: ['bot:*', 'computer:write'] });
  const ada = await as(host, 'ada');

  expect(await write(ada, 'docked', { name: 'Docked', instructions: 'Dock.', computer: 'disposable:docker' }, { createOnly: true })).toEqual({ result: {} });
  expect(existsSync(join(bots, 'docked', 'AGENTS.md'))).toBe(true);
  expect(port.asked.places[0]?.asked.folder).toBe(join(bots, 'docked'));
  expect(await read(ada, 'docked')).toMatchObject({ name: 'Docked', instructions: 'Dock.', machineFolder: 'mounted' });

  expect(await write(ada, 'vm', { name: 'Vm', instructions: 'Run.', computer: 'disposable:vm' }, { createOnly: true })).toEqual({ result: {} });
  expect(existsSync(join(bots, 'vm'))).toBe(false);
  // The record keeps the parts, as the one copy this host has.
  expect(await read(ada, 'vm')).toMatchObject({ name: 'Vm', instructions: 'Run.', machineFolder: 'inside' });

  // An edit that keeps the machine asks nothing again.
  expect(await write(ada, 'vm', { description: 'A VM bot.' })).toEqual({ result: {} });
  expect(port.asked.places).toHaveLength(2);
});

it('runs a talk with a bot from a profile in the machine kept for the bot, which its owner pays for', async () => {
  const creates: MachineSource[] = [];
  const port: ComputerPort = {
    how: async () => undefined,
    place: async () => ({ folder: 'inside' }),
    create: async (asked) => {
      creates.push(asked);
      return 'kept-1';
    },
  };
  const { host } = made(port, {
    ada: ['bot:*', 'computer:write', 'session:create'],
    bea: ['bot:get', 'bot:chat', 'chat:*', 'session:create', 'session:read', 'session:write', 'computer:write'],
  });
  const ada = await as(host, 'ada');
  expect(await write(ada, 'motion', { name: 'Motion', computer: 'disposable:boxed' }, { createOnly: true })).toEqual({ result: {} });

  const bea = await as(host, 'bea');
  expect(await call(bea, 'createSession', { channel: 'ahp-session:/bea-and-motion', provider: 'bot-chat', config: { bot: 'motion' } })).toEqual({ result: null });
  // Bea opened the talk, and the machine is the bot's: kept for it, and Ada's.
  expect(creates).toHaveLength(1);
  expect(creates[0]).toMatchObject({ source: 'disposable:boxed', keeper: 'bot:motion', owner: 'user:ada', session: 'ahp-session:/bea-and-motion' });
});

it('releases the machine kept for a bot when the bot is deleted, and none for a bot with no machine', async () => {
  const released: string[] = [];
  const port: ComputerPort = {
    how: async () => undefined,
    place: async () => ({ folder: 'inside' }),
    release: async (keeper) => { released.push(keeper); },
  };
  const { host } = made(port, { ada: ['bot:*', 'computer:write'] });
  const ada = await as(host, 'ada');
  await write(ada, 'motion', { name: 'Motion', computer: 'disposable:boxed' }, { createOnly: true });
  await write(ada, 'plain', { name: 'Plain' }, { createOnly: true });

  expect(await call(ada, 'x-ahpd/bots/remove', { id: 'motion' })).toEqual({ result: {} });
  expect(await call(ada, 'x-ahpd/bots/remove', { id: 'plain' })).toEqual({ result: {} });
  expect(released).toEqual(['bot:motion']);
});

it('says a machine that could not be released, and the bot is gone all the same', async () => {
  const port: ComputerPort = {
    how: async () => undefined,
    place: async () => ({ folder: 'inside' }),
    release: async () => { throw new Error('docker is not answering'); },
  };
  const { host, reported } = made(port, { ada: ['bot:*', 'computer:write'] });
  const ada = await as(host, 'ada');
  await write(ada, 'motion', { name: 'Motion', computer: 'disposable:boxed' }, { createOnly: true });

  expect(await call(ada, 'x-ahpd/bots/remove', { id: 'motion' })).toEqual({ result: {} });
  expect(reported).toContain('The machine kept for bot:motion was not removed: docker is not answering');
  expect(await call(ada, 'resourceRead', { uri: 'bot://motion' })).toMatchObject({ code: -32008 });
});

/**
 * A port with one machine whose files are a map, online or not as a case says,
 * and kept for whichever bot `keepers` names.
 */
const machine = (keepers: Record<string, string> = {}) => {
  const files = new Map<string, string>();
  let state: 'running' | 'stopped' = 'stopped';
  const port: ComputerPort = {
    how: async () => undefined,
    place: async () => ({ folder: 'inside' }),
    state: async () => state,
    keeperOf: async (id) => keepers[id],
    readFile: async (_id, path) => files.get(path),
    writeFile: async (_id, path, text) => { files.set(path, text); },
  };
  return { port, files, set: (now: 'running' | 'stopped') => { state = now; } };
};

/** Open Ada's talk with a bot and say one thing in it, which starts its Back. */
const talk = async (client: Client, slug: string, turnId: string): Promise<void> => {
  const uri = `ahp-session:/ada-and-${slug}`;
  const made_ = await call(client, 'createSession', { channel: uri, provider: 'bot-chat', config: { bot: slug } });
  if (!('result' in made_)) throw new Error(`refused: ${made_.code} ${made_.message}`);
  const opened = await call(client, 'subscribe', { channel: uri });
  if (!('result' in opened)) throw new Error(`refused: ${opened.code} ${opened.message}`);
  const chat = String(((opened.result['snapshot'] as Bag)['state'] as Bag)['defaultChat']);
  const sent = await call(client, 'dispatchAction', {
    channel: chat,
    action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'hello', origin: { kind: 'user' } } },
  });
  if (!('result' in sent)) throw new Error(`refused: ${sent.code} ${sent.message}`);
};

const TALKER: Grant[] = ['bot:*', 'computer:write', 'session:create', 'session:read', 'session:write', 'chat:*'];

it('keeps an edit made while the machine is offline waiting, and the next Back start writes it', async () => {
  const box = machine();
  const { host, bots } = made(box.port, { ada: TALKER });
  const ada = await as(host, 'ada');
  const file = machinePathOf(join(bots, 'vm', 'AGENTS.md'));

  expect(await write(ada, 'vm', { name: 'Vm', instructions: 'First.', computer: 'computer://box' }, { createOnly: true })).toEqual({ result: {} });
  expect(await write(ada, 'vm', { instructions: 'Second.' })).toEqual({ result: {} });
  // Offline, the read answers what the person wrote, and says it waits.
  expect(await read(ada, 'vm')).toMatchObject({ instructions: 'Second.', agentsWaiting: true });
  expect(box.files.size).toBe(0);

  box.set('running');
  await talk(ada, 'vm', 't1');
  await vi.waitFor(() => { expect(box.files.get(file)).toContain('Second.'); }, { timeout: WAIT_MS });
  expect(box.files.get(machinePathOf(join(bots, 'vm', 'CLAUDE.md')))).toBe('@AGENTS.md\n');
  await vi.waitFor(async () => { expect(await read(ada, 'vm')).not.toHaveProperty('agentsWaiting'); }, { timeout: WAIT_MS });
  expect(await read(ada, 'vm')).toMatchObject({ instructions: 'Second.' });
});

it('answers the last parts read from the machine while it is offline', async () => {
  const box = machine();
  box.set('running');
  const { host, bots } = made(box.port, { ada: TALKER });
  const ada = await as(host, 'ada');
  const file = machinePathOf(join(bots, 'vm', 'AGENTS.md'));

  // Online, a make writes the file in the machine and nothing waits.
  expect(await write(ada, 'vm', { name: 'Vm', instructions: 'First.', computer: 'computer://box' }, { createOnly: true })).toEqual({ result: {} });
  expect(box.files.get(file)).toContain('First.');
  expect(await read(ada, 'vm')).not.toHaveProperty('agentsWaiting');

  // The bot rewrites its own rules in the machine; a Back start reads them.
  box.files.set(file, (box.files.get(file) ?? '').replace('First.', 'The bot wrote this.'));
  await talk(ada, 'vm', 't1');
  await vi.waitFor(async () => { expect(await read(ada, 'vm')).toMatchObject({ instructions: 'The bot wrote this.' }); }, { timeout: WAIT_MS });

  box.set('stopped');
  expect(await read(ada, 'vm')).toMatchObject({ name: 'Vm', instructions: 'The bot wrote this.' });
});

it('refuses a file write in a machine kept for another bot, with a sentence', async () => {
  const box = machine({ theirs: 'bot:other' });
  box.set('running');
  const { host } = made(box.port, { ada: TALKER });
  const ada = await as(host, 'ada');

  expect(await write(ada, 'mine', { name: 'Mine', computer: 'computer://theirs' }, { createOnly: true })).toEqual({
    code: -32009,
    message: 'computer://theirs is kept for another bot, so bot:mine may not read or write in it',
  });
  expect(box.files.size).toBe(0);
});

it('releases the machine kept for a bot when an edit changes its agent, and nothing for an edit that keeps it', async () => {
  const released: string[] = [];
  const port: ComputerPort = {
    how: async () => undefined,
    place: async () => ({ folder: 'inside' }),
    release: async (keeper) => { released.push(keeper); },
  };
  const { host } = made(port, { ada: ['bot:*', 'computer:write'] });
  const ada = await as(host, 'ada');
  await write(ada, 'motion', { name: 'Motion', provider: 'base', computer: 'disposable:boxed' }, { createOnly: true });

  // The same agent, another description or model: the machine stays.
  expect(await write(ada, 'motion', { description: 'Moves.' })).toEqual({ result: {} });
  expect(await write(ada, 'motion', { model: 'bigger' })).toEqual({ result: {} });
  expect(released).toEqual([]);

  // Another agent: the bot's own machine goes, and the next talk makes one for it.
  expect(await write(ada, 'motion', { provider: 'other' })).toEqual({ result: {} });
  expect(released).toEqual(['bot:motion']);
  // Its folder was inside that machine, so its file waits for the next one.
  expect(await read(ada, 'motion')).toMatchObject({ provider: 'other', agentsWaiting: true });

  // A preset names the agent before a provider does.
  expect(await write(ada, 'motion', { preset: 'base' })).toEqual({ result: {} });
  expect(released).toEqual(['bot:motion', 'bot:motion']);
});

it('releases nothing when an edit changes the agent of a bot on a shared computer:// machine', async () => {
  const released: string[] = [];
  const box = machine();
  const port: ComputerPort = { ...box.port, release: async (keeper) => { released.push(keeper); } };
  const { host } = made(port, { ada: ['bot:*', 'computer:write'] });
  const ada = await as(host, 'ada');
  await write(ada, 'shared', { name: 'Shared', provider: 'base', computer: 'computer://box' }, { createOnly: true });

  expect(await write(ada, 'shared', { provider: 'other' })).toEqual({ result: {} });
  expect(released).toEqual([]);
});

it('releases the machine kept for a bot when an edit names another profile or a shared machine', async () => {
  const released: string[] = [];
  const box = machine();
  const port: ComputerPort = { ...box.port, place: async () => ({ folder: 'inside' }), release: async (keeper) => { released.push(keeper); } };
  const { host } = made(port, { ada: ['bot:*', 'computer:write'] });
  const ada = await as(host, 'ada');
  await write(ada, 'motion', { name: 'Motion', provider: 'base', computer: 'disposable:boxed' }, { createOnly: true });

  // Another profile, with the same agent: the machine from the first profile goes.
  expect(await write(ada, 'motion', { computer: 'disposable:roomy' })).toEqual({ result: {} });
  expect(released).toEqual(['bot:motion']);

  // A shared machine: the bot keeps no machine of its own any more.
  expect(await write(ada, 'motion', { computer: 'computer://box' })).toEqual({ result: {} });
  expect(released).toEqual(['bot:motion', 'bot:motion']);

  // From a shared machine to a profile, there was nothing of the bot's to release.
  expect(await write(ada, 'motion', { computer: 'disposable:boxed' })).toEqual({ result: {} });
  expect(released).toEqual(['bot:motion', 'bot:motion']);
});
