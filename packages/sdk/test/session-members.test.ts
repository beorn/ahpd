import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { ROOT } from '../src/host.js';
import { fileSessions, memorySessions } from '../src/sessions/sessions.js';
import { echo } from '../../../examples/echo/agent.js';
import { call, directory, host, root, withRole } from './users-gate-helpers.js';
import type { Agent } from '../src/types/agent.js';
import type { Session, TurnOptions } from '../src/types/session.js';
import type { SessionStore } from '../src/types/sessions.js';

/*
 * A session's member list.
 *
 * A session of an agent that declares `members` takes a `members` setting. A
 * person it names sees the session and writes in it as its owner does; only
 * the owner changes the list, and only the owner deletes the session. Any
 * other session takes no list at all.
 */

/** luiz owns the group; maria is a member; pedro is neither; boss holds every grant. */
const PEOPLE = {
  luiz: ['session:read', 'session:write', 'chat:*'],
  maria: ['session:read', 'session:write', 'chat:*'],
  pedro: ['session:read', 'session:write', 'chat:*'],
  boss: ['*:*'],
} as const;

/** What the group's backend was sent, with the sender the host named. */
type Sent = { text: string; sender: string | undefined };

/** An echo agent that declares members, refuses the member `bot:gone`, and keeps each send. */
const groupAgent = (sent: Sent[]): Agent => {
  const base = echo({ path: root, pace: 0 });
  return {
    ...base,
    provider: 'group',
    displayName: 'Group',
    members: true,
    create: (start) => {
      const session = base.create(start) as Session;
      const send = session.sendMessage.bind(session);
      return Object.assign(session, {
        setConfig: (key: string, value: unknown) => (key === 'members' && Array.isArray(value) && value.includes('bot:gone') ? 'There is no bot gone.' : true as const),
        sendMessage: (turnId: string, text: string, from?: never, attachments?: never, options?: TurnOptions) => {
          sent.push({ text, sender: options?.sender });
          return send(turnId, text, from, attachments, options);
        },
      });
    },
  };
};

/** A host with the people, the group agent and a plain one. */
const hosting = (sessions: SessionStore = memorySessions(), sent: Sent[] = [], agent: Agent = groupAgent(sent)) => host({
  users: directory(Object.fromEntries(Object.entries(PEOPLE).map(([id, grants]) => [id, [...grants]]))),
  agents: [agent, { ...echo({ path: root, pace: 0 }), provider: 'base', displayName: 'Base' }],
  sessions,
});

/** The session URIs a person lists. */
const listed = async (client: Awaited<ReturnType<typeof withRole>>['client']): Promise<string[]> => {
  const answer = await call(client, 'listSessions', { channel: ROOT }) as { result: { items: { resource: string }[] } };
  return answer.result.items.map((one) => one.resource);
};

/** A turn a person starts in a chat. */
const turn = (id: string, text: string) => ({ type: 'chat/turnStarted', turnId: id, startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } });

/** Wait by the clock until `check` holds. */
const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > end) throw new Error('still waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** luiz's group with maria in it, and its default chat. */
const group = async (made: ReturnType<typeof hosting>) => {
  const luiz = await withRole(made, 'luiz');
  expect(await call(luiz.client, 'createSession', { channel: 'group:/g1', provider: 'group', config: { members: ['user:maria'] } })).toHaveProperty('result');
  const opened = await call(luiz.client, 'subscribe', { channel: 'group:/g1' }) as { result: { snapshot: { state: { defaultChat: string } } } };
  const chat = opened.result.snapshot.state.defaultChat;
  // A session no message reached is provisional, and is kept with its first.
  await call(luiz.client, 'subscribe', { channel: chat });
  await luiz.send(chat, turn('t0', 'opening'));
  return { luiz, chat };
};

it('lets a member list, read and write the session, and keeps a person who is no member out', async () => {
  const sent: Sent[] = [];
  const made = hosting(memorySessions(), sent);
  const { chat } = await group(made);

  const maria = await withRole(made, 'maria');
  expect(await listed(maria.client)).toContain('group:/g1');
  expect(await call(maria.client, 'subscribe', { channel: 'group:/g1' })).toHaveProperty('result');
  expect(await call(maria.client, 'subscribe', { channel: chat })).toHaveProperty('result');
  await maria.send(chat, turn('t1', 'hello from maria'));
  await until(() => sent.some((one) => one.text === 'hello from maria'));
  expect(maria.refused()).toEqual([]);
  // The backend is told who wrote, as the host recorded it.
  expect(sent.find((one) => one.text === 'hello from maria')?.sender).toBe('user:maria');

  const pedro = await withRole(made, 'pedro');
  expect(await listed(pedro.client)).not.toContain('group:/g1');
  expect(await call(pedro.client, 'subscribe', { channel: 'group:/g1' })).toMatchObject({ code: -32009 });
  expect(await call(pedro.client, 'subscribe', { channel: chat })).toMatchObject({ code: -32009 });
  await pedro.send(chat, turn('t2', 'hello from pedro'));
  expect(pedro.refused()).toEqual([expect.stringContaining('@gate/session-others')]);
  expect(sent.some((one) => one.text === 'hello from pedro')).toBe(false);
});

it('lets only the owner, or a holder of every grant, change the list', async () => {
  const made = hosting();
  const { luiz } = await group(made);

  const maria = await withRole(made, 'maria');
  await maria.send('group:/g1', { type: 'session/configChanged', config: { members: ['user:maria', 'user:pedro'] } });
  expect(maria.refused()).toEqual([`group:/g1: Only the session's owner changes its members`]);
  const pedro = await withRole(made, 'pedro');
  expect(await listed(pedro.client)).not.toContain('group:/g1');

  // A refusal is said on the session's channel, so the owner heard maria's.
  const heard = luiz.refused().length;
  await luiz.send('group:/g1', { type: 'session/configChanged', config: { members: ['user:maria', 'user:pedro'] } });
  expect(luiz.refused()).toHaveLength(heard);
  expect(await listed(pedro.client)).toContain('group:/g1');

  const boss = await withRole(made, 'boss');
  await boss.send('group:/g1', { type: 'session/configChanged', config: { members: ['user:maria'] } });
  expect(boss.refused()).toEqual([]);
  expect(await listed(pedro.client)).not.toContain('group:/g1');
});

it('lets a member delete nothing', async () => {
  const made = hosting();
  await group(made);

  const maria = await withRole(made, 'maria');
  expect(await call(maria.client, 'disposeSession', { channel: 'group:/g1' })).toMatchObject({ code: -32009, message: "Only the session's owner can delete it." });
  expect(await listed(maria.client)).toContain('group:/g1');
});

it('refuses a list on a session whose agent takes no members', async () => {
  const made = hosting();
  const luiz = await withRole(made, 'luiz');

  expect(await call(luiz.client, 'createSession', { channel: 'base:/b1', provider: 'base', config: { members: ['user:maria'] } }))
    .toMatchObject({ code: -32602, message: expect.stringContaining('takes members') });
  expect(await call(luiz.client, 'createSession', { channel: 'base:/b2', provider: 'base' })).toHaveProperty('result');
  await luiz.send('base:/b2', { type: 'session/configChanged', config: { members: ['user:maria'] } });
  expect(luiz.refused()).toEqual([expect.stringContaining('takes members')]);
  const maria = await withRole(made, 'maria');
  expect(await listed(maria.client)).not.toContain('base:/b2');
});

it('refuses a list of the wrong shape, and an entry the agent refuses', async () => {
  const made = hosting();
  const { luiz } = await group(made);

  await luiz.send('group:/g1', { type: 'session/configChanged', config: { members: 'user:pedro' } });
  await luiz.send('group:/g1', { type: 'session/configChanged', config: { members: ['pedro'] } });
  await luiz.send('group:/g1', { type: 'session/configChanged', config: { members: ['user:pedro', 'bot:gone'] } });
  expect(luiz.refused()).toEqual([
    expect.stringContaining('takes a list'),
    expect.stringContaining('entries such as user:<id>'),
    expect.stringContaining('There is no bot gone.'),
  ]);
  const pedro = await withRole(made, 'pedro');
  expect(await listed(pedro.client)).not.toContain('group:/g1');
});

it('keeps the list with the session, so a restart keeps it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-members-'));
  // One backend for both hosts, whose catalogue still holds the session, as a backend's files would.
  const agent = groupAgent([]);
  const first = hosting(fileSessions({ dir }), [], agent);
  await group(first);
  await first.close();

  const store = fileSessions({ dir });
  expect(store.config('g1')).toMatchObject({ members: ['user:maria'] });
  const second = hosting(store, [], agent);
  const maria = await withRole(second, 'maria');
  expect(await call(maria.client, 'subscribe', { channel: 'group:/g1' })).toHaveProperty('result');
  const pedro = await withRole(second, 'pedro');
  expect(await call(pedro.client, 'subscribe', { channel: 'group:/g1' })).toMatchObject({ code: -32009 });
});
