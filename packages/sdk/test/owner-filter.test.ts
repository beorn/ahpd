import { describe, expect, it } from 'vitest';
import { INVALID_PARAMS, RpcError } from '../src/rpc.js';
import { ownerFilter } from '../src/utils/values.js';
import { holds } from '../src/access/users.js';
import { idOf } from '../src/sessions/catalog.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { ROOT } from '../src/host.js';
import { firstMessage, defaultChatOf } from './support/host.js';
import { call, directory, hello, host, peer, RECORD, withRole } from './users-gate-helpers.js';
import type { Grant, Principal, Users } from '../src/types/users.js';

/*
 * The filter a listing narrows itself to.
 *
 * One query spelling, `owner=me`, and one reading of it: the caller's own
 * records. The corners are the ones a listing cannot afford to get wrong - no
 * filter at all, a caller with no reader, and a value nobody meant.
 */

describe('ownerFilter', () => {
  it('reads the query and answers the caller\'s own owner', () => {
    expect(ownerFilter('owner=me', { id: 'ana' })).toBe('user:ana');
    expect(ownerFilter('?owner=me', { id: 'ana' })).toBe('user:ana');
    expect(ownerFilter('?page=2&owner=me', { id: 'ana' })).toBe('user:ana');
  });

  it('answers a plugin principal by its plugin, as every owner is', () => {
    expect(ownerFilter('owner=me', { id: 'plugin:bot', plugin: 'bot' })).toBe('plugin:bot');
  });

  it('answers no filter when the query names no owner', () => {
    expect(ownerFilter('')).toBeUndefined();
    expect(ownerFilter('?page=2')).toBeUndefined();
  });

  it('answers a value no record carries when there is no reader to ask', () => {
    const asked = ownerFilter('owner=me');
    expect(asked).toBeNull();
    expect(asked).not.toBe(undefined);
  });

  it('refuses any other value as a wrong param', () => {
    for (const query of ['owner=you', 'owner=', 'owner=user:ana']) {
      let refused: unknown;
      try {
        ownerFilter(query, { id: 'ana' });
      } catch (error) {
        refused = error;
      }
      expect(refused).toBeInstanceOf(RpcError);
      expect((refused as RpcError).code).toBe(INVALID_PARAMS);
    }
  });
});

/*
 * A listing hides the sessions a caller may not open.
 *
 * A member is listed their own, their team's and the host's sessions, an
 * admin every one, and the root channel says a member nothing about another
 * person's session. The page a limit cuts is cut after the hidden rows are
 * dropped, so a page holds only what its reader may open.
 */

describe('a listing hides sessions a caller may not open', () => {
  /** A directory whose tokens name people with memberships, for the team half. */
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

  /** A session made by one connection and announced with its first message. */
  const opened = async (client: ReturnType<ReturnType<typeof host>['accept']>, uri: string): Promise<void> => {
    expect(await call(client, 'createSession', { channel: uri, provider: 'base' })).toHaveProperty('result');
    await firstMessage(client, await defaultChatOf(client, uri));
  };

  /** The resources a listing answers for a client, in order. */
  const listed = async (client: ReturnType<ReturnType<typeof host>['accept']>, extra: Record<string, unknown> = {}): Promise<string[]> => {
    const answer = await call(client, 'listSessions', { channel: ROOT, ...extra }) as { result: { items: { resource: string }[] } };
    return answer.result.items.map((one) => one.resource);
  };

  it('lists a member only their own, their team\'s and the host\'s sessions', async () => {
    const store = memorySessions();
    const made = host({
      users: members({
        ana: { grants: ['session:read', 'session:write'], memberships: ['backend'] },
        bo: { grants: ['session:read', 'session:write'], memberships: ['frontend'] },
      }),
      sessions: store,
    });
    const ana = await withRole(made, 'ana');
    await opened(ana.client, 'base:/ana');
    // A session ana's team owns: made by ana, then re-owned to her team.
    await opened(ana.client, 'base:/team');
    store.setOwner(idOf('base:/team'), 'team:backend');

    const bo = await withRole(made, 'bo');
    await opened(bo.client, 'base:/bo');

    const rootClient = made.accept(peer(), undefined, true);
    await hello(rootClient, 'root');
    await opened(rootClient, 'base:/host');

    expect(await listed(ana.client)).toEqual(expect.arrayContaining(['base:/ana', 'base:/team', 'base:/host']));
    expect(await listed(ana.client)).not.toContain('base:/bo');
  });

  it('lists an admin every session', async () => {
    const made = host({
      users: members({
        ana: { grants: ['session:read', 'session:write'] },
        bo: { grants: ['session:read', 'session:write'] },
        ad: { grants: ['*:*'] },
      }),
    });
    const ana = await withRole(made, 'ana');
    await opened(ana.client, 'base:/ana');
    const bo = await withRole(made, 'bo');
    await opened(bo.client, 'base:/bo');

    const ad = await withRole(made, 'ad');
    expect(await listed(ad.client)).toEqual(expect.arrayContaining(['base:/ana', 'base:/bo']));
  });

  it('says a member nothing on the root channel about another person\'s new session', async () => {
    const made = host({
      users: directory({ ana: ['session:read', 'session:write'], bo: ['session:read', 'session:write'] }),
    });
    const bo = await withRole(made, 'bo');
    const ana = await withRole(made, 'ana');
    await opened(ana.client, 'base:/ana');

    const toldBo = bo.seen.seen
      .filter((one) => one.method === 'root/sessionAdded')
      .map((one) => (one.params as { summary: { resource: string } }).summary.resource);
    expect(toldBo).not.toContain('base:/ana');
    // Ana, the owner, is told of her own.
    const toldAna = ana.seen.seen
      .filter((one) => one.method === 'root/sessionAdded')
      .map((one) => (one.params as { summary: { resource: string } }).summary.resource);
    expect(toldAna).toContain('base:/ana');
  });

  it('holds only visible rows in a page cut by a limit', async () => {
    const made = host({
      users: directory({ ana: ['session:read', 'session:write'], bo: ['session:read', 'session:write'] }),
    });
    const ana = await withRole(made, 'ana');
    await opened(ana.client, 'base:/ana');
    const bo = await withRole(made, 'bo');
    await opened(bo.client, 'base:/bo1');
    await opened(bo.client, 'base:/bo2');

    // One visible row and two hidden: a page of two holds only the one row ana
    // may open, never one of bo's.
    expect(await listed(ana.client, { limit: 2 })).toEqual(['base:/ana']);
  });
});
