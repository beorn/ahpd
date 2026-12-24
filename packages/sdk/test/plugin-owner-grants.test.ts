import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { pluginHost } from '../src/plugins/plugins.js';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolder } from '../../../tools/holders.ts';
import { can } from './users-gate-helpers.js';
import type { HostRecordingOptions } from '../src/plugins/plugins.js';
import type { LoaderContext } from '../src/types/plugin.js';
import type { Principal } from '../src/types/users.js';

/*
 * What a plugin is told the owner of one of its records may do.
 *
 * `ownerGrants` is the host's `actingFor` with the principal cut down to four
 * fields: a plugin acting for a bot's owner asks the questions a write asks,
 * and is never handed a token, a key scope or the users file. The host is the
 * real one where the answer is the host's - a person read from the users file
 * this process never met - and a stub where the case is what the plugin host
 * copies out of a principal.
 */

let root = '';
let path = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ahpd-owner-grants-'));
  path = join(root, 'users.json');
  writeFileSync(path, JSON.stringify({
    roles: { maker: ['bot:put'] },
    teams: [{ id: 'eng' }],
    users: [{ id: 'luiz', roles: ['maker'], memberships: ['eng'] }],
  }));
});
afterEach(() => { clearFolder(root); });

/** What a plugin's context says, with or without people on the host. */
const context = (hasUsers: boolean): LoaderContext => ({
  path: root, paths: [root], version: '0.0.0', hostName: 'box', configDir: root,
  ...(hasUsers ? { hasUsers: true } : {}),
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as LoaderContext['log'],
  say: () => {},
});

/** The plugin's host over this reader. */
const asked = (options: HostRecordingOptions, hasUsers = true) => pluginHost('bot', context(hasUsers), options).host;

/** A real host over the users file, whose `actingFor` is what the daemon hands each plugin. */
const daemon = () => createHost({ path: root, agents: [echo({ path: root, pace: 0 })], users: fileUsers({ path }) });

describe('a person who owns a record', () => {
  it('is read from the users file when this process never met them', async () => {
    const made = daemon();
    try {
      const plugin = asked({ owners: (owner) => made.actingFor(owner) });
      const luiz = await plugin.ownerGrants!('user:luiz');
      if (luiz === undefined || luiz === 'host') throw new Error(`luiz was answered ${String(luiz)}`);
      expect(luiz.id).toBe('luiz');
      expect(luiz.roles).toEqual(['maker']);
      expect(luiz.memberships).toEqual(['eng']);
      expect(luiz.can('bot:put')).toBe(true);
      expect(luiz.can('*:*')).toBe(false);
    }
    finally {
      await made.close();
    }
  });

  it('is nothing when the users file does not name them', async () => {
    const made = daemon();
    try {
      const plugin = asked({ owners: (owner) => made.actingFor(owner) });
      expect(await plugin.ownerGrants!('user:maria')).toBeUndefined();
    }
    finally {
      await made.close();
    }
  });

  it('is answered with four fields, and never a token', async () => {
    // A principal as a minted key signs in: a token, a scope, folders, rules.
    const principal: Principal = {
      id: 'luiz', roles: ['maker'], memberships: ['eng'], token: 'tok-1', keyScope: 'eng', folders: ['/srv'],
      askRules: ['folder:/srv'], keyMeta: { app: 'x' }, can: can(['bot:put']),
    };
    const plugin = asked({ owners: async () => ({ principal }) });
    const luiz = await plugin.ownerGrants!('user:luiz');
    if (luiz === undefined || luiz === 'host') throw new Error(`luiz was answered ${String(luiz)}`);
    expect(Object.keys(luiz).sort()).toEqual(['can', 'id', 'memberships', 'roles']);
    expect(JSON.stringify(luiz)).not.toContain('tok-1');
    expect(luiz).not.toHaveProperty('token');
    expect(luiz).not.toBe(principal);
    expect(luiz.can('bot:put')).toBe(true);
  });

  it('is nothing once the file no longer holds a person this process met', async () => {
    const principal: Principal = { id: 'luiz', roles: [], can: () => true, standing: () => false };
    const plugin = asked({ owners: async () => ({ principal }) });
    expect(await plugin.ownerGrants!('user:luiz')).toBeUndefined();
  });
});

describe('an owner who is no person', () => {
  it('is the host for a root: or a plugin: owner', async () => {
    const made = daemon();
    try {
      const plugin = asked({ owners: (owner) => made.actingFor(owner) });
      expect(await plugin.ownerGrants!('root:box')).toBe('host');
      expect(await plugin.ownerGrants!('plugin:bot')).toBe('host');
    }
    finally {
      await made.close();
    }
  });

  it('is nothing for a team: or a project: owner, whose grants are no one person\'s', async () => {
    const made = daemon();
    try {
      const plugin = asked({ owners: (owner) => made.actingFor(owner) });
      expect(await plugin.ownerGrants!('team:eng')).toBeUndefined();
      expect(await plugin.ownerGrants!('project:eng:web')).toBeUndefined();
    }
    finally {
      await made.close();
    }
  });
});

describe('a host that cannot answer', () => {
  it('answers nothing where it was built with no owners reader', async () => {
    const plugin = asked({});
    expect(await plugin.ownerGrants!('user:luiz')).toBeUndefined();
    expect(await plugin.ownerGrants!('root:box')).toBeUndefined();
  });

  it('answers the host for every owner where there is no users directory', async () => {
    const plugin = asked({ owners: async () => undefined }, false);
    expect(await plugin.ownerGrants!('user:luiz')).toBe('host');
  });
});
