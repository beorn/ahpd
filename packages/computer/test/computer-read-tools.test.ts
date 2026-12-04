import { expect, it } from 'vitest';
import { computerTools } from '../src/tools.js';
import type { ComputerRuntime, Machine, Ownership } from '../src/runtime.js';
import type { ToolCall } from '../../sdk/src/types/host.js';

/*
 * `list_computers` and `get_computer`: sessionless tools that ask
 * `computer:get` and reach the machines the caller may use, which are their
 * own, their team's and the host's.
 */

const machines: Record<string, { owner?: string; team?: string; state: 'running' | 'stopped' }> = {
  mine: { owner: 'user:ana', state: 'running' },
  teams: { owner: 'user:bob', team: 'ops', state: 'stopped' },
  hosts: { state: 'running' },
  theirs: { owner: 'user:bob', state: 'running' },
};

const runtime = {
  list: async (): Promise<Machine[]> => Object.keys(machines).map((id) => ({ id, image: 'debian:bookworm-slim', status: 'Up', created: '2026-12-03T00:00:00Z' })),
  owner: async (id: string): Promise<Ownership | undefined> => {
    const one = machines[id];
    if (one === undefined) return undefined;
    return { ...(one.owner === undefined ? {} : { owner: one.owner as never }), ...(one.team === undefined ? {} : { team: one.team }) };
  },
  state: async (id: string) => machines[id]?.state,
} as unknown as ComputerRuntime;

const tools = computerTools(runtime, {
  image: 'debian:bookworm-slim', label: 'ahpd.computer=1', max: 4, prefix: 'box',
  sessionsOf: (id) => (id === 'mine' ? ['ahp-session:/one'] : []),
});
const by = (name: string) => tools.find((one) => one.definition.name === name)!;

/** A call by a person who may or may not read, on some teams; no session behind it. */
const call = (person: string, may = true, teams: string[] = []): ToolCall => ({
  person: () => person,
  may: () => may,
  refusal: (grant: string) => `${person} may not ${grant}`,
  teams: () => teams,
}) as unknown as ToolCall;

it('declares both reading tools sessionless, read-only and behind computer:get', () => {
  for (const name of ['list_computers', 'get_computer']) {
    expect(by(name)).toMatchObject({ sessionless: true, grant: 'computer:get', definition: { annotations: { readOnlyHint: true } } });
  }
});

it('lists a person their own, their team\'s and the host\'s, and not another person\'s', async () => {
  const answer = JSON.parse(String(await by('list_computers').run({}, call('user:ana', true, ['ops'])))) as { computers: { id: string; owner?: string; team?: string }[] };
  expect(answer.computers.map((one) => one.id)).toEqual(['mine', 'teams', 'hosts']);
  expect(answer.computers[1]).toMatchObject({ owner: 'user:bob', team: 'ops', uri: 'computer://teams' });
  const alone = JSON.parse(String(await by('list_computers').run({}, call('user:ana')))) as { computers: { id: string }[] };
  expect(alone.computers.map((one) => one.id)).toEqual(['mine', 'hosts']);
});

it('lists every machine to the host\'s own call', async () => {
  const answer = JSON.parse(String(await by('list_computers').run({}, call('host')))) as { computers: { id: string }[] };
  expect(answer.computers).toHaveLength(4);
});

it('reads one machine\'s state and the sessions inside it', async () => {
  const mine = JSON.parse(String(await by('get_computer').run({ id: 'mine' }, call('user:ana')))) as Record<string, unknown>;
  expect(mine).toMatchObject({ id: 'mine', state: 'running', status: 'Up', sessions: ['ahp-session:/one'] });
  const stopped = JSON.parse(String(await by('get_computer').run({ id: 'teams' }, call('user:ana', true, ['ops'])))) as Record<string, unknown>;
  expect(stopped).toMatchObject({ state: 'stopped', team: 'ops', sessions: [] });
});

it('says there is no computer for another person\'s, and asks for a name', async () => {
  expect(await by('get_computer').run({ id: 'theirs' }, call('user:ana'))).toBe('There is no computer called theirs.');
  expect(await by('get_computer').run({ id: 'nowhere' }, call('user:ana'))).toBe('There is no computer called nowhere.');
  expect(String(await by('get_computer').run({}, call('user:ana')))).toContain('Which computer?');
});

it('refuses both tools to a caller without computer:get', async () => {
  expect(await by('list_computers').run({}, call('user:ana', false))).toBe('user:ana may not computer:get');
  expect(await by('get_computer').run({ id: 'mine' }, call('user:ana', false))).toBe('user:ana may not computer:get');
});
