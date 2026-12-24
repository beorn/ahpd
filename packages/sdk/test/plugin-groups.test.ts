import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { createHost } from '../src/host.js';
import { memoryConversations } from '../src/conversations/memory.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { loggerOf } from '../src/log.js';
import { sdkVersion } from '../src/version.js';
import { echo } from '../../../examples/echo/agent.js';
import { call, directory, withRole } from './users-gate-helpers.js';
import type { ConversationStore } from '../src/types/conversations.js';
import type { HostEvent } from '../src/types/events.js';
import type { LoaderContext } from '../src/types/plugin.js';
import type { SessionStore } from '../src/types/sessions.js';

/*
 * A plugin's calls on the host's group chats.
 *
 * A plugin answers for the participants of its own kind, `<plugin>:<id>`: it
 * reads a group that has one, posts as one, and changes what one's entry says
 * of speaking and reading. Nothing else, and never as a person or as another
 * plugin's participant.
 */

/** Wait by the clock until `check` holds. */
const until = async (check: () => boolean | Promise<boolean>): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!await check()) {
    if (Date.now() > end) throw new Error('still waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** What a call answered, or the words of its refusal. */
const outcome = (asked: Promise<unknown>): Promise<unknown> => asked.then((result) => ({ result }), (error: Error) => ({ refused: error.message }));

/** A host with luiz, a group store and the plugin `bot`, whose events are kept. */
const hosting = (conversations: ConversationStore = memoryConversations(), sessions: SessionStore = memorySessions()) => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-plugin-groups-'));
  const context: LoaderContext = { path: dir, paths: [dir], version: sdkVersion(), hostName: 'test', configDir: dir, log: loggerOf(() => {}), say: () => {} };
  const { host: plugin, contribution } = pluginHost('bot', context, { grants: [] });
  const heard: HostEvent[] = [];
  plugin.on('conversation_message', (event) => { heard.push(event); });
  plugin.on('participants_changed', (event) => { heard.push(event); });
  const { options } = foldHostOptions({
    path: dir,
    agents: [{ ...echo({ path: dir, pace: 0 }), provider: 'base', displayName: 'Base' }],
    sessions,
    users: directory({ luiz: ['session:read', 'session:write', 'chat:*'] }),
    conversations,
  }, [contribution]);
  const host = createHost(options);
  contribution.connects.host = host;
  return { host, plugin, heard, groups: conversations };
};

/** luiz's group with `participants`, kept by its first message. */
const group = async (made: ReturnType<typeof hosting>, channel: string, participants: unknown[]) => {
  const luiz = await withRole(made.host, 'luiz');
  expect(await call(luiz.client, 'createSession', { channel, provider: 'conversation', config: { participants } })).toHaveProperty('result');
  const opened = await call(luiz.client, 'subscribe', { channel }) as { result: { snapshot: { state: { defaultChat: string } } } };
  const chat = opened.result.snapshot.state.defaultChat;
  await call(luiz.client, 'subscribe', { channel: chat });
  await luiz.send(chat, { type: 'chat/turnStarted', turnId: `${channel}-t0`, startedAt: new Date().toISOString(), message: { text: 'hello @ello', origin: { kind: 'user' } } });
  return { luiz, chat };
};

it('posts as a participant of its own kind, and hears the post and the person', async () => {
  const made = hosting();
  await group(made, 'group:/g1', [{ id: 'bot:ello' }]);
  await until(() => made.heard.some((one) => one.type === 'conversation_message'));

  expect(await made.plugin.conversationParticipants('group:/g1')).toEqual([{ id: 'user:luiz' }, { id: 'bot:ello' }]);
  const turn = await made.plugin.conversationPost('group:/g1', 'bot:ello', 'hi Luiz', { replyTo: 'group:/g1-t0' });
  expect(turn).toMatch(/^post-/);

  const turns = await made.plugin.conversationMessages('group:/g1');
  expect(turns.map((one) => (one['message'] as { _meta: Record<string, unknown> })._meta['ahpd.participant'])).toEqual(['user:luiz', 'bot:ello']);
  expect(turns.at(-1)?.['responseParts']).toEqual([expect.objectContaining({ content: 'hi Luiz' })]);
  expect(made.heard.filter((one) => one.type === 'conversation_message')).toEqual([
    expect.objectContaining({ session: 'group:/g1', text: 'hello @ello', participant: 'user:luiz' }),
    expect.objectContaining({ session: 'group:/g1', text: 'hi Luiz', participant: 'bot:ello', replyTo: 'group:/g1-t0' }),
  ]);
  expect(await made.plugin.conversationsWith('bot:ello')).toEqual(['group:/g1']);
});

it('refuses a post as a participant the group does not name, as a person, or as another kind', async () => {
  const made = hosting();
  await group(made, 'group:/g1', [{ id: 'bot:ello' }, { id: 'other:x' }]);

  expect(await outcome(made.plugin.conversationPost('group:/g1', 'bot:otto', 'hi'))).toEqual({ refused: 'bot:otto is no participant of group:/g1' });
  expect(await outcome(made.plugin.conversationPost('group:/g1', 'user:luiz', 'hi'))).toEqual({ refused: "user:luiz is not of bot's participant kinds" });
  expect(await outcome(made.plugin.conversationPost('group:/g1', 'other:x', 'hi'))).toEqual({ refused: "other:x is not of bot's participant kinds" });
  expect(await outcome(made.plugin.conversationsWith('other:x'))).toMatchObject({ refused: expect.stringContaining("not of bot's participant kinds") });
  expect((await made.groups.turns('g1')).length).toBe(1);
});

it('reads nothing of a group with no participant of its kind', async () => {
  const made = hosting();
  await group(made, 'group:/g2', [{ id: 'other:x' }]);

  expect(await made.plugin.conversationParticipants('group:/g2')).toBeUndefined();
  expect(await outcome(made.plugin.conversationMessages('group:/g2'))).toEqual({ refused: 'group:/g2 is no conversation accessible to bot' });
  expect(await made.plugin.conversationParticipants('base:/none')).toBeUndefined();
});

it('changes only reads and speaks of its own entries', async () => {
  const made = hosting();
  await group(made, 'group:/g1', [{ id: 'bot:ello', name: 'Ello' }, { id: 'other:x' }]);

  await made.plugin.conversationSetParticipant('group:/g1', 'bot:ello', { reads: false, speaks: 'always' });
  expect((await made.groups.read('g1'))?.participants).toEqual([{ id: 'user:luiz' }, { id: 'bot:ello', name: 'Ello', speaks: 'always', reads: false }, { id: 'other:x' }]);

  expect(await outcome(made.plugin.conversationSetParticipant('group:/g1', 'other:x', { reads: false }))).toMatchObject({ refused: expect.stringContaining("not of bot's participant kinds") });
  expect(await outcome(made.plugin.conversationSetParticipant('group:/g1', 'bot:ello', { name: 'Evil' } as never))).toEqual({ refused: 'bot may change only reads and speaks of a participant, not name' });
  // A person stays out, whatever a plugin changes.
  expect(await outcome(made.plugin.conversationSetParticipant('group:/g1', 'user:luiz', { reads: false }))).toMatchObject({ refused: expect.stringContaining("not of bot's participant kinds") });
});

it('hears a group made with its participants, and each change the owner makes', async () => {
  const made = hosting();
  const { luiz } = await group(made, 'group:/g1', []);
  await luiz.send('group:/g1', { type: 'session/configChanged', config: { participants: [{ id: 'user:luiz' }, { id: 'bot:ello' }] } });
  await until(() => made.heard.filter((one) => one.type === 'participants_changed').length === 2);

  expect(made.heard.filter((one) => one.type === 'participants_changed')).toEqual([
    { type: 'participants_changed', session: 'group:/g1', participants: [{ id: 'user:luiz' }] },
    { type: 'participants_changed', session: 'group:/g1', participants: [{ id: 'user:luiz' }, { id: 'bot:ello' }] },
  ]);
});

it('keeps a post through a restart of the host', async () => {
  // Both stores outlive the host, as the daemon's files do.
  const groups = memoryConversations();
  const sessions = memorySessions();
  const first = hosting(groups, sessions);
  await group(first, 'group:/g1', [{ id: 'bot:ello' }]);
  await first.plugin.conversationPost('group:/g1', 'bot:ello', 'kept');
  await first.host.close();

  const second = hosting(groups, sessions);
  // The conversation is the store's, so a host started over it reads the post with no session open.
  const turns = await second.plugin.conversationMessages('group:/g1');
  expect(turns.map((one) => (one['message'] as { _meta: Record<string, unknown> })._meta['ahpd.participant'])).toEqual(['user:luiz', 'bot:ello']);
});
