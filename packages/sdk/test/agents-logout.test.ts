import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentsChannel } from '../src/agents/channel.js';
import { invokeOperation } from '../src/kinds/operations.js';
import { createHost } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { memoryRecords } from '../src/resources/records.js';
import { servedRecords } from '../src/resources/recordschannel.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, AgentSignInState, AgentSignOutRead, AgentVerifyRead } from '../src/types/agent.js';
import type { AgentView, ServedEngine } from '../src/types/agents.js';
import type { HostOptions, Users } from '../src/types/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * An agent record whose program takes ACP `logout`, and the person who signs
 * it out.
 *
 * The agent is a stand-in: its sign-in state, its verification and what its
 * sign-out answers are what each case sets, as agent-acp keeps them for a
 * program. No case spawns an agent, and no case signs a real account out. The
 * host is in this process, over a real users file, so the grants are the ones
 * the daemon checks.
 */

const URI = 'x-ahpd-agents://';
const ROOT = 'ahp-root://';
const SENTENCE = 'Mine cannot answer until the account it signs in as is verified.';

type Bag = Record<string, any>;

let home: string;
let usersFile: string;
/** Where the agent says its sign-in stands. */
let state: AgentSignInState | undefined;
/** The sentence the agent's verification alert says, or nothing. */
let pending: string | undefined;
/** Whether the agent answers an initialize read that advertises ACP `logout`. */
let offersSignOut = true;
/** What one run of the sign-out answers. */
let answers: AgentSignOutRead = { ok: true };
/** How many sign-outs the agent was asked to run. */
let runs = 0;
/** A sign-out the case holds open, so a second request meets it in flight. */
let answerLater: Promise<AgentSignOutRead> | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-logout-'));
  usersFile = join(home, 'users.json');
  writeFileSync(usersFile, JSON.stringify({
    roles: {
      maker: ['agent:list', 'agent:put', 'agent:remove'],
      admin: ['agent:list', 'agent:put', 'agent:remove', 'agent:host', 'config:change'],
    },
    users: [{ id: 'ad', roles: ['admin'] }, { id: 'cy', roles: ['maker'] }],
  }));
  state = undefined;
  pending = undefined;
  offersSignOut = true;
  answers = { ok: true };
  runs = 0;
  answerLater = undefined;
});
afterEach(() => { clearFolder(home); });

const engine = (): ServedEngine => ({
  name: 'checker',
  title: 'Checker',
  description: 'Answers what it is told.',
  schema: { type: 'object', properties: { target: { type: 'string' } } },
  by: 'test',
  open: (record: AgentView): Agent => ({
    ...echo({ path: home, pace: 0 }),
    provider: record.id,
    displayName: record.name,
    probe: async () => ({ models: [], customizations: [], commands: [] }),
    loginer: () => ({ program: '/bin/true', args: ['acp', '--login'] }),
    verifier: () => ({
      pending,
      read: async (): Promise<AgentVerifyRead> => ({ verified: pending === undefined }),
    }),
    signIn: () => ({ state, note: (next) => { state = next; } }),
    signOut: () => (offersSignOut
      ? {
        run: async (): Promise<AgentSignOutRead> => {
          runs += 1;
          const read = answerLater !== undefined ? await answerLater : answers;
          // A program that signed out no longer waits on a verification.
          if (read.ok) pending = undefined;
          return read;
        },
      }
      : undefined),
  }),
});

/** A host serving the agents channel over the one engine. */
async function served() {
  const keep = (): boolean => true;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation(keep);
  /** The ids the channel asked the host to probe again, in order. */
  const probedAgain: string[] = [];
  const collection = await memoryRecords().collection('agents', { format: 'json' });
  const engines = { checker: engine() };
  const users = fileUsers({ path: usersFile });
  let host: ReturnType<typeof createHost> | undefined;
  let wire: ReturnType<typeof servedRecords>;
  const hostOptions = (agents: Agent[]): HostOptions => ({
    path: home, agents, channels: wire.channels, methods: wire.methods, users, agentOwners: () => lists.owners(),
  });
  const lists = agentsChannel({
    collection,
    engines: () => engines,
    vault: () => undefined,
    check: () => {},
    refold: async (agents) => {
      if (host === undefined) throw new Error('no host yet');
      const refused = host.replace(hostOptions(agents));
      if (refused !== undefined) throw new Error(refused);
      return new Set(agents.map((one) => one.provider));
    },
    endSessionsOf: async (id) => { await host?.endSessionsOf(id); },
    probeAgain: (id) => { probedAgain.push(id); host?.probeAgain(id); },
  });
  wire = servedRecords('ahpd', [lists.channel], {
    ...lists.methods,
    'x-ahpd/invokeOperation': invokeOperation({ channels: () => ({ [URI]: lists.operations }), check: () => {} }),
  });
  host = createHost(hostOptions([]));
  await lists.openAll();
  return { host, users, probedAgain, close: async () => { await host?.close(); vi.restoreAllMocks(); } };
}

/** A client signed in as `id`, with its rows, operations and calls. */
const as = async (host: ReturnType<typeof createHost>, users: Users, id: string) => {
  const token = await users.mint(id);
  const client = host.accept({
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {}, notify: () => {},
  });
  await client.handle({ method: 'initialize', params: { clientId: id, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: users.resource.resource, token } });
  const call = async (method: string, params: Bag): Promise<Bag> => client.handle({ method, params }).then(
    (result) => ({ result: result as Bag }),
    (error: { code: number; message: string }) => ({ code: error.code, message: error.message }),
  );
  const row = async (): Promise<Bag | undefined> => {
    const answered = await call('subscribe', { channel: URI }) as Bag;
    const records = (answered['result'] as Bag)['snapshot'].state.records as { id: string; record: Bag }[];
    return records.find((one) => one.id === 'mine')?.record;
  };
  const operations = async (): Promise<Record<string, Bag>> => {
    const answered = await call('subscribe', { channel: URI }) as Bag;
    const listed = (answered['result'] as Bag)['snapshot'].state.operations as Bag[];
    return Object.fromEntries(listed.map((one) => [one['id'], one]));
  };
  const logOut = (via: 'operation' | 'command' = 'operation') => (via === 'operation'
    ? call('x-ahpd/invokeOperation', { channel: URI, operationId: 'logout', target: { id: 'mine' } })
    : call('x-ahpd/agents/logout', { id: 'mine' }));
  return { call, row, operations, logOut };
};

const until = async (check: () => boolean | Promise<boolean>, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => { setTimeout(done, 10); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

const put = { id: 'mine', engine: 'checker', owner: 'host', name: 'Mine', config: { target: 'a' } };

describe.skipIf(!posix)('an agent row signs its program out', () => {
  it('lists logout with config:change and Sign out, and offers it only while signed in and answered', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const listed = await ad.operations();
    expect(listed['logout']).toMatchObject({
      label: 'Sign out',
      grant: 'config:change',
      confirmation: expect.stringContaining("daemon user's"),
    });
    state = 'ready';
    expect((await ad.row())?.['operations']).toContain('logout');
    state = 'verify';
    pending = SENTENCE;
    expect((await ad.row())?.['operations']).toContain('logout');
    state = 'required';
    pending = undefined;
    expect((await ad.row())?.['operations']).not.toContain('logout');
    state = undefined;
    expect((await ad.row())?.['operations']).not.toContain('logout');
    state = 'ready';
    offersSignOut = false;
    expect((await ad.row())?.['operations']).not.toContain('logout');
    offersSignOut = true;
    await ad.call('x-ahpd/agents/disable', { id: 'mine' });
    expect((await ad.row())?.['operations']).not.toContain('logout');
    await close();
  });

  it('refuses a caller without config:change, and never runs the sign-out', async () => {
    state = 'ready';
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    const cy = await as(host, users, 'cy');
    await ad.call('x-ahpd/agents/put', put);
    expect(await cy.logOut()).toMatchObject({ code: -32009 });
    expect(await cy.logOut('command')).toMatchObject({ code: -32009 });
    expect(runs).toBe(0);
    await close();
  });

  it('answers ok and the row, drops the verify alert, moves signIn to required and probes again', async () => {
    state = 'verify';
    pending = SENTENCE;
    const { host, users, probedAgain, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    expect((await ad.row())?.['signIn']).toBe('verify');
    const answer = await ad.logOut() as Bag;
    expect(answer['result']).toMatchObject({ ok: true });
    expect(answer['result']['row']).toMatchObject({ signIn: 'required' });
    expect(answer['result']['row']['operations']).not.toContain('logout');
    expect(answer['result']['row']['operations']).not.toContain('verify');
    expect(answer['result']['row']['alerts']).toBeUndefined();
    expect(probedAgain).toContain('mine');
    await close();
  });

  it('answers a failure and raises one logout alert, leaving the sign-in as it was', async () => {
    state = 'ready';
    answers = { ok: false, reason: 'timed out' };
    const { host, users, probedAgain, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const answer = await ad.logOut() as Bag;
    expect(answer['result']).toMatchObject({ ok: false, reason: 'timed out' });
    expect(answer['result']['row']).toMatchObject({ signIn: 'ready' });
    expect(answer['result']['row']['alerts']).toEqual([expect.objectContaining({ ref: 'logout', text: 'The sign-out failed: timed out' })]);
    expect(probedAgain).not.toContain('mine');
    await close();
  });

  it('refuses a second sign-out of the record while one runs', async () => {
    state = 'ready';
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    let release: (read: AgentSignOutRead) => void = () => {};
    answerLater = new Promise((done) => { release = done; });
    const first = ad.logOut();
    await until(() => runs === 1);
    expect(await ad.logOut()).toMatchObject({ code: -32602, message: 'A sign-out of mine is already running.' });
    release({ ok: true });
    expect(await first).toMatchObject({ result: { ok: true } });
    await close();
  });

  it('refuses a record that is off, and one whose program says no sign-out', async () => {
    state = 'ready';
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    await ad.call('x-ahpd/agents/disable', { id: 'mine' });
    // The fixed command skips the offer gate, so it reaches logoutOne's own words.
    expect(await ad.logOut('command')).toMatchObject({ code: -32602, message: 'mine is turned off, so nothing signs out for it.' });
    await ad.call('x-ahpd/agents/enable', { id: 'mine' });
    offersSignOut = false;
    expect(await ad.logOut('command')).toMatchObject({ code: -32602, message: "mine's program says it takes no sign-out." });
    expect(runs).toBe(0);
    await close();
  });
});
