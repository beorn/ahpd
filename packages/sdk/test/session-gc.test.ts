/*
 * A session no message reached goes once nobody wants it.
 *
 * As VS Code's agent service removes an unused draft: 30 s after its owner's
 * last client stopped watching it, and, where no client ever watched it, 90 s
 * after its create. It goes through `removeSession`, so its disposable machine
 * is let go as a `disposeSession` lets it go, and the log says why.
 *
 * What keeps one: a turn, a queued message, another person or a plugin still
 * watching it, a last watcher who is not its owner, and a subscribe within the
 * grace, as a client that reconnects makes.
 *
 * The clock is the host's `timer` and `now`: a timer fires once the case has
 * moved the clock past its time, and not before.
 */

import { expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { echo } from '../../../examples/echo/agent.js';
import { SESSION_CREATE_GRACE_MS, SESSION_GC_GRACE_MS } from '../src/host/sessiongc.js';
import type { Bag } from '../src/types/common.js';
import type { ComputerPort } from '../src/types/computers.js';
import type { HostOptions } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { Principal, Users } from '../src/types/users.js';

const DIR = '/tmp/ahpd-session-gc';

const peer = (): Peer => ({
  send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
});

const settle = async (times = 40): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

/** A clock a case moves: a timer fires once the clock has passed its time. */
const clock = () => {
  let at = Date.parse('2026-12-04T12:00:00Z');
  const armed = new Set<{ due: number; fire: () => void }>();
  return {
    now: (): Date => new Date(at),
    timer: (fire: () => void, ms: number): { cancel(): void } => {
      const one = { due: at + ms, fire };
      armed.add(one);
      return { cancel: () => { armed.delete(one); } };
    },
    /** Move the clock by `ms`, firing each timer that falls due, in order. */
    pass: async (ms: number): Promise<void> => {
      const end = at + ms;
      for (;;) {
        const next = [...armed].filter((one) => one.due <= end).sort((a, b) => a.due - b.due)[0];
        if (next === undefined) break;
        armed.delete(next);
        at = next.due;
        next.fire();
        await settle();
      }
      at = end;
      await settle();
    },
  };
};

const RECORD = { resource: 'ahpd://users', resource_name: 'ahpd users', authorization_servers: ['https://example.test/users'], required: false };

const person = (id: string, plugin?: string): Principal => ({
  id, roles: [], can: () => true, memberships: [], projects: [], teams: [], ...(plugin === undefined ? {} : { plugin }),
});
const ana = person('ana');
const bob = person('bob');
const hook = person('plugin:hook', 'hook');

const directory = (): Users => ({
  resource: RECORD,
  verify: async () => undefined,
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
  mint: async () => 'nonsense',
});

/** A port that makes every disposable source the machine `box`, and says each leave. */
const machines = (said: string[]): ComputerPort => ({
  how: async () => undefined,
  create: async () => 'box',
  enter: async (id, session) => { said.push(`enter ${id} ${session}`); },
  leave: async (id, session) => { said.push(`leave ${id} ${session}`); },
});

type Client = ReturnType<ReturnType<typeof createHost>['accept']>;

/** A host on the moved clock, with a disposable machine port, and a way in for each person. */
function serving(options: Partial<HostOptions> = {}) {
  const time = clock();
  const said: string[] = [];
  const lines: string[] = [];
  const host = createHost({
    path: DIR,
    agents: [echo({ path: DIR, pace: 0 })],
    computers: machines(said),
    onEvent: (line) => { lines.push(line); },
    now: time.now,
    timer: time.timer,
    ...options,
  });
  const join = async (principal?: Principal): Promise<Client> => {
    const client = host.accept(peer(), principal);
    await client.handle({
      method: 'initialize',
      params: { clientId: principal?.id ?? 'window', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] },
    });
    return client;
  };
  /** Whether the host still holds the session: a subscribe to a removed one is refused. */
  const holds = async (client: Client, uri: string): Promise<boolean> => {
    try {
      await client.handle({ method: 'subscribe', params: { channel: uri } });
      await client.handle({ method: 'unsubscribe', params: { channel: uri } });
      return true;
    }
    catch { return false; }
  };
  return { host, time, said, lines, join, holds };
}

const create = async (client: Client, uri: string, config: Record<string, unknown> = {}): Promise<void> => {
  await client.handle({ method: 'createSession', params: { channel: uri, provider: 'echo', config } });
  await settle();
};

/** Subscribe to a session and its default chat, answering the chat's URI. */
const watch = async (client: Client, uri: string): Promise<string> => {
  const opened = await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  return chat;
};

const unwatch = async (client: Client, uri: string, chat: string): Promise<void> => {
  await client.handle({ method: 'unsubscribe', params: { channel: chat } });
  await client.handle({ method: 'unsubscribe', params: { channel: uri } });
  await settle();
};

/** Whether the session is still served, read by a connection of its own that leaves at once. */
const alive = async (served: ReturnType<typeof serving>, uri: string, as?: Principal): Promise<boolean> => {
  const reader = await served.join(as);
  try { return await served.holds(reader, uri); }
  finally { reader.close(); await settle(); }
};

const removedFor = (lines: string[], uri: string): string[] => lines.filter((line) => line.includes(`removing the unused session ${uri}`));

it('removes a session 30 s after its owner stopped watching it, with its disposable machine', async () => {
  const served = serving();
  const client = await served.join();
  const uri = 'ahp-session:/left';
  await create(client, uri, { computer: 'disposable:box' });
  const chat = await watch(client, uri);
  await unwatch(client, uri, chat);

  await served.time.pass(SESSION_GC_GRACE_MS - 1_000);
  expect(removedFor(served.lines, uri)).toEqual([]);
  expect(served.said).toEqual([`enter box ${uri}`]);

  await served.time.pass(1_000);
  expect(removedFor(served.lines, uri)).toHaveLength(1);
  expect(removedFor(served.lines, uri)[0]).toContain("its owner's last client stopped watching it 30 s ago");
  expect(served.said).toEqual([`enter box ${uri}`, `leave box ${uri}`]);
  expect(await served.holds(client, uri)).toBe(false);
});

it('removes a session nobody watched or sent to 90 s after its create', async () => {
  const served = serving();
  const client = await served.join();
  const uri = 'ahp-session:/never-watched';
  await create(client, uri, { computer: 'disposable:box' });
  // The client that made it goes, as `ahpc session new` does.
  client.close();
  await settle();

  await served.time.pass(SESSION_CREATE_GRACE_MS - 1_000);
  expect(removedFor(served.lines, uri)).toEqual([]);

  await served.time.pass(1_000);
  expect(removedFor(served.lines, uri)[0]).toContain('no client watched it and no message reached it in the 90 s after its create');
  expect(served.said).toEqual([`enter box ${uri}`, `leave box ${uri}`]);
  expect(await alive(served, uri)).toBe(false);
});

it('removes a session 30 s after its owner\'s connection closed', async () => {
  const served = serving();
  const client = await served.join();
  const uri = 'ahp-session:/closed';
  await create(client, uri);
  await watch(client, uri);
  client.close();
  await settle();

  await served.time.pass(SESSION_GC_GRACE_MS);
  expect(removedFor(served.lines, uri)).toHaveLength(1);
});

it('keeps a session a message reached', async () => {
  const served = serving();
  const client = await served.join();
  const uri = 'ahp-session:/spoken';
  await create(client, uri);
  const chat = await watch(client, uri);
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chat, clientSeq: 0, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'hello', origin: { kind: 'user' } } } },
  });
  await settle();
  await unwatch(client, uri, chat);

  await served.time.pass(SESSION_CREATE_GRACE_MS + SESSION_GC_GRACE_MS);
  expect(removedFor(served.lines, uri)).toEqual([]);
  expect(await served.holds(client, uri)).toBe(true);
});

it('keeps a session that holds a queued message, and one whose queued message was taken back', async () => {
  const paused = new Set<string>();
  const served = serving({ pausedAgents: () => paused });
  const client = await served.join();
  const waiting = 'ahp-session:/queued';
  const withdrawn = 'ahp-session:/withdrawn';
  for (const uri of [waiting, withdrawn]) await create(client, uri);
  // Paused once they are made, so a queued message waits rather than becoming a turn.
  paused.add('echo');
  for (const uri of [waiting, withdrawn]) {
    const chat = await watch(client, uri);
    await client.handle({
      method: 'dispatchAction',
      params: { channel: chat, action: { type: 'chat/pendingMessageSet', kind: 'queued', id: 'q1', message: { text: 'later', origin: { kind: 'user' } } } },
    });
    await settle();
    if (uri === withdrawn) {
      await client.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/pendingMessageRemoved', kind: 'queued', id: 'q1' } } });
      await settle();
    }
    await unwatch(client, uri, chat);
  }

  await served.time.pass(SESSION_CREATE_GRACE_MS + SESSION_GC_GRACE_MS);
  expect(removedFor(served.lines, waiting)).toEqual([]);
  expect(removedFor(served.lines, withdrawn)).toEqual([]);
  expect(await served.holds(client, waiting)).toBe(true);
  expect(await served.holds(client, withdrawn)).toBe(true);
});

it('keeps a session another person or a plugin still watches', async () => {
  for (const other of [bob, hook]) {
    const served = serving({ users: directory() });
    const mine = await served.join(ana);
    const theirs = await served.join(other);
    const uri = `ahp-session:/shared-${other.id.replace(':', '-')}`;
    await create(mine, uri);
    await watch(theirs, uri);
    const chat = await watch(mine, uri);
    await unwatch(mine, uri, chat);

    await served.time.pass(SESSION_CREATE_GRACE_MS + SESSION_GC_GRACE_MS);
    expect(removedFor(served.lines, uri)).toEqual([]);
    expect(await served.holds(mine, uri)).toBe(true);
  }
});

it('keeps a session whose last watcher was not its owner', async () => {
  const served = serving({ users: directory() });
  const mine = await served.join(ana);
  const theirs = await served.join(bob);
  const uri = 'ahp-session:/not-the-owner';
  await create(mine, uri);
  const chat = await watch(theirs, uri);
  // Bob's watch called off the create timer, and his leaving starts none.
  await unwatch(theirs, uri, chat);

  await served.time.pass(SESSION_CREATE_GRACE_MS + SESSION_GC_GRACE_MS);
  expect(removedFor(served.lines, uri)).toEqual([]);
  expect(await served.holds(mine, uri)).toBe(true);
});

it('calls the timer off for a client that watches again within the grace', async () => {
  const served = serving();
  const client = await served.join();
  const uri = 'ahp-session:/back';
  await create(client, uri);
  let chat = await watch(client, uri);
  await unwatch(client, uri, chat);

  // Back inside the 30 s, as a client that reconnects subscribes again.
  await served.time.pass(SESSION_GC_GRACE_MS - 10_000);
  chat = await watch(client, uri);
  await served.time.pass(SESSION_CREATE_GRACE_MS);
  expect(removedFor(served.lines, uri)).toEqual([]);

  // And gone 30 s after it leaves again.
  await unwatch(client, uri, chat);
  await served.time.pass(SESSION_GC_GRACE_MS);
  expect(removedFor(served.lines, uri)).toHaveLength(1);
});

it('says nothing of a removed session to the root, since it was never announced', async () => {
  const notes: { method: string; params: Bag }[] = [];
  const served = serving();
  const client = served.host.accept({ ...peer(), notify: (method, params) => { notes.push({ method, params: params as Bag }); } });
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
  const uri = 'ahp-session:/silent';
  await create(client, uri);

  await served.time.pass(SESSION_CREATE_GRACE_MS);
  expect(removedFor(served.lines, uri)).toHaveLength(1);
  expect(notes.filter((one) => one.method === 'root/sessionRemoved' || one.method === 'root/sessionAdded')).toEqual([]);
});
