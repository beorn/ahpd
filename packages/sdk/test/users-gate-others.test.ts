import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createHost, ROOT } from '../src/host.js';
import { idOf } from '../src/sessions/catalog.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { loggerOf } from '../src/log.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { sdkVersion } from '../src/version.js';
import { holds } from '../src/access/users.js';
import { echo } from '../../../examples/echo/agent.js';
import { call, directory, hello, host, peer, RECORD, root, signIn, withRole } from './users-gate-helpers.js';
import type { Grant, Principal, Users } from '../src/types/users.js';
import type { LoaderContext, PluginPeer } from '../src/types/plugin.js';

/*
 * A session that is not yours needs `session:others`.
 *
 * The grant is an operation in no group, so a member - who holds the session's
 * read and write groups - does not hold it by them. What a caller may do on a
 * session they do not own is the owner's question, asked after the grant: a
 * person's own `user:<id>`, a covered `team:` or `project:`, and anybody for a
 * `root:` session. The refusal names the owner's kind and never the owner.
 */

/** A directory whose tokens name people with memberships, for the team and project halves. */
const members = (tokens: Record<string, { grants: Grant[]; memberships?: string[] }>): Users => ({
  resource: RECORD,
  verify: async (token) => {
    const held = tokens[token];
    if (held === undefined) return undefined;
    const person: Principal = {
      id: token,
      roles: ['r'],
      can: (one) => holds(new Set(held.grants), one),
      ...(held.memberships === undefined ? {} : { memberships: held.memberships }),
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

it('refuses a member every act on another person\'s session, naming the owner\'s kind', async () => {
  const made = host({
    users: directory({
      ana: ['session:read', 'session:write'],
      bo: ['session:read', 'session:write'],
    }),
    agents: [{ ...echo({ path: root, pace: 0 }), provider: 'claude', displayName: 'Claude' }],
  });
  const ana = await withRole(made, 'ana');
  expect(await call(ana.client, 'createSession', { channel: 'claude:/mine', provider: 'claude' })).toHaveProperty('result');
  const chat = (await call(ana.client, 'subscribe', { channel: 'claude:/mine' }) as { result: { snapshot: { state: { defaultChat: string } } } })
    .result.snapshot.state.defaultChat;

  const bo = await withRole(made, 'bo');
  const refused = await call(bo.client, 'subscribe', { channel: 'claude:/mine' }) as { code: number; message: string };
  expect(refused).toMatchObject({ code: -32009, message: expect.stringContaining('@gate/session-others') });
  expect(refused.message).toContain('another person');
  expect(refused.message).not.toContain('ana');

  // Fetching the turns of somebody else's session is the same answer.
  expect(await call(bo.client, 'fetchTurns', { channel: 'claude:/mine', cursor: '0' }))
    .toMatchObject({ code: -32009, message: expect.stringContaining('@gate/session-others') });
  // And ending it, and sending a turn into its chat.
  expect(await call(bo.client, 'disposeSession', { channel: 'claude:/mine' }))
    .toMatchObject({ code: -32009, message: expect.stringContaining('@gate/session-others') });
  await bo.send(chat, { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' } } });
  expect(bo.refused()).toEqual([
    `${chat}: @gate/session-others This session is owned by another person; reading, changing or ending it needs session:others`,
  ]);
});

it('lets a member of a team open the team\'s session, and refuses another team', async () => {
  const store = memorySessions();
  const made = host({
    users: members({
      ana: { grants: ['session:read', 'session:write'], memberships: ['backend', 'backend:*'] },
      bo: { grants: ['session:read', 'session:write'], memberships: ['frontend'] },
    }),
    agents: [{ ...echo({ path: root, pace: 0 }), provider: 'claude', displayName: 'Claude' }],
    sessions: store,
  });
  const ana = await withRole(made, 'ana');
  expect(await call(ana.client, 'createSession', { channel: 'claude:/one', provider: 'claude' })).toHaveProperty('result');
  store.setOwner(idOf('claude:/one'), 'team:backend');

  // Ana is a member of the team that owns it, so she reads it with no extra grant.
  expect(await call(ana.client, 'subscribe', { channel: 'claude:/one' })).toHaveProperty('result');
  // Bob's team is another one, so the session is somebody else's to him.
  const bo = await withRole(made, 'bo');
  const refused = await call(bo.client, 'subscribe', { channel: 'claude:/one' }) as { message: string };
  expect(refused.message).toContain('a team');

  // A project owner is covered the same way, through `covers`.
  store.setOwner(idOf('claude:/one'), 'project:backend:web');
  expect(await call(ana.client, 'subscribe', { channel: 'claude:/one' })).toHaveProperty('result');
});

it('refuses a member a session with no owner, and admits an admin', async () => {
  const made = host({
    users: directory({ m: ['session:read'], ad: ['*:*'] }),
    agents: [{ ...echo({ path: root, pace: 0 }), provider: 'claude', displayName: 'Claude' }],
  });
  // A session nobody owns is somebody else's to a member, and open to an admin.
  const member = await withRole(made, 'm');
  expect(await call(member.client, 'subscribe', { channel: 'claude:/ghost' }))
    .toMatchObject({ code: -32009, message: expect.stringContaining('nobody this host records') });
  const admin = await withRole(made, 'ad');
  expect(await call(admin.client, 'subscribe', { channel: 'claude:/ghost' })).not.toMatchObject({ code: -32009 });
});

it('lets a plugin read a session of its own agent with no session:others', async () => {
  const DIR = mkdtempSync(join(tmpdir(), 'ahpd-others-plugin-'));
  const sessions = memorySessions();
  const context = (): LoaderContext => ({
    path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
  });
  const { host: plugin, contribution } = pluginHost('bots', context(), { grants: [] });
  plugin.registerAgent({ ...echo({ path: DIR, pace: 0 }), provider: 'mine', displayName: 'Mine' });
  const { options } = foldHostOptions({
    path: DIR,
    agents: [{ ...echo({ path: DIR, pace: 0 }), provider: 'other', displayName: 'Other' }],
    sessions,
    users: directory({ soft: ['session:*', 'chat:*'] }),
  }, [contribution]);
  const made = createHost(options);
  for (const one of options.pluginConnects ?? []) one.host = made;

  // A person makes one session of the plugin's agent and one of the host's.
  const person = made.accept(peer());
  await hello(person, 'soft'); await signIn(person, 'soft');
  await call(person, 'createSession', { channel: 'mine:/one', provider: 'mine' });
  await call(person, 'createSession', { channel: 'other:/two', provider: 'other' });

  // The plugin's own connection, with no grants at all, reads its own agent's
  // session: the owner rule keeps the same excuse the grant check does.
  const conn: PluginPeer = plugin.connect();
  await conn.request('initialize', { clientId: 'bots', protocolVersions: ['0.9.0'] });
  const own = await conn.request('subscribe', { channel: 'mine:/one' }).then(
    (result) => ({ result }),
    (error: { message: string }) => ({ refused: error.message }),
  );
  expect(own).toMatchObject({ result: {} });
  // And another agent's session still asks for the plugin's grants, as before.
  const other = await conn.request('subscribe', { channel: 'other:/two' }).then(
    (result) => ({ result }),
    (error: { message: string }) => ({ refused: error.message }),
  );
  expect(other).toMatchObject({ refused: expect.stringContaining('plugin:bots may not') });
});
