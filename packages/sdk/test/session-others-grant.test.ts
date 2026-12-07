import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { echo } from '../../../examples/echo/agent.js';
import { fileUsers, holds } from '../src/access/users.js';
import { createHost, ROOT } from '../src/host.js';
import type { Grant } from '../src/types/users.js';
import type { Peer } from '../src/types/rpc.js';

/*
 * `session:others` is asked for by its own name (#41798, @cto 2ed756c9).
 *
 * Reading a session somebody else owns crosses that owner's privacy, so no
 * wildcard over sessions hands it out: a plugin that needs other owners'
 * sessions says so in its record's grants. On a host with a users directory -
 * the Trial's own empty one, copied rather than typed, with one person added -
 * a person's session is somebody else's to a plugin, and the refusal names the
 * grant it needs. (The host's own `root:` session is anybody's, ownsSession.)
 */

const USERS_FIXTURE = new URL('./fixtures/users-empty.json', import.meta.url);
const made: ReturnType<typeof createHost>[] = [];

afterEach(async () => {
  for (const one of made.splice(0)) await one.close();
});

const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });

/** A plugin's own connection, built as plugins.ts builds one: its entry's grants, matched by holds. */
const pluginPrincipal = (name: string, grants: Grant[]) => Object.freeze({
  id: `plugin:${name}`,
  plugin: name,
  roles: Object.freeze([]),
  grants: Object.freeze([...grants]),
  can: (grant: Grant) => holds(new Set(grants), grant),
});

/** A host with the Trial's empty users directory plus ana, and a session ana opened on it. */
const hostWithAnasSession = async () => {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-session-others-'));
  const usersPath = join(path, 'users.json');
  copyFileSync(USERS_FIXTURE, usersPath);
  const users = fileUsers({ path: usersPath });
  await users.addRole('member', ['session:write']);
  await users.add('ana', ['member']);
  const host = createHost({
    path,
    agents: [{ ...echo({ path, pace: 0 }), provider: 'base', displayName: 'Base' }],
    users,
  });
  made.push(host);
  const ana = host.accept(peer());
  await ana.handle({ method: 'initialize', params: { clientId: 'ana', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await ana.handle({ method: 'authenticate', params: { channel: ROOT, resource: String(users.resource['resource'] ?? ''), token: await users.mint('ana') } });
  await ana.handle({ method: 'createSession', params: { channel: 'base:/anas', provider: 'base' } });
  return host;
};

const subscribeAs = async (host: Awaited<ReturnType<typeof hostWithAnasSession>>, grants: Grant[]) => {
  const client = host.accept(peer(), pluginPrincipal('probe', grants));
  await client.handle({ method: 'initialize', params: { clientId: 'plugin', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  return client.handle({ method: 'subscribe', params: { channel: 'base:/anas' } })
    .then(() => ({ ok: true as const }), (error: { code: number; message: string }) => ({ ok: false as const, code: error.code, message: error.message }));
};

it('never reads session:others out of a wildcard over sessions', () => {
  expect(holds(new Set(['session:*']), 'session:others')).toBe(false);
  expect(holds(new Set(['session:others']), 'session:others')).toBe(true);
  // Everything is everything, the host's own answer.
  expect(holds(new Set(['*:*']), 'session:others')).toBe(true);
  // The wildcard still covers every other session operation.
  expect(holds(new Set(['session:*']), 'session:read')).toBe(true);
});

it('refuses a plugin without session:others a person\'s session, naming the grant', async () => {
  const host = await hostWithAnasSession();
  const refused = await subscribeAs(host, ['session:*']);
  expect(refused).toMatchObject({ ok: false, code: -32009 });
  expect(refused.ok === false && refused.message).toContain('session:others');
});

it('lets a plugin that declares session:others read a person\'s session', async () => {
  const host = await hostWithAnasSession();
  expect(await subscribeAs(host, ['session:read', 'session:others'])).toEqual({ ok: true });
});
