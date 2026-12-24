import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { pluginHost } from '../src/plugins/plugins.js';
import { echo } from '../../../examples/echo/agent.js';
import { clearFolder } from '../../../tools/holders.ts';
import type { HostRecordingOptions } from '../src/plugins/plugins.js';
import type { HostTool } from '../src/types/host.js';
import type { LoaderContext } from '../src/types/plugin.js';

/*
 * The tools a plugin's work with no session may run, acting for an owner.
 *
 * `toolsFor` is the host's `sessionlessTools` for whom the owner acts: what
 * `/mcp` offers that person, cut by their grants. A flow answering a WhatsApp
 * conversation runs its tool nodes through it, for the owner of the
 * conversation's connector.
 */

let root = '';
let path = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ahpd-tools-for-'));
  path = join(root, 'users.json');
  writeFileSync(path, JSON.stringify({
    roles: { maker: ['crm:read'] },
    teams: [{ id: 'eng' }],
    users: [{ id: 'luiz', roles: ['maker'], memberships: ['eng'] }],
  }));
});
afterEach(() => { clearFolder(root); });

const context = (hasUsers: boolean): LoaderContext => ({
  path: root, paths: [root], version: '0.0.0', hostName: 'box', configDir: root,
  ...(hasUsers ? { hasUsers: true } : {}),
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as LoaderContext['log'],
  say: () => {},
});

const asked = (options: HostRecordingOptions, hasUsers = true) => pluginHost('flow', context(hasUsers), options).host;

const tool = (name: string, grant?: `${string}:${string}`): HostTool => ({
  definition: { name, description: name, inputSchema: { type: 'object' } },
  sessionless: true,
  ...(grant === undefined ? {} : { grant }),
  run: (input) => JSON.stringify({ tool: name, input }),
}) as HostTool;

const daemon = () => createHost({
  path: root,
  agents: [echo({ path: root, pace: 0 })],
  users: fileUsers({ path }),
  tools: [tool('crm_client_find', 'crm:read'), tool('crm_admin', 'crm:admin')],
});

const names = (tools: { definition: { name: string } }[]): string[] =>
  tools.map((one) => one.definition.name).filter((one) => one.startsWith('crm_')).sort();

describe('toolsFor', () => {
  it('offers a person the sessionless tools their grants allow, and runs them', async () => {
    const made = daemon();
    try {
      const plugin = asked({ owners: (owner) => made.actingFor(owner), tools: (caller) => made.sessionlessTools(caller) });
      const tools = await plugin.toolsFor!('user:luiz');
      expect(names(tools)).toEqual(['crm_client_find']);
      const find = tools.find((one) => one.definition.name === 'crm_client_find')!;
      expect(JSON.parse(await find.run!({ phone: '5511' }))).toEqual({ tool: 'crm_client_find', input: { phone: '5511' } });
    }
    finally {
      await made.close();
    }
  });

  it('offers a root: or plugin: owner everything, as the host', async () => {
    const made = daemon();
    try {
      const plugin = asked({ owners: (owner) => made.actingFor(owner), tools: (caller) => made.sessionlessTools(caller) });
      expect(names(await plugin.toolsFor!('plugin:flow'))).toEqual(['crm_admin', 'crm_client_find']);
      expect(names(await plugin.toolsFor!('root:box'))).toEqual(['crm_admin', 'crm_client_find']);
    }
    finally {
      await made.close();
    }
  });

  it('offers nothing for an owner nobody answers for: a team, or a person the file does not name', async () => {
    const made = daemon();
    try {
      const plugin = asked({ owners: (owner) => made.actingFor(owner), tools: (caller) => made.sessionlessTools(caller) });
      expect(await plugin.toolsFor!('team:eng')).toEqual([]);
      expect(await plugin.toolsFor!('user:maria')).toEqual([]);
    }
    finally {
      await made.close();
    }
  });

  it('offers nothing on a host built with no tools reader', async () => {
    const made = daemon();
    try {
      expect(await asked({ owners: (owner) => made.actingFor(owner) }).toolsFor!('root:box')).toEqual([]);
    }
    finally {
      await made.close();
    }
  });

  it('offers the host\'s list for every owner where there is no users directory', async () => {
    const made = createHost({ path: root, agents: [echo({ path: root, pace: 0 })], tools: [tool('crm_client_find', 'crm:read')] });
    try {
      const plugin = asked({ owners: async () => undefined, tools: (caller) => made.sessionlessTools(caller) }, false);
      expect(names(await plugin.toolsFor!('team:eng'))).toEqual(['crm_client_find']);
    }
    finally {
      await made.close();
    }
  });
});
