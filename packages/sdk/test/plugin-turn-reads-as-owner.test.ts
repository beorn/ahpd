import { loggerOf } from '../src/log.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { sdkVersion } from '../src/version.js';
import { builtServer, claude, createHost, hostTools, machine, resetSdk, sdk } from './support/host.js';
import { can, directory, hello, peer, signIn } from './users-gate-helpers.js';
import type { HostTool, ToolCall } from '../src/types/host.js';
import type { LoaderContext, PluginPeer } from '../src/types/plugin.js';
import type { ResourceProvider } from '../src/types/resources.js';
import type { Grant, Users } from '../src/types/users.js';
import { WORK } from './support/work.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * A turn a plugin sends into a session it does not own, such as a bot's
 * message into the Back chat of a person's talk. A read of a plugin's scheme
 * there is checked as the session's owner, and every other check stays the
 * plugin's.
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-plugin-reads-'));

const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

/** hearer may read the media; deaf may not. Neither makes a chat. */
const PEOPLE: Record<string, Grant[]> = { hearer: ['session:*', 'media:get', 'sound:get'], deaf: ['session:*'] };

const users = (): Users => ({
  ...directory(PEOPLE),
  principalOf: async (id: string) => (PEOPLE[id] === undefined ? undefined : { id, roles: ['r'], can: can(PEOPLE[id]) }),
});

/** A scheme with one file in it. */
const media: ResourceProvider = {
  describe: () => ({ title: 'Media' }),
  read: async () => ({ data: 'the audio', encoding: 'utf-8', contentType: 'text/plain' }),
};

/** Ogg bytes that are not UTF-8, as a voice note's are. */
const OGG = Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0xff, 0xfe, 0x80, 0x13]);

/** A scheme with one binary file in it. */
const sound: ResourceProvider = {
  describe: () => ({ title: 'Sound' }),
  read: async () => ({ data: OGG.toString('base64'), encoding: 'base64', contentType: 'audio/ogg' }),
};

/** A tool that says whom its call is for, and whether it may write a session and make a chat. */
const who: HostTool = {
  definition: { name: 'who', description: 'who', inputSchema: { type: 'object', properties: {} } },
  run: (_input: Record<string, unknown>, at: ToolCall) =>
    JSON.stringify({ person: at.person(), chat: at.may('chat:create') }),
};

/** A host with users, the `media` scheme and the plugin `bots`, which holds no `media:get`. */
function hosting() {
  const { host: plugin, contribution } = pluginHost('bots', context(), { grants: ['session:*', 'session:others', 'chat:turns', 'chat:send'] });
  const { options } = foldHostOptions({
    path: WORK, agents: [claude({ paths: [WORK] })], ...machine(), tools: [who, ...hostTools()],
    sessions: memorySessions(), users: users(), resourceProviders: { media, sound },
  }, [contribution]);
  const host = createHost(options);
  for (const one of options.pluginConnects ?? []) one.host = host;
  return { host, plugin };
}

const tool = async (name: string, input: unknown = {}): Promise<string> => {
  const server = builtServer('host') as { tools: { name: string; handler: (input: unknown) => Promise<{ content: { text: string }[] }> }[] } | undefined;
  const found = server?.tools.find((one) => one.name === name);
  return String((await found?.handler(input))?.content[0]?.text);
};

const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > end) throw new Error('still waiting');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** A session `person` makes, and a turn the plugin sends into it. */
const pluginTurnIn = async (person: string): Promise<void> => {
  const { host, plugin } = hosting();
  const client = host.accept(peer());
  await hello(client, person);
  await signIn(client, person);
  const channel = `ahp-session:/${person}`;
  await client.handle({ method: 'createSession', params: { channel, provider: 'claude' } });
  const conn: PluginPeer = plugin.connect();
  await conn.request('initialize', { clientId: 'bots', protocolVersions: ['0.9.0'] });
  const opened = await conn.request('subscribe', { channel }) as { snapshot: { state: { defaultChat: string } } };
  const chat = opened.snapshot.state.defaultChat;
  await conn.request('subscribe', { channel: chat });
  conn.notify('dispatchAction', {
    channel: chat, clientSeq: 1,
    action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'listen', origin: { kind: 'agent' } } },
  });
  await until(() => sdk.said.includes('listen'));
};

it('reads a plugin scheme as the session\'s owner, though the plugin holds no grant for it', async () => {
  await pluginTurnIn('hearer');

  expect(await tool('ahp_resource', { uri: 'media://one/audio.ogg' })).toContain('the audio');
});

it('refuses the read as the session\'s owner where the owner may not read it', async () => {
  await pluginTurnIn('deaf');

  expect(await tool('ahp_resource', { uri: 'media://one/audio.ogg' })).toContain('deaf may not media:get here');
});

it('keeps every other check of the turn the plugin\'s', async () => {
  await pluginTurnIn('hearer');

  expect(JSON.parse(await tool('who'))).toMatchObject({ chat: false });
});

it('returns a binary file as its base64, so the bytes an agent saves are the file', async () => {
  await pluginTurnIn('hearer');

  const said = await tool('ahp_resource', { uri: 'sound://one/audio.ogg' });

  expect(said).toContain('is binary (audio/ogg, 10 bytes)');
  const body = said.slice(said.lastIndexOf('\n') + 1);
  expect(Buffer.from(body, 'base64').equals(OGG)).toBe(true);
});
