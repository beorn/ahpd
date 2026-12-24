import { expect, it, vi } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { claude, createHost, machine, peer, sessionQueries } from '../../sdk/test/support/host.js';
import { WORK } from '../../sdk/test/support/work.js';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/claude-sdk.js')).fake);

/*
 * Each chat of a Claude session may hold its own permission mode, as VS
 * Code's Claude agent marks `permissionMode` `chatMutable`. A chat that set
 * its own keeps it, and the session's picker sets the mode of every chat that
 * holds none: the default chat, and a chat a tool or a plugin made. A chat a
 * client adds starts with the values the default chat runs on, as VS Code
 * starts one. Each chat runs a CLI of its own, started at its first send, so
 * the mode a chat runs on is the one its CLI was started with.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudeAgent.ts#L2306-L2308
 */

const URI = 'ahp-session:/chat-mode';
const OWN = 'ahp-chat:/0a0a0a0a-2222-4222-8222-000000000001';

type Client = ReturnType<ReturnType<typeof createHost>['accept']>;

/** Wait until `done` holds, by the clock. */
const until = async (done: () => boolean, what: string): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    if (done()) return;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  throw new Error(`${what} never happened in ${WAIT_MS} ms`);
};

const act = (client: Client, channel: string, action: Record<string, unknown>) =>
  client.handle({ method: 'dispatchAction', params: { channel, action } });

/** The mode the CLI of `chat`'s first send was started with, after sending one. */
const startedIn = async (client: Client, chat: string, turnId: string): Promise<unknown> => {
  const before = sessionQueries().length;
  await act(client, chat, { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' } } });
  await until(() => sessionQueries().length > before, `the CLI of ${chat}`);
  return sessionQueries().at(-1)?.options.permissionMode;
};

it('runs a chat on the mode it set for itself, and every other chat on the mode the session\'s picker set', async () => {
  const host = createHost({ path: WORK, agents: [claude({ paths: [WORK], preset: { cliStart: 'send' } })], ...machine(), sleepAfterMinutes: 0 });
  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { channel: 'ahp-root://', clientId: 'probe', protocolVersions: ['1.1.0'], initialSubscriptions: ['ahp-root://'] } });
  await client.handle({ method: 'createSession', params: { channel: URI, provider: 'claude' } });
  const main = String(((await client.handle({ method: 'subscribe', params: { channel: URI } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat);
  await client.handle({ method: 'createChat', params: { channel: URI, chat: OWN } });
  await client.handle({ method: 'subscribe', params: { channel: OWN } });

  // One chat sets its own mode, and the session's picker then sets another.
  await act(client, OWN, { type: 'chat/configChanged', config: { permissionMode: 'plan' } });
  await act(client, URI, { type: 'session/configChanged', config: { permissionMode: 'acceptEdits' } });
  const own = ((await client.handle({ method: 'subscribe', params: { channel: OWN } })) as { snapshot: { state: { config?: { values: Record<string, unknown> } } } }).snapshot.state;
  expect(own.config?.values).toMatchObject({ permissionMode: 'plan' });

  expect(await startedIn(client, main, 't1')).toBe('acceptEdits');
  expect(await startedIn(client, OWN, 't2')).toBe('plan');
});
