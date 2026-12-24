import { loggerOf } from '../src/log.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { ROOT } from '../src/host.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { ACTS_FOR_META } from '../src/sessions/actsfor.js';
import { Status } from '../src/sessions/catalog.js';
import { sdkVersion } from '../src/version.js';
import { claude, createHost, machine, resetSdk, sdk } from './support/host.js';
import { can, directory, peer, RECORD } from './users-gate-helpers.js';
import type { LoaderContext, PluginPeer } from '../src/types/plugin.js';
import type { Grant, Users } from '../src/types/users.js';
import { WORK } from './support/work.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * The owner a plugin's session acts for sees it as its own owner does.
 *
 * A bot's private session is the bot plugin's, and acts for the bot's owner.
 * A tool there that needs approval asks that owner: the session is in their
 * session list, shows it needs input, and they answer it. Another person
 * without `session:others` sees none of it.
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-owner-sees-'));

const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

// Neither holds `session:others`, which `session:*` would.
const PEOPLE: Record<string, Grant[]> = { soft: ['session:read', 'session:create', 'session:write', 'chat:*'], ana: ['session:read', 'session:create', 'session:write', 'chat:*'] };

const users = (): Users => ({
  ...directory(PEOPLE),
  principalOf: async (id: string) => (PEOPLE[id] === undefined ? undefined : { id, roles: ['r'], can: can(PEOPLE[id]) }),
});

const SESSION = 'ahp-session:/private';

/**
 * A host with soft, ana and a plugin that made a session acting for soft. The
 * session runs `claude`, which is no agent of the plugin's, so the plugin holds
 * the session and chat grants to send in it.
 */
async function hosting() {
  const sessions = memorySessions();
  const { host: plugin, contribution } = pluginHost('bots', context(), { grants: ['session:*', 'chat:*'] });
  const { options } = foldHostOptions({ path: WORK, agents: [claude({ paths: [WORK] })], ...machine(), sessions, users: users() }, [contribution]);
  const host = createHost(options);
  for (const one of options.pluginConnects ?? []) one.host = host;
  const conn: PluginPeer = plugin.connect();
  await conn.request('initialize', { clientId: 'bots', protocolVersions: ['0.9.0'] });
  await conn.request('createSession', { channel: SESSION, provider: 'claude', _meta: { [ACTS_FOR_META]: 'user:soft' } });
  const opened = await conn.request('subscribe', { channel: SESSION }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await conn.request('subscribe', { channel: chat });
  // A turn the plugin sends, as a bot's wake reaches its Back: nobody is at a keyboard.
  conn.notify('dispatchAction', {
    channel: chat, clientSeq: 1,
    action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'clean up', origin: { kind: 'agent' } } },
  });
  const end = Date.now() + WAIT_MS;
  while (!sdk.said.includes('clean up') && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
  return { host, plugin, conn, chat };
}

/** A person signed in. */
async function as(host: Awaited<ReturnType<typeof hosting>>['host'], token: string) {
  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: token, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: RECORD.resource, token } });
  return client;
}

/** The sessions a person's list holds. */
const listed = async (client: Awaited<ReturnType<typeof as>>): Promise<string[]> =>
  ((await client.handle({ method: 'listSessions', params: { channel: ROOT } })) as { items: { resource: string }[] }).items.map((one) => one.resource);

/** What a request answered, or the message of its refusal. */
const outcome = (asked: Promise<unknown>): Promise<unknown> =>
  asked.then((result) => ({ result }), (error: { message: string }) => ({ refused: error.message }));

it('lists the session to the owner it acts for, and not to another person', async () => {
  const { host } = await hosting();

  expect(await listed(await as(host, 'soft'))).toContain(SESSION);
  expect(await listed(await as(host, 'ana'))).not.toContain(SESSION);
  expect(await outcome((await as(host, 'ana')).handle({ method: 'subscribe', params: { channel: SESSION } }))).toMatchObject({ refused: expect.any(String) });
});

it('shows the owner it acts for that the session needs input, and takes their answer', async () => {
  const { host, chat } = await hosting();
  const end = Date.now() + WAIT_MS;

  const decision = sdk.canUseTool?.('Bash', { command: 'rm -rf build' }, { toolUseID: 'c1' });

  const soft = await as(host, 'soft');
  let status = 0;
  while (Date.now() < end) {
    const state = await soft.handle({ method: 'subscribe', params: { channel: SESSION } }) as { snapshot: { state: { status: number } } };
    status = state.snapshot.state.status & ~Status.IsRead;
    if (status === 24) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  // InputNeeded with InProgress: the session waits on soft.
  expect(status).toBe(24);

  await soft.handle({ method: 'subscribe', params: { channel: chat } });
  await soft.handle({
    method: 'dispatchAction',
    params: { channel: chat, action: { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'c1', approved: true, confirmed: 'user-action' } },
  });
  expect(await decision).toMatchObject({ behavior: 'allow' });
});
