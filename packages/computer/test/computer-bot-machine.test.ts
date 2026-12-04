import { PROCESS_CASE_MS, WAIT_MS } from '../../../tools/wait.ts';
import { machinePathOf } from '@ahpd/sdk';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { fileResources } from '../../sdk/src/resources/resources.js';
import { loadPlugins } from '../../server/src/plugins.js';
import { echo } from '../../../examples/echo/agent.js';
import { closeAll, keeping } from './support/closing.js';
import { clearFolder } from '../../../tools/holders.ts';
import type { Agent } from '../../sdk/src/types/agent.js';
import type { ComputerPort } from '../../sdk/src/types/computers.js';
import type { HostOptions } from '../../sdk/src/types/host.js';
import type { MachineNeed } from '../../sdk/src/types/machine.js';
import { stateVolumeOf } from '../src/runtime.js';

// Each scripted CLI call is a process of its own: see `PROCESS_CASE_MS`.
vi.setConfig({ testTimeout: PROCESS_CASE_MS });

/*
 * A bot's machine, as the computer plugin answers for it.
 *
 * The `docker` the runtime spawns is the scripted fixture, so what is under
 * test is what this package says about one value and what it asks Docker for:
 * where a bot's folder is, the machine kept for the bot, and its removal. No
 * daemon and no container.
 */

const REPO = join(import.meta.dirname, '../../..');
const SOURCE = './packages/computer/src/index.ts';
const FIXTURE = fileURLToPath(new URL('./fixtures/docker.mjs', import.meta.url));

let loose: string[] = [];
afterEach(async () => {
  await closeAll();
  for (const one of loose) clearFolder(one);
  loose = [];
});

const temp = (): string => {
  const made = mkdtempSync(join(tmpdir(), 'ahpd-bot-machine-'));
  loose.push(made);
  return made;
};

/** The fake docker's own record. */
interface Held {
  machines: { name: string; image: string; mounts?: string[]; labels?: Record<string, string>; state?: string }[];
  calls: string[][];
  commands?: { id: string; command: string[] }[];
  answers?: { when: string; out?: string; err?: string; code?: number }[];
  inputCommands?: string[];
}

const held = (state: string): Held => (existsSync(state)
  ? JSON.parse(readFileSync(state, 'utf8')) as Held
  : { machines: [], calls: [] });

const base = (more: Agent[] = []): HostOptions => ({
  path: '/tmp/computer-bot-machine',
  agents: [{ ...echo({ path: '/tmp/computer-bot-machine', pace: 0 }), provider: 'echo', displayName: 'Echo' } as Agent, ...more],
  resources: fileResources(),
});

/** An agent that declares these machine needs and starts nothing. */
const agent = (provider: string, needs: Record<string, MachineNeed>): Agent => ({
  provider,
  displayName: provider,
  schema: () => ({}),
  defaults: () => ({}),
  machine: () => needs,
  create: () => { throw new Error('not started in this test'); },
} as unknown as Agent);

/** The plugin over the fixture, with these profiles, and its port. */
const load = async (state: string, profiles: Record<string, unknown> = {}, agents: Agent[] = []): Promise<ComputerPort> => {
  const { options, problems } = await loadPlugins(
    [{
      name: SOURCE,
      options: { command: process.execPath, args: [FIXTURE], env: { DOCKER_FAKE_STATE: state }, profiles },
    }],
    { base: base(agents), configDir: temp(), cwd: REPO, log: () => {} },
  );
  keeping(options);
  expect(problems).toEqual([]);
  if (options.computers === undefined) throw new Error('no computers port');
  return options.computers;
};

const PROFILES = {
  docked: { image: 'node:22', disposable: true, sessionFolder: true },
  boxed: { image: 'node:22', disposable: true },
  plain: { image: 'node:22' },
};

it('answers where a bot\'s folder is for a profile, and refuses a profile it has not or makes nothing from', async () => {
  const dir = temp();
  const port = await load(join(dir, 'docker.json'), PROFILES);
  const asked = { keeper: 'bot:motion', folder: join(dir, 'bots', 'motion') };

  expect(await port.place?.('disposable:docked', asked)).toEqual({ folder: 'mounted' });
  // A local Docker profile with no `sessionFolder` is used as a VM is.
  expect(await port.place?.('disposable:boxed', asked)).toEqual({ folder: 'inside' });
  expect(await port.place?.('disposable:gone', asked)).toEqual({ refusal: 'This host has no profile called gone; it has docked, boxed, plain' });
  expect(await port.place?.('disposable:plain', asked)).toEqual({
    refusal: 'profile plain is not disposable, so no machine is made from it when a session starts; pick a running computer://<id> or a disposable profile',
  });
  expect(await port.place?.('box', asked)).toEqual({ refusal: 'box is not a machine; name disposable:<profile> or computer://<id>' });
});

it('answers a named machine by its mounts, and refuses one that is not there or is kept for another bot', async () => {
  const dir = temp();
  const state = join(dir, 'docker.json');
  const shared = join(dir, 'bots');
  mkdirSync(shared, { recursive: true });
  writeFileSync(state, JSON.stringify({
    machines: [
      { name: 'shared', image: 'node:22', mounts: [`${shared}:${machinePathOf(shared)}`] },
      { name: 'plain', image: 'node:22' },
      { name: 'kept', image: 'node:22', labels: { 'ahpd.keeper': 'bot:other' } },
    ],
    calls: [],
  }));
  const port = await load(state);
  const asked = { keeper: 'bot:motion', folder: join(shared, 'motion') };

  // A bind of the bots' root at its own path holds the bot's folder.
  expect(await port.place?.('computer://shared', asked)).toEqual({ folder: 'mounted' });
  // A machine that mounts nothing of it is used as a VM is, and not refused.
  expect(await port.place?.('computer://plain', asked)).toEqual({ folder: 'inside' });
  expect(await port.place?.('computer://nowhere', asked)).toEqual({ refusal: 'There is no computer called nowhere' });
  expect(await port.place?.('computer://kept', asked)).toEqual({
    refusal: 'computer://kept is kept for another bot, which is the only one it runs; name a machine of your own or a disposable profile',
  });
  // The machine's own bot is answered as any other.
  expect(await port.place?.('computer://kept', { ...asked, keeper: 'bot:other' })).toEqual({ folder: 'inside' });
  expect(held(state).machines).toHaveLength(3);
});

/** Wait by the clock until `check` holds, as long as `WAIT_MS` allows. */
const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((done) => { setTimeout(done, 20); });
  }
  throw new Error(`still waiting after ${String(WAIT_MS)} ms`);
};

it('runs every session of one bot in the machine kept for it, which no delay removes', async () => {
  const dir = temp();
  const state = join(dir, 'docker.json');
  const port = await load(state, { boxed: { image: 'node:22', disposable: true, disposableDelay: 1 } });
  const ask = { source: 'disposable:boxed', provider: 'echo', keeper: 'bot:motion', owner: 'user:ada' as const };

  const first = await port.create?.({ ...ask, session: 'ahp-session:/ada-and-motion' });
  const second = await port.create?.({ ...ask, session: 'ahp-session:/bea-and-motion' });
  expect(first).toBeDefined();
  expect(second).toBe(first);
  const machine = held(state).machines.find((one) => one.name === first);
  // Kept for the bot, its owner's, and not disposable.
  expect(machine?.labels).toMatchObject({ 'ahpd.keeper': 'bot:motion', 'ahpd.owner': 'user:ada' });
  expect(machine?.labels?.['ahpd.disposable']).toBeUndefined();
  expect(await port.keptMachine?.('bot:motion')).toBe(first);
  expect(await port.keeperOf?.(first as string)).toBe('bot:motion');

  // A machine of a session's own from the same profile goes after its delay;
  // by then the bot's machine has waited out the same delay and is still there.
  const own = await port.create?.({ source: 'disposable:boxed', provider: 'echo', session: 'ahp-session:/alone' });
  for (const [id, session] of [[first, 'ahp-session:/ada-and-motion'], [own, 'ahp-session:/alone']] as const) {
    await port.enter?.(id as string, session);
    await port.leave?.(id as string, session);
  }
  await until(() => !held(state).machines.some((one) => one.name === own));
  expect(held(state).machines.some((one) => one.name === first)).toBe(true);
});

it('removes the machine kept for a bot when the bot releases it, and leaves another bot\'s', async () => {
  const dir = temp();
  const state = join(dir, 'docker.json');
  const port = await load(state, PROFILES);
  const motion = await port.create?.({ source: 'disposable:boxed', provider: 'echo', session: 'ahp-session:/a', keeper: 'bot:motion' });
  const other = await port.create?.({ source: 'disposable:boxed', provider: 'echo', session: 'ahp-session:/b', keeper: 'bot:other' });
  expect(motion).not.toBe(other);

  await port.release?.('bot:motion');
  expect(held(state).machines.map((one) => one.name)).toEqual([other]);
  expect(await port.keptMachine?.('bot:motion')).toBeUndefined();
  // A record with no machine is nothing to do.
  await port.release?.('bot:nobody');
  expect(held(state).machines.map((one) => one.name)).toEqual([other]);
});

it('names the state volume of a bot\'s machine for the bot, so two bots of one owner keep two sign-ins', async () => {
  const dir = temp();
  const state = join(dir, 'docker.json');
  const port = await load(state, { boxed: { image: 'node:22', disposable: true } }, [agent('claude', { claudeState: { state: '/ahpd/claude' } })]);
  const ask = { source: 'disposable:boxed', provider: 'claude', owner: 'user:ada' as const };

  const motion = await port.create?.({ ...ask, session: 'ahp-session:/a', keeper: 'bot:motion' });
  const other = await port.create?.({ ...ask, session: 'ahp-session:/b', keeper: 'bot:other' });
  const runs = held(state).calls.filter((one) => one[0] === 'run').map((one) => one.join(' '));
  expect(runs).toHaveLength(2);
  const named = (keeper: string): string => stateVolumeOf({ profile: 'boxed', owner: keeper, id: '' }, 'claude');
  expect(runs[0]).toContain(named('bot:motion'));
  expect(runs[1]).toContain(named('bot:other'));
  expect(named('bot:motion')).toMatch(/^ahpd-state-boxed-bot-motion-claude-[0-9a-f]{8}$/);
  // Neither is the owner's own volume, and both machines are still the owner's to pay for.
  expect(runs.join(' ')).not.toContain(stateVolumeOf({ profile: 'boxed', owner: 'user:ada', id: '' }, 'claude'));
  for (const id of [motion, other]) {
    expect(held(state).machines.find((one) => one.name === id)?.labels?.['ahpd.owner']).toBe('user:ada');
  }
});

it('writes a file in a bot\'s machine with the path and the text as arguments, and reads one back or none', async () => {
  const dir = temp();
  const state = join(dir, 'docker.json');
  const port = await load(state, PROFILES);
  const id = await port.create?.({ source: 'disposable:boxed', provider: 'echo', session: 'ahp-session:/a', keeper: 'bot:motion' }) as string;
  const path = '/home/ada/.bots/motion/AGENTS.md';

  await port.writeFile?.(id, path, '# Motion\nIt\'s "quoted" and $HOME stays.\n');
  const wrote = held(state).commands?.at(-1);
  expect(wrote?.id).toBe(id);
  // Neither the path nor the text is a shell word: both are arguments.
  expect(wrote?.command.slice(0, 2)).toEqual(['sh', '-c']);
  expect(wrote?.command.slice(3)).toEqual(['sh', path, '# Motion\nIt\'s "quoted" and $HOME stays.\n']);

  const answer = (one: { out?: string; err?: string; code?: number }): void => {
    const now = held(state);
    writeFileSync(state, JSON.stringify({ ...now, answers: [{ when: 'cat --', ...one }] }));
  };
  answer({ out: '# Motion\n' });
  expect(await port.readFile?.(id, path)).toBe('# Motion\n');
  answer({ code: 3 });
  expect(await port.readFile?.(id, path)).toBeUndefined();
  answer({ code: 1, err: 'Permission denied' });
  await expect(port.readFile?.(id, path)).rejects.toThrow('Permission denied');
});
