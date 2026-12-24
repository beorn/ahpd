import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { ROOT } from '../src/host.js';
import { fileSessions, memorySessions } from '../src/sessions/sessions.js';
import { memoryConversations } from '../src/conversations/memory.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { loggerOf } from '../src/log.js';
import { sdkVersion } from '../src/version.js';
import { builtServer, claude, hostTools, machine, resetSdk, sdk } from './support/host.js';
import { call, directory, host, withRole } from './users-gate-helpers.js';
import { WORK } from './support/work.js';
import type { ConversationStore } from '../src/types/conversations.js';
import type { SessionStore } from '../src/types/sessions.js';
import type { LoaderContext } from '../src/types/plugin.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * The host's group chats.
 *
 * A group is a session of the host's group agent, served where the host has a
 * group store, with no plugin. Its participants are the group record's; the
 * host writes the people among them into the session's `members`, which is
 * who sees and writes in it. Nothing but a person is let in.
 */

/** luiz makes the group; maria joins it; pedro is never in it. */
const PEOPLE = {
  luiz: ['session:read', 'session:write', 'chat:*'],
  maria: ['session:read', 'session:write', 'chat:*'],
  pedro: ['session:read', 'session:write', 'chat:*'],
} as const;

/** A host with the people, a group store and Claude, whose host tools a case calls as a model would. */
const hosting = (conversations: ConversationStore | 'none' = memoryConversations(), sessions: SessionStore = memorySessions()) => host({
  users: directory(Object.fromEntries(Object.entries(PEOPLE).map(([id, grants]) => [id, [...grants]]))),
  agents: [claude({ paths: [WORK] })],
  ...machine(),
  tools: hostTools(),
  path: WORK,
  sessions,
  ...(conversations === 'none' ? {} : { conversations }),
});

/** Wait by the clock until `check` holds. */
const until = async (check: () => boolean | Promise<boolean>): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!await check()) {
    if (Date.now() > end) throw new Error('still waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** A turn a person starts in a chat. */
const turn = (id: string, text: string, meta?: Record<string, unknown>) => ({
  type: 'chat/turnStarted', turnId: id, startedAt: new Date().toISOString(),
  message: { text, origin: { kind: 'user' }, ...(meta === undefined ? {} : { _meta: meta }) },
});

/** The session URIs a person lists. */
const listed = async (client: Awaited<ReturnType<typeof withRole>>['client']): Promise<string[]> => {
  const answer = await call(client, 'listSessions', { channel: ROOT }) as { result: { items: { resource: string }[] } };
  return answer.result.items.map((one) => one.resource);
};

/** luiz's group "Plans", with maria in it, and its chat, kept by its first message. */
const group = async (made: ReturnType<typeof hosting>, participants: unknown[] = [{ id: 'user:maria' }]) => {
  const luiz = await withRole(made, 'luiz');
  expect(await call(luiz.client, 'createSession', { channel: 'group:/g1', provider: 'conversation', config: { title: 'Plans', participants } })).toHaveProperty('result');
  const opened = await call(luiz.client, 'subscribe', { channel: 'group:/g1' }) as { result: { snapshot: { state: { defaultChat: string } } } };
  const chat = opened.result.snapshot.state.defaultChat;
  await call(luiz.client, 'subscribe', { channel: chat });
  await luiz.send(chat, turn('t0', 'welcome'));
  return { luiz, chat };
};

/** What a host tool in the newest Claude session answers, as its model would call it. */
const tool = async (name: string, input: unknown): Promise<string> => {
  const server = builtServer('host') as { tools: { name: string; handler: (input: unknown) => Promise<{ content: { text: string }[] }> }[] } | undefined;
  const found = server?.tools.find((one) => one.name === name);
  return String((await found?.handler(input))?.content[0]?.text);
};

it('lets a person make a group with no plugin, add a participant, and that person write in it', async () => {
  const groups = memoryConversations();
  const made = hosting(groups);
  const { chat } = await group(made);

  const maria = await withRole(made, 'maria');
  expect(await listed(maria.client)).toContain('group:/g1');
  expect(await call(maria.client, 'subscribe', { channel: chat })).toHaveProperty('result');
  await maria.send(chat, turn('t1', 'hello from maria', { 'ahpd.participant': 'user:luiz', 'ahpd.replyTo': 't0' }));
  await until(async () => (await groups.turns('g1')).length === 2);

  expect((await groups.read('g1'))?.participants).toEqual([{ id: 'user:luiz' }, { id: 'user:maria' }]);
  expect((await groups.read('g1'))?.head.title).toBe('Plans');
  const [first, second] = await groups.turns('g1');
  expect((first?.['message'] as { _meta: Record<string, unknown> })._meta['ahpd.participant']).toBe('user:luiz');
  // The participant is the one the host recorded, never the one a client wrote; the reply link is kept.
  expect((second?.['message'] as { _meta: Record<string, unknown> })._meta).toMatchObject({ 'ahpd.participant': 'user:maria', 'ahpd.replyTo': 't0' });
});

it('takes a person out of members when the owner takes them out of the participants', async () => {
  const made = hosting();
  const { luiz } = await group(made);
  const maria = await withRole(made, 'maria');
  expect(await listed(maria.client)).toContain('group:/g1');

  const heard = luiz.refused().length;
  await luiz.send('group:/g1', { type: 'session/configChanged', config: { participants: [{ id: 'user:luiz' }] } });
  expect(luiz.refused()).toHaveLength(heard);

  expect(await listed(maria.client)).not.toContain('group:/g1');
  expect(await call(maria.client, 'subscribe', { channel: 'group:/g1' })).toMatchObject({ code: -32009 });
});

it('keeps a person who is no participant out, from a client and through a host tool', async () => {
  const groups = memoryConversations();
  const made = hosting(groups);
  const { chat } = await group(made);

  const pedro = await withRole(made, 'pedro');
  expect(await listed(pedro.client)).not.toContain('group:/g1');
  expect(await call(pedro.client, 'subscribe', { channel: 'group:/g1' })).toMatchObject({ code: -32009 });
  await pedro.send(chat, turn('t9', 'let me in'));
  expect(pedro.refused()).toEqual([expect.stringContaining('@gate/session-others')]);

  // Pedro's own session, whose model asks the host's tools about the group.
  expect(await call(pedro.client, 'createSession', { channel: 'claude:/p1', provider: 'claude' })).toHaveProperty('result');
  const own = (await call(pedro.client, 'subscribe', { channel: 'claude:/p1' }) as { result: { snapshot: { state: { defaultChat: string } } } }).result.snapshot.state.defaultChat;
  await call(pedro.client, 'subscribe', { channel: own });
  // A turn of Pedro's, so the tools are called for him.
  await pedro.send(own, turn('p1', 'what is in the group?'));
  await until(() => sdk.said.includes('what is in the group?'));
  expect(await tool('get_session_context', { session: 'group:/g1', detail: 'full' })).not.toContain('welcome');
  expect(await tool('send_message', { session: 'group:/g1', message: 'from a tool' })).not.toMatch(/"action":"(sent|queued)"/);
  expect((await groups.turns('g1')).map((one) => (one['message'] as { text: string }).text)).toEqual(['welcome']);
});

it('lets only the owner change the participants, and no client set a group\'s members', async () => {
  const made = hosting();
  const { luiz } = await group(made);

  const maria = await withRole(made, 'maria');
  await maria.send('group:/g1', { type: 'session/configChanged', config: { participants: [{ id: 'user:maria' }, { id: 'user:pedro' }] } });
  expect(maria.refused()).toEqual([`group:/g1: Only the session's owner changes its participants`]);
  const heard = luiz.refused().length;
  await luiz.send('group:/g1', { type: 'session/configChanged', config: { members: ['user:pedro'] } });
  expect(luiz.refused().slice(heard)).toEqual([expect.stringContaining("A conversation's members follow its participants")]);
  const pedro = await withRole(made, 'pedro');
  expect(await listed(pedro.client)).not.toContain('group:/g1');

  // Nor at its making.
  expect(await call(luiz.client, 'createSession', { channel: 'group:/g2', provider: 'conversation', config: { members: ['user:pedro'] } }))
    .toMatchObject({ code: -32602, message: expect.stringContaining('follow its participants') });
});

it('lets nobody in for a participant that is no person', async () => {
  const groups = memoryConversations();
  const made = hosting(groups);
  await group(made, [{ id: 'bot:pedro', speaks: 'mention', reads: false }, { id: 'messaging:pedro', name: 'Pedro on WhatsApp' }]);

  expect((await groups.read('g1'))?.participants).toEqual([
    { id: 'user:luiz' }, { id: 'bot:pedro', speaks: 'mention', reads: false }, { id: 'messaging:pedro', name: 'Pedro on WhatsApp' },
  ]);
  const pedro = await withRole(made, 'pedro');
  expect(await listed(pedro.client)).not.toContain('group:/g1');
  expect(await call(pedro.client, 'subscribe', { channel: 'group:/g1' })).toMatchObject({ code: -32009 });
});

it('refuses participants of the wrong shape, and on a session that is no group', async () => {
  const made = hosting();
  const { luiz } = await group(made);
  const heard = luiz.refused().length;

  await luiz.send('group:/g1', { type: 'session/configChanged', config: { participants: [{ id: 'pedro' }] } });
  await luiz.send('group:/g1', { type: 'session/configChanged', config: { participants: [{ id: 'bot:x', speaks: 'shout' }] } });
  await luiz.send('group:/g1', { type: 'session/configChanged', config: { participants: [{ id: 'user:pedro', owner: true }] } });
  expect(luiz.refused().slice(heard)).toEqual([
    expect.stringContaining("A participant's id is <kind>:<id>"),
    expect.stringContaining('speaks is one of'),
    expect.stringContaining('owner is not something a participant has'),
  ]);
  expect(await call(luiz.client, 'createSession', { channel: 'claude:/c1', provider: 'claude', config: { participants: [] } }))
    .toMatchObject({ code: -32602, message: expect.stringContaining('only of a conversation') });
});

it('lists a group no message reached yet, to its participants', async () => {
  const made = hosting();
  const luiz = await withRole(made, 'luiz');
  expect(await call(luiz.client, 'createSession', { channel: 'group:/quiet', provider: 'conversation', config: { participants: [{ id: 'user:maria' }] } })).toHaveProperty('result');

  // A group is made with its people, and is no draft that waits for a first message.
  const maria = await withRole(made, 'maria');
  expect(await listed(maria.client)).toContain('group:/quiet');
  expect(await listed(luiz.client)).toContain('group:/quiet');
});

it('serves no group agent on a host with no group store', async () => {
  const made = hosting('none');
  const luiz = await withRole(made, 'luiz');

  const root = await call(luiz.client, 'subscribe', { channel: ROOT }) as { result: { snapshot: { state: { agents: { provider: string }[] } } } };
  expect(root.result.snapshot.state.agents.map((one) => one.provider)).toEqual(['claude']);
  const served = hosting();
  const someone = await withRole(served, 'luiz');
  const listedThere = await call(someone.client, 'subscribe', { channel: ROOT }) as { result: { snapshot: { state: { agents: { provider: string }[] } } } };
  expect(listedThere.result.snapshot.state.agents.map((one) => one.provider)).toEqual(['claude', 'conversation']);
});

it('keeps a group through a restart, its participants and its messages', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-groups-'));
  // One store for both hosts, as the daemon's files are.
  const groups = memoryConversations();
  const first = hosting(groups, fileSessions({ dir }));
  await group(first);
  await until(async () => (await groups.turns('g1')).length === 1);
  await first.close();

  const second = hosting(groups, fileSessions({ dir }));
  const maria = await withRole(second, 'maria');
  const opened = await call(maria.client, 'subscribe', { channel: 'group:/g1' }) as { result: { snapshot: { state: { defaultChat: string; title: string } } } };
  expect(opened.result.snapshot.state.title).toBe('Plans');
  const turns = await call(maria.client, 'subscribe', { channel: opened.result.snapshot.state.defaultChat }) as { result: { snapshot: { state: { turns: { message: { text: string } }[] } } } };
  expect(turns.result.snapshot.state.turns.map((one) => one.message.text)).toEqual(['welcome']);
  const pedro = await withRole(second, 'pedro');
  expect(await call(pedro.client, 'subscribe', { channel: 'group:/g1' })).toMatchObject({ code: -32009 });
});

it('takes the group store a plugin registers over the one it replaces', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-groups-plugin-'));
  const context: LoaderContext = { path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf(() => {}), say: () => {} };
  const store = memoryConversations();
  const { host: plugin, contribution } = pluginHost('rows', context);
  plugin.registerConversations(store, 'replace');
  const { options } = foldHostOptions({ path: dir, agents: [], conversations: memoryConversations() }, [contribution]);

  expect(options.conversations).toBe(store);
});
