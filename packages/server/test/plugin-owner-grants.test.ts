/*
 * The daemon hands each plugin the host's answer for an owner.
 *
 * `owners` is the host's `actingFor`, which `run.ts` binds once the host is
 * built. What is under test is the set's wiring: the reader a load is given
 * reaches the plugin's `ownerGrants`, and a set given none answers nothing.
 */

import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { pluginSet } from '../src/plugins.js';
import type { LoadOptions } from '../src/plugins.js';
import type { HostOptions } from '../../sdk/src/types/host.js';
import type { PluginHost } from '../../sdk/src/types/plugin.js';
import type { Users } from '../../sdk/src/types/users.js';

const FIXTURES = join(import.meta.dirname, 'fixtures');

/** What the fixture kept, read off this process's memory. */
const kept = (): PluginHost['ownerGrants'] =>
  (globalThis as typeof globalThis & { __ownerGrants?: PluginHost['ownerGrants'] }).__ownerGrants;

afterEach(() => { delete (globalThis as typeof globalThis & { __ownerGrants?: unknown }).__ownerGrants; });

/** Load the fixture into a set over a host with people, given these options. */
const load = async (more: Partial<LoadOptions>): Promise<void> => {
  const set = pluginSet({
    base: { path: FIXTURES, agents: [], users: {} as Users } as HostOptions,
    configDir: FIXTURES,
    cwd: import.meta.dirname,
    log: () => {},
    ...more,
  });
  const { entries, problems } = await set.plan([{ source: './fixtures/plugin-owner-grants' }]);
  expect(problems).toEqual([]);
  const staged = await set.load(entries[0]!);
  expect(staged.problems).toEqual([]);
};

it('answers an owner with what the host\'s actingFor says', async () => {
  await load({
    owners: async (owner) => (owner === 'user:luiz'
      ? { principal: { id: 'luiz', roles: ['maker'], memberships: ['eng'], token: 'tok-1', can: (grant) => grant === 'bot:put' } }
      : owner?.startsWith('root:') === true ? { root: true } : undefined),
  });
  const ask = kept();
  expect(ask).toBeTypeOf('function');
  const luiz = await ask!('user:luiz');
  if (luiz === undefined || luiz === 'host') throw new Error(`luiz was answered ${String(luiz)}`);
  expect({ id: luiz.id, roles: luiz.roles, memberships: luiz.memberships }).toEqual({ id: 'luiz', roles: ['maker'], memberships: ['eng'] });
  expect(luiz.can('bot:put')).toBe(true);
  expect(luiz).not.toHaveProperty('token');
  expect(await ask!('root:box')).toBe('host');
  expect(await ask!('user:maria')).toBeUndefined();
});

it('answers nothing where the daemon handed no reader', async () => {
  await load({});
  expect(await kept()!('user:luiz')).toBeUndefined();
});
