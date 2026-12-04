import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { fileResources } from '../../sdk/src/resources/resources.js';
import { loadPlugins } from '../../server/src/plugins.js';
import { registryOf } from '../src/parts.js';
import { dockerAddressOf } from '../src/plugin.js';
import { hostCall } from './support/calls.js';
import { openServers } from './support/sshboxes.js';
import { closeAll, keeping } from './support/closing.js';
import type { Agent } from '../../sdk/src/types/agent.js';
import type { HostOptions, HostTool } from '../../sdk/src/types/host.js';
import type { MachineNeed } from '../../sdk/src/types/machine.js';

import type { Vault } from '../../sdk/src/types/vault.js';
import type { Usage, UsageEntry, UsageTotal } from '../../sdk/src/types/usage.js';
import { PROCESS_CASE_MS, WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

// Each scripted CLI call is a process of its own: see `PROCESS_CASE_MS`.
vi.setConfig({ testTimeout: PROCESS_CASE_MS });

/*
 * A profile whose machines are made on a box's Docker, reached as
 * `DOCKER_HOST=ssh://<destination>`.
 *
 * The scripted `docker` keeps one file per `DOCKER_HOST`, so the box's Docker
 * is a second daemon here: a machine found in its file was made with the
 * address in the run's environment. The scripted `ssh` answers the server
 * check from a file, so the box has a Docker without this host having one.
 */

const REPO = join(import.meta.dirname, '../../..');
const SOURCE = './packages/computer/src/index.ts';
const DOCKER = fileURLToPath(new URL('./fixtures/docker.mjs', import.meta.url));
const SSH = fileURLToPath(new URL('./fixtures/ssh.mjs', import.meta.url));

let loose: string[] = [];
afterEach(async () => {
  await closeAll();
  for (const one of loose) clearFolder(one);
  loose = [];
});
const temp = (): string => {
  const made = mkdtempSync(join(tmpdir(), 'ahpd-far-docker-'));
  loose.push(made);
  return made;
};

/** What a box with a Docker this account reaches answers the server check with. */
const ready = [
  'os_id=debian', 'os_like=', 'os_name=Debian GNU/Linux 13 (trixie)', 'arch=x86_64', 'cpus=6',
  'memory_kb=11718656', 'home_free_kb=52428800', 'varlib_free_kb=20971520',
  'docker=26.1.5+dfsg1', 'docker_access=yes', 'user=softov',
].join('\n');

interface Held {
  machines: { name: string; image: string; mounts?: string[]; labels?: Record<string, string>; state?: string }[];
  calls: string[][];
  failPs?: boolean;
}
const held = (file: string): Held => (existsSync(file)
  ? JSON.parse(readFileSync(file, 'utf8')) as Held
  : { machines: [], calls: [] });

/** The file the scripted Docker keeps for the box at this address. */
const farFile = (local: string, address = 'ssh://dev02'): string => `${local}.${encodeURIComponent(address)}`;

const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => { setTimeout(r, 5); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

function meter(): Usage & { entries: UsageEntry[] } {
  const entries: UsageEntry[] = [];
  return {
    entries,
    record: async (entry: UsageEntry) => { entries.push(entry); },
    total: async (): Promise<UsageTotal> => ({}),
    pools: async () => [],
    records: async () => [],
    groups: async () => [],
  };
}

/** One test's files: the local Docker, the box's check answer, and ssh's log. */
const files = () => {
  const dir = temp();
  const check = join(dir, 'check.txt');
  writeFileSync(check, ready);
  return { dir, local: join(dir, 'docker.json'), check, log: join(dir, 'ssh.jsonl') };
};

/** The plugin loaded with the box `dev02`, the profiles given, and every line it said. */
const load = async (
  at: ReturnType<typeof files>,
  profiles: Record<string, unknown>,
  { box = {}, env = {}, hostId = 'host-a', usage, agents = [], vault }: {
    box?: Record<string, unknown>; env?: Record<string, string>; hostId?: string; usage?: Usage; agents?: Agent[]; vault?: Vault;
  } = {},
) => {
  const lines: string[] = [];
  const base: HostOptions = {
    path: '/tmp/computer-far-docker',
    hostName: 'box.local',
    agents,
    resources: fileResources(),
    ...(usage === undefined ? {} : { usage }),
    ...(vault === undefined ? {} : { vault }),
  };
  const result = await loadPlugins(
    [{
      name: SOURCE,
      options: {
        tools: true,
        command: process.execPath,
        args: [DOCKER],
        env: { DOCKER_FAKE_STATE: at.local, SSH_FAKE_LOG: at.log, SSH_FAKE_CHECK: at.check, ...env },
        ssh: { command: process.execPath, args: [SSH] },
        profiles,
      },
    }],
    { base, configDir: join(at.dir, `state-${hostId}`), cwd: REPO, log: (line) => { lines.push(line); }, hostId },
  );
  keeping(result.options);
  // The profiles' server, as a host login opened once the plugin is loaded.
  openServers(result.options, { dev02: { destination: 'dev02', ...box } });
  const provider = result.options.resourceProviders?.computer as {
    write(uri: string, content: { data: string; encoding: string }, owner?: string): Promise<void>;
    list(uri: string): Promise<{ name: string }[]>;
  };
  // The Docker machines alone: the box itself is listed too, as `ssh.dev02`.
  const listed = async (): Promise<string[]> => (await provider.list('computer://'))
    .map((one) => one.name).filter((one) => !one.startsWith('ssh.')).sort();
  return { ...result, lines, provider, listed };
};

const said = (body: string) => ({ data: body, encoding: 'utf-8' });

it('spells a box as Docker\'s ssh address, with its port when it sets one', () => {
  expect(dockerAddressOf({ destination: 'softov@dev02' })).toBe('ssh://softov@dev02');
  expect(dockerAddressOf({ destination: 'dev02', port: '2222' })).toBe('ssh://dev02:2222');
});

it('refuses a machine on a server whose login logs in with a key file, saying what to use instead', async () => {
  const at = files();
  const { problems, provider } = await load(at, { far: { server: 'dev02' } }, { box: { identity: '/keys/dev02' } });
  expect(problems).toEqual([]);
  await expect(provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana'))
    .rejects.toThrow(/the ssh login dev02 logs in with a key file, which ssh -J and Docker cannot be given; log it in with the ssh agent or a key in the vault/);
});

it('refuses a machine on a server whose login is not open, by the login\'s name', async () => {
  const at = files();
  const { problems, provider } = await load(at, { far: { server: 'nope' } });
  expect(problems).toEqual([]);
  await expect(provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana'))
    .rejects.toThrow(/the ssh login nope is not open/);
});

it('makes a profile\'s machine on its box\'s Docker, lists it by that runner and meters it to its owner', async () => {
  const at = files();
  const usage = meter();
  const { problems, provider, listed } = await load(at, { far: { server: 'dev02' } }, { usage });
  expect(problems).toEqual([]);

  await provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana');
  // Made by the box's Docker, and never by this host's.
  const made = held(farFile(at.local)).machines;
  expect(made.map((one) => one.name)).toEqual(['box']);
  expect(made[0]?.labels).toMatchObject({ 'ahpd.profile': 'far', 'ahpd.host': 'host-a' });
  expect(held(at.local).machines).toEqual([]);
  // The box was checked first, over ssh.
  expect(readFileSync(at.log, 'utf8')).toContain('sh -s');

  expect(await listed()).toEqual(['docker-far.box']);

  await provider.write('computer://docker-far.box/state', said('stopped'));
  expect(usage.entries).toHaveLength(1);
  expect(usage.entries[0]).toMatchObject({ computer: 'docker-far.box', owner: 'user:ana' });
});

it('pulls a far profile\'s parts on its box\'s Docker, which mounts them, and none on this host\'s', async () => {
  const at = files();
  const { problems, provider } = await load(at, { far: { server: 'dev02', parts: ['node'] } });
  expect(problems).toEqual([]);

  await provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana');
  const far = held(farFile(at.local)) as Held & { pulls?: string[] };
  expect((far.pulls ?? []).filter((one) => one.includes('/ahpd-part/')).map((one) => one.split(':')[0]))
    .toEqual([`${registryOf()}/ahpd-part/node`]);
  expect(far.machines.map((one) => one.name)).toEqual(['box']);
  expect(((held(at.local) as Held & { pulls?: string[] }).pulls ?? []).filter((one) => one.includes('/ahpd-part/'))).toEqual([]);
});

it('refuses to make a machine on a box with no Docker, with the fix lines', async () => {
  const at = files();
  writeFileSync(at.check, ready.replace(/^docker.*$/gmu, ''));
  const { provider } = await load(at, { far: { server: 'dev02' } });
  await expect(provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana'))
    .rejects.toThrow(/dev02 cannot run this profile's machines: it lacks docker/u);
  expect(held(farFile(at.local)).machines).toEqual([]);
});

/** A machine on the box's Docker, labelled as one profile's on one host. */
const machine = (name: string, profile: string, host: string) => ({
  name,
  image: 'node:22',
  labels: { 'ahpd.profile': profile, 'ahpd.host': host },
});

it('lists, for two profiles on one box, only each profile\'s own machines', async () => {
  const at = files();
  writeFileSync(farFile(at.local), JSON.stringify({
    machines: [machine('one', 'far', 'host-a'), machine('two', 'near', 'host-a')],
    calls: [],
  }));
  const { listed } = await load(at, { far: { server: 'dev02' }, near: { server: 'dev02' } });
  expect(await listed()).toEqual(['docker-far.one', 'docker-near.two']);
});

it('lists, for two hosts on one box\'s Docker, only the machines each host made', async () => {
  const at = files();
  writeFileSync(farFile(at.local), JSON.stringify({
    machines: [machine('mine', 'far', 'host-a'), machine('theirs', 'far', 'host-b')],
    calls: [],
  }));
  const a = await load(at, { far: { server: 'dev02' } }, { hostId: 'host-a' });
  const b = await load(at, { far: { server: 'dev02' } }, { hostId: 'host-b' });
  expect(await a.listed()).toEqual(['docker-far.mine']);
  expect(await b.listed()).toEqual(['docker-far.theirs']);
});

it('lists the local machines when a box\'s Docker refuses, naming it', async () => {
  const at = files();
  writeFileSync(at.local, JSON.stringify({ machines: [{ name: 'here', image: 'node:22' }], calls: [] }));
  writeFileSync(farFile(at.local), JSON.stringify({ machines: [], calls: [], failPs: true }));
  const { listed, lines } = await load(at, { far: { server: 'dev02' } });
  expect(await listed()).toEqual(['here']);
  expect(lines.some((line) => line.includes('Could not list the docker-far machines'))).toBe(true);
});

it('adopts a box\'s disposable machines at the next listing that reaches it, when the startup listing did not', async () => {
  const at = files();
  const far = farFile(at.local);
  writeFileSync(far, JSON.stringify({
    machines: [{
      name: 'left',
      image: 'node:22',
      labels: { ...machine('left', 'far', 'host-a').labels, 'ahpd.disposable': 'far' },
    }],
    calls: [],
    failPs: true,
  }));
  const { listed, lines } = await load(at, { far: { server: 'dev02', disposable: true } });
  await until(() => lines.some((line) => line.includes('the docker-far runtime\'s machines are adopted at the next listing that reaches it')));
  expect(lines.some((line) => line.includes('found the disposable machine docker-far.left'))).toBe(false);

  writeFileSync(far, JSON.stringify({ ...held(far), failPs: false }));
  expect(await listed()).toEqual(['docker-far.left']);
  await until(() => lines.some((line) => line.includes('found the disposable machine docker-far.left left behind')));
});

/** The least an agent is, with the needs it declares. */
const agent = (provider: string, needs: Record<string, MachineNeed>): Agent => ({
  provider,
  displayName: provider,
  schema: () => ({}),
  defaults: () => ({}),
  machine: () => needs,
  create: () => { throw new Error('not started in this test'); },
} as unknown as Agent);

it('refuses a profile mount of a path on this host, and copies a directory need in rather than mounting it', async () => {
  const at = files();
  const home = join(at.dir, 'tool-home');
  mkdirSync(home);
  writeFileSync(join(home, 'settings.json'), '{}');
  const tool = agent('tool', { toolHome: { directory: home, target: '/ahpd/tool', required: true } });

  const mounted = await load(at, { far: { server: 'dev02', agents: ['tool'], mounts: [`${at.dir}:/work`] } }, { agents: [tool] });
  await expect(mounted.provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana'))
    .rejects.toThrow(`profile far makes its machines on dev02's Docker, and the profile's mount ${at.dir}:/work is a path on this host`);
  expect(held(farFile(at.local)).machines).toEqual([]);

  const { provider } = await load(at, { far: { server: 'dev02', agents: ['tool'] } }, { agents: [tool] });
  await provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana');
  const far = held(farFile(at.local));
  expect(far.machines.map((one) => one.name)).toEqual(['box']);
  expect(far.machines[0]?.mounts ?? []).toEqual([]);
  expect(far.calls.some((one) => one[0] === 'cp' && one[1] === home && one[2] === 'box:/ahpd/tool')).toBe(true);
  expect(far.calls.flat().some((one) => one.includes(`${home}:`))).toBe(false);
});

/** An agent shaped like cofold: a configuration file holding keys, read from this host by default. */
const cofoldLike = (config: string, seed: string): Agent => agent('cofold', {
  cofoldState: { state: '/ahpd/cofold', seed: [{ source: seed, target: 'cofold/config.json' }], credential: true },
  cofoldConfig: { file: config, target: '/ahpd/cofold/config.json', readOnly: true, required: true, when: 'host', credential: true },
});

it('refuses a host credential on another box\'s Docker naming the need, and copies a file the profile gives instead', async () => {
  const at = files();
  const own = join(at.dir, 'own.json');
  const given = join(at.dir, 'for-dev02.json');
  writeFileSync(own, '{"key":"this-host"}');
  writeFileSync(given, '{"key":"dev02"}');
  const cofold = cofoldLike(own, own);

  const refused = await load(at, { far: { server: 'dev02', agents: ['cofold'], state: 'host' } }, { agents: [cofold] });
  await expect(refused.provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana'))
    .rejects.toThrow('profile far makes its machines on dev02\'s Docker, and need cofoldConfig of cofold is this host\'s own credential');
  expect(held(farFile(at.local)).calls.filter((one) => one[0] === 'cp')).toEqual([]);

  const { provider } = await load(
    at,
    { far: { server: 'dev02', agents: ['cofold'], state: 'host', needs: { cofoldConfig: given } } },
    { agents: [cofold] },
  );
  await provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana');
  const copied = held(farFile(at.local)).calls.filter((one) => one[0] === 'cp');
  expect(copied).toEqual([['cp', given, 'box:/ahpd/cofold/config.json']]);
});

it('refuses a state need seeded from this host\'s credential on another box\'s Docker, copying no seed', async () => {
  const at = files();
  const own = join(at.dir, 'own.json');
  writeFileSync(own, '{"key":"this-host"}');
  const { provider } = await load(
    at,
    { far: { server: 'dev02', agents: ['cofold'], state: 'volume' } },
    { agents: [cofoldLike(own, own)] },
  );
  await expect(provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana'))
    .rejects.toThrow('need cofoldState of cofold is this host\'s own credential');
  const far = held(farFile(at.local));
  expect(far.machines).toEqual([]);
  expect(far.calls.flat().some((one) => one.includes(own))).toBe(false);
});

/** The variable an agent needs, and the secret its value is read from. */
const BOX_TOKEN = 'BOX_TOKEN';
const HOST_TOKEN = 'host:box-token';
const SECRET = 'sekrit-value';

/** A vault holding `values` and nothing else. */
const holding = (values: Record<string, string>): Vault => ({
  get: async (name) => values[name],
  set: async () => {},
  delete: async () => false,
  list: async () => Object.keys(values),
});

it('runs a session in a machine on a box\'s Docker nested, reached through that Docker with the vault\'s values by name', async () => {
  const at = files();
  const vaulted = agent('vaulted', { boxToken: { name: BOX_TOKEN, default: { $secret: HOST_TOKEN } } });
  const { options, provider } = await load(
    at,
    { far: { server: 'dev02', agents: ['vaulted'] } },
    { agents: [vaulted], vault: holding({ [HOST_TOKEN]: SECRET }) },
  );
  await provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana');

  expect(options.computers?.remote?.('docker-far.box')).toBe(true);
  expect(options.computers?.remote?.('box')).toBe(false);

  const spawn = await options.computers?.nested?.('docker-far.box', { plugins: ['@ahpd/agent-cofold'], cwd: at.dir, provider: 'vaulted' });
  // The box's Docker, and the vault's value beside the command and never in it.
  expect(spawn?.env?.DOCKER_HOST).toBe('ssh://dev02');
  expect(spawn?.env?.[BOX_TOKEN]).toBe(SECRET);
  expect(JSON.stringify(spawn?.args)).not.toContain(SECRET);
  // A path on this host names nothing in a machine on another box.
  expect(spawn?.args).not.toContain(at.dir);
  expect(spawn?.workingDirectory).not.toBe(at.dir);

  // And a command a tool runs there is given the value too.
  const tool = (options.tools ?? []).find((one) => one.definition.name === 'run_in_computer') as HostTool;
  await tool.run({ id: 'docker-far.box', command: 'env' }, hostCall({ provider: 'vaulted' }));
  const far = held(farFile(at.local)) as Held & { commands?: { env: Record<string, string>; dockerEnv: string[] }[] };
  expect(far.commands?.at(-1)?.env[BOX_TOKEN]).toBe(SECRET);
  expect(far.commands?.at(-1)?.dockerEnv).toContain('DOCKER_HOST');
  expect(JSON.stringify(far.calls)).not.toContain(SECRET);
});

it('hands a machine on a box\'s Docker the whole record of a record agent, by name', async () => {
  const at = files();
  const { options, provider } = await load(at, { far: { server: 'dev02' } });
  await provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana');

  const whole = { id: 'cofold', engine: 'cofold', owner: 'host' as const, name: 'Cofold', config: { apiKey: SECRET } };
  const bare = { ...whole, config: {} };
  const spawn = await options.computers?.nested?.('docker-far.box', { plugins: ['@ahpd/agent-cofold'], record: { whole, bare } });
  // The box's Docker takes the value from the environment it is run with, as
  // a vault value is, so the key is never in an argument.
  expect(JSON.parse(spawn?.env?.AHPD_AGENT_RECORD ?? '{}')).toEqual(whole);
  expect(spawn?.args).toContain('AHPD_AGENT_RECORD');
  expect(JSON.stringify(spawn?.args)).not.toContain(SECRET);
});

/*
 * A profile whose machines reach their models through this host's model
 * gateway: no key reaches the box, and a session's host inside is handed its
 * own token and the profile's URL by name.
 */

/** A token a nested start carries, as the SDK mints one. */
const GATEWAY_TOKEN = 'gw-token-0123456789abcdefghijklmnopqrstuvwxyz';
/** A key a profile names for the agent, which must stay on this host. */
const REAL_KEY = 'sk-real-provider-key';

/** An agent whose key and base URL are marked for the gateway. */
const keyed = (): Agent => agent('keyed', {
  key: { name: 'ANTHROPIC_API_KEY', gateway: 'key' },
  url: { name: 'ANTHROPIC_BASE_URL', gateway: 'url' },
  home: { name: 'KEYED_HOME', default: '/work' },
});

const gateway = { token: GATEWAY_TOKEN, keys: ['ANTHROPIC_API_KEY'], urls: ['ANTHROPIC_BASE_URL'], local: 'http://127.0.0.1:37537' };

it('hands a gateway machine on a box\'s Docker the token and the profile\'s URL by name, and none of the profile\'s key', async () => {
  const at = files();
  const { options, provider } = await load(at, {
    far: { server: 'dev02', agents: ['keyed'], modelGateway: true, modelGatewayUrl: 'https://gateway.example:8443/', needs: { key: REAL_KEY, url: 'https://api.example' } },
    plain: { server: 'dev02', agents: ['keyed'], needs: { key: REAL_KEY } },
  }, { agents: [keyed()] });
  await provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana');
  await provider.write('computer://other', said(JSON.stringify({ image: 'node:22', profile: 'plain' })), 'user:ana');

  expect(await options.computers?.modelGateway?.('docker-far.box')).toBe(true);
  expect(await options.computers?.modelGateway?.('docker-plain.other')).toBe(false);
  // The machine was made with neither the key nor the profile's base URL.
  expect(JSON.stringify(held(farFile(at.local)).calls.filter((one) => one.includes('box')))).not.toContain(REAL_KEY);
  expect(JSON.stringify(held(farFile(at.local)).calls.filter((one) => one.includes('box')))).not.toContain('api.example');

  const whole = { id: 'keyed', engine: 'keyed', owner: 'host' as const, name: 'Keyed', config: { apiKey: REAL_KEY } };
  const bare = { ...whole, config: {} };
  const spawn = await options.computers?.nested?.('docker-far.box', { plugins: ['@ahpd/agent-cofold'], provider: 'keyed', record: { whole, bare }, gateway });
  expect(spawn?.env?.ANTHROPIC_API_KEY).toBe(GATEWAY_TOKEN);
  expect(spawn?.env?.ANTHROPIC_BASE_URL).toBe('https://gateway.example:8443');
  expect(spawn?.env?.AHPD_GATEWAY_VARIABLES).toBe('ANTHROPIC_API_KEY,ANTHROPIC_BASE_URL');
  expect(spawn?.args).toEqual(expect.arrayContaining(['-e', 'ANTHROPIC_API_KEY']));
  // By name only: the token is in no argument, and the record has no secret.
  expect(JSON.stringify(spawn?.args)).not.toContain(GATEWAY_TOKEN);
  expect(JSON.parse(spawn?.env?.AHPD_AGENT_RECORD ?? '{}')).toEqual(bare);
  expect(JSON.stringify(spawn)).not.toContain(REAL_KEY);
  expect(spawn?.input).toBeUndefined();

  // A command a tool runs there is not given the key either.
  const tool = (options.tools ?? []).find((one) => one.definition.name === 'run_in_computer') as HostTool;
  await tool.run({ id: 'docker-far.box', command: 'env' }, hostCall({ provider: 'keyed' }));
  const far = held(farFile(at.local)) as Held & { commands?: { env: Record<string, string> }[] };
  expect(JSON.stringify(far.commands)).not.toContain(REAL_KEY);
});

it('refuses a gateway machine on a box\'s Docker whose profile names no URL, in a sentence', async () => {
  const at = files();
  const { options, provider } = await load(at, { far: { server: 'dev02', agents: ['keyed'], modelGateway: true } }, { agents: [keyed()] });
  await provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana');
  const started = options.computers?.nested?.('docker-far.box', { plugins: ['@ahpd/agent-cofold'], provider: 'keyed', gateway });
  await expect(started).rejects.toThrow('computer://docker-far.box reaches its models through this host\'s model gateway, and its profile names no modelGatewayUrl that its box reaches this host at');
  await expect(started).rejects.not.toThrow(GATEWAY_TOKEN);
});

it('starts a machine whose profile does not set modelGateway as it always did, whatever the start carries', async () => {
  const at = files();
  const { options, provider } = await load(at, { far: { server: 'dev02', agents: ['keyed'], needs: { key: REAL_KEY } } }, { agents: [keyed()] });
  await provider.write('computer://box', said(JSON.stringify({ image: 'node:22', profile: 'far' })), 'user:ana');
  const plain = await options.computers?.nested?.('docker-far.box', { plugins: ['@ahpd/agent-cofold'], provider: 'keyed' });
  const carried = await options.computers?.nested?.('docker-far.box', { plugins: ['@ahpd/agent-cofold'], provider: 'keyed', gateway });
  expect(carried).toEqual(plain);
  expect(JSON.stringify(carried)).not.toContain(GATEWAY_TOKEN);
});
