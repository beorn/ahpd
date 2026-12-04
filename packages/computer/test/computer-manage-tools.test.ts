import { expect, it } from 'vitest';
import { computerTools } from '../src/tools.js';
import type { ComputerProvider } from '../src/provider.js';
import type { ComputerRuntime, Machine, Ownership } from '../src/runtime.js';
import type { ToolCall } from '../../sdk/src/types/host.js';

/*
 * The tools that make, start, stop and remove a computer, and the sessionless
 * `run_in_computer`: each asks the grant its method asks, reaches the machines
 * the caller may use, and sends the catalogue's change.
 */

const owners: Record<string, { owner?: string; team?: string }> = {
  mine: { owner: 'user:ana' },
  teams: { owner: 'user:bob', team: 'ops' },
  hosts: {},
  theirs: { owner: 'user:bob' },
};

const log: string[] = [];

const runtime = {
  list: async (): Promise<Machine[]> => Object.keys(owners).map((id) => ({ id, image: 'debian:bookworm-slim', status: 'Up', created: '' })),
  owner: async (id: string): Promise<Ownership | undefined> => {
    const one = owners[id];
    return one === undefined ? undefined : { ...(one.owner === undefined ? {} : { owner: one.owner as never }), ...(one.team === undefined ? {} : { team: one.team }) };
  },
  exec: async (id: string, command: string[]) => {
    log.push(`exec ${id} ${command.join(' ')}`);
    return { output: 'hello', code: 0 };
  },
} as unknown as ComputerRuntime;

const provider = {
  create: async (name: string, body: { data: string }, owner?: string) => {
    if (name === 'bad') throw new Error('bad is not a manifest this host accepts');
    log.push(`create ${name} ${body.data} ${owner ?? '-'}`);
  },
  setState: async (name: string, state: string) => { log.push(`state ${name} ${state}`); },
  destroy: async (name: string, owner?: string) => { log.push(`destroy ${name} ${owner ?? '-'}`); },
} as unknown as ComputerProvider;

const tools = computerTools(
  runtime,
  { image: 'debian:bookworm-slim', label: 'ahpd.computer=1', max: 4, prefix: 'box' },
  { provider, refresh: async () => { log.push('refresh'); } },
);
const by = (name: string) => tools.find((one) => one.definition.name === name)!;

/** A call with no session behind it, by a person who holds the grants in `held`, on some teams. */
const call = (person: string, held: string[] = ['computer:put', 'computer:delete'], teams: string[] = []): ToolCall => ({
  person: () => person,
  may: (grant: string) => held.includes(grant),
  refusal: (grant: string) => `${person} may not ${grant}`,
  teams: () => teams,
}) as unknown as ToolCall;

it('declares every change tool sessionless, with the grant its method asks', () => {
  const grants = Object.fromEntries(
    ['create_computer', 'start_computer', 'stop_computer', 'remove_computer', 'run_in_computer']
      .map((name) => [name, [by(name).sessionless, (by(name) as { grant?: string }).grant]]),
  );
  expect(grants).toEqual({
    create_computer: [true, 'computer:put'],
    start_computer: [true, 'computer:put'],
    stop_computer: [true, 'computer:put'],
    remove_computer: [true, 'computer:delete'],
    run_in_computer: [true, 'computer:put'],
  });
});

it('makes a computer from a manifest as the caller, and sends the change', async () => {
  log.length = 0;
  const answer = await by('create_computer').run({ name: 'fresh', manifest: { image: 'node:22' } }, call('user:ana'));
  expect(String(answer)).toContain('computer://fresh is running');
  expect(log).toEqual(['create fresh {"image":"node:22"} user:ana', 'refresh']);
  log.length = 0;
  await by('create_computer').run({ name: 'plain' }, call('host'));
  expect(log).toEqual(['create plain  -', 'refresh']);
});

it('says why a create was refused, and refuses a name a URI cannot hold', async () => {
  log.length = 0;
  expect(await by('create_computer').run({ name: 'bad' }, call('user:ana'))).toBe('bad is not a manifest this host accepts');
  expect(String(await by('create_computer').run({ name: 'a/b' }, call('user:ana')))).toContain('no / or ?');
  expect(String(await by('create_computer').run({}, call('user:ana')))).toContain('Which computer?');
  expect(log).toEqual([]);
});

it('starts and stops a computer the caller may use', async () => {
  log.length = 0;
  expect(await by('stop_computer').run({ name: 'mine' }, call('user:ana'))).toBe('computer://mine is stopped.');
  expect(await by('start_computer').run({ name: 'teams' }, call('user:ana', ['computer:put'], ['ops']))).toBe('computer://teams is running.');
  expect(await by('start_computer').run({ name: 'hosts' }, call('user:ana'))).toBe('computer://hosts is running.');
  expect(log).toEqual(['state mine stopped', 'refresh', 'state teams running', 'refresh', 'state hosts running', 'refresh']);
});

it('removes a computer the caller may use, and says another person\'s is not there', async () => {
  log.length = 0;
  expect(await by('remove_computer').run({ name: 'mine' }, call('user:ana'))).toBe('mine is gone.');
  expect(log).toEqual(['destroy mine user:ana', 'refresh']);
  log.length = 0;
  for (const name of ['start_computer', 'stop_computer', 'remove_computer']) {
    expect(await by(name).run({ name: 'theirs' }, call('user:ana'))).toBe('There is no computer called theirs.');
  }
  expect(log).toEqual([]);
});

it('refuses each tool to a caller without its grant', async () => {
  log.length = 0;
  expect(await by('create_computer').run({ name: 'x' }, call('user:ana', ['computer:delete']))).toBe('user:ana may not computer:put');
  expect(await by('start_computer').run({ name: 'mine' }, call('user:ana', []))).toBe('user:ana may not computer:put');
  expect(await by('stop_computer').run({ name: 'mine' }, call('user:ana', ['computer:delete']))).toBe('user:ana may not computer:put');
  expect(await by('remove_computer').run({ name: 'mine' }, call('user:ana', ['computer:put']))).toBe('user:ana may not computer:delete');
  expect(await by('run_in_computer').run({ id: 'mine', command: 'ls' }, call('user:ana', ['computer:delete']))).toBe('user:ana may not computer:put');
  expect(log).toEqual([]);
});

it('runs a command in a computer the caller may use, with no session behind the call', async () => {
  log.length = 0;
  expect(await by('run_in_computer').run({ id: 'mine', command: 'echo hi' }, call('user:ana'))).toBe('hello\n\nexit 0');
  expect(log).toEqual(['exec mine sh -lc echo hi']);
  expect(await by('run_in_computer').run({ id: 'theirs', command: 'ls' }, call('user:ana'))).toBe('There is no computer called theirs.');
});

it('offers no change tool when no provider is given', () => {
  const bare = computerTools(runtime, { image: 'debian:bookworm-slim', label: 'ahpd.computer=1', max: 4, prefix: 'box' });
  expect(bare.map((one) => one.definition.name)).toEqual([
    'list_computers', 'get_computer', 'request_disposable_computer', 'release_computer', 'run_in_computer',
  ]);
});
