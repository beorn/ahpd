import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { Bag, Session } from '@ahpd/sdk';

/*
 * An MCP server's sign-in, as a client's token moves it.
 *
 * A token a client pushes is the server's `Authorization` header, and the
 * server is asked to connect again with it. The server stays one that waits
 * for a sign-in until that reconnect succeeds.
 *
 * `src/mcp.js`'s `protectedResource` is mocked because the real one fetches
 * the server's metadata off the network.
 */

const sdk = vi.hoisted(() => ({
  /** The MCP servers the CLI reports. */
  mcp: [] as Record<string, unknown>[],
  /** What `reconnectMcpServer` does, by default nothing. */
  reconnect: async (_name: string): Promise<void> => {},
  /** Each set of servers the session declared, in order. */
  declared: [] as Record<string, Record<string, unknown>>[],
  /** Each server the session asked to reconnect, in order. */
  reconnected: [] as string[],
  /** The frames the CLI answers the first prompt with. */
  frames: [] as Record<string, unknown>[],
  /** What the stream waits on after its frames, so a test can keep it open. */
  hold: Promise.resolve() as Promise<void>,
  /** Frames queued after the stream was held, which it reads on waking. */
  pushed: [] as Record<string, unknown>[],
  /** How many times the session read the servers' status. */
  statusReads: 0,
}));

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  getSessionMessages: async () => [],
  query: ({ prompt }: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => {
    let close = (): void => {};
    const closed = new Promise<void>((resolve) => { close = resolve; });
    return {
      async *[Symbol.asyncIterator]() {
        await prompt[Symbol.asyncIterator]().next();
        for (const frame of sdk.frames) yield frame;
        await sdk.hold;
        while (sdk.pushed.length > 0) yield sdk.pushed.shift() as Record<string, unknown>;
        await closed;
      },
      interrupt: async () => {},
      setPermissionMode: async () => {},
      setModel: async () => {},
      applyFlagSettings: async () => {},
      toggleMcpServer: async () => {},
      reconnectMcpServer: async (name: string) => {
        sdk.reconnected.push(name);
        await sdk.reconnect(name);
      },
      setMcpServers: async (servers: Record<string, Record<string, unknown>>) => {
        sdk.declared.push(structuredClone(servers));
      },
      initializationResult: async () => ({}),
      mcpServerStatus: async () => {
        sdk.statusReads += 1;
        return sdk.mcp;
      },
      reloadSkills: async () => ({ skills: [] }),
      reloadPlugins: async () => ({ plugins: [] }),
      supportedModels: async () => [],
      streamInput: async () => {},
      close,
    };
  },
}));

vi.mock('../src/mcp.js', async (original) => ({
  ...await original<typeof import('../src/mcp.js')>(),
  protectedResource: async () => ({ resource: RESOURCE, authorization_servers: ['https://login.example.com'] }),
}));

const { createSession } = await import('../src/session.js');

const RESOURCE = 'https://docs.example.com/';
const SERVER = 'claude-internal:/mcp/docs#mcp=docs';

const CONFIG = mkdtempSync(join(tmpdir(), 'ahpd-mcp-sign-in-config-'));
const configBefore = process.env.CLAUDE_CONFIG_DIR;
process.env.CLAUDE_CONFIG_DIR = CONFIG;
afterAll(() => {
  if (configBefore === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = configBefore;
});

beforeEach(() => {
  sdk.mcp = [{ name: 'docs', status: 'needs-auth' }];
  sdk.reconnect = async () => {};
  sdk.declared = [];
  sdk.reconnected = [];
  sdk.frames = [];
  sdk.hold = Promise.resolve();
  sdk.pushed = [];
  sdk.statusReads = 0;
});

const settle = async (times = 30): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setImmediate(r); });
};

/** A session with one remote server that waits for a sign-in, its CLI started by a first send. */
async function signingIn(): Promise<{ session: Session; sent: Bag[]; logged: string[] }> {
  const sent: Bag[] = [];
  const logged: string[] = [];
  const session = createSession({
    uri: 'ahp-session:/sign-in',
    chatUri: 'ahp-chat:/sign-in',
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-mcp-sign-in-')),
    mcpServers: { docs: { type: 'http', url: 'https://docs.example.com/mcp' } },
    log: (line) => { logged.push(line); },
    emit: (_channel, action) => { sent.push(action as Bag); },
  });
  await settle();
  session.sendMessage('t1', 'go');
  await settle();
  return { session, sent, logged };
}

/** The `Authorization` header the session last declared for the server. */
const header = (): unknown => (sdk.declared.at(-1)?.docs?.headers as Bag | undefined)?.Authorization;

it('keeps a server waiting for its sign-in when the reconnect with the token fails', async () => {
  const { session, logged } = await signingIn();
  expect(session.awaiting?.()).toEqual([RESOURCE]);

  sdk.reconnect = async () => { throw new Error('the server refused the connection'); };
  await expect(session.authenticated?.(RESOURCE, 'first', SERVER)).resolves.toBe(false);

  expect(header()).toBe('Bearer first');
  expect(session.awaiting?.()).toEqual([RESOURCE]);
  expect(logged.some((line) => line.includes('docs') && line.includes('the server refused the connection'))).toBe(true);

  // A second token is still taken, because the server still waits.
  sdk.reconnect = async () => {};
  await expect(session.authenticated?.(RESOURCE, 'second', SERVER)).resolves.toBe(true);
  expect(header()).toBe('Bearer second');
  await session.close();
});

it('renews the token of a server already signed in, when the token names it', async () => {
  const { session } = await signingIn();
  // The CLI connects the server on the reconnect with the first token.
  sdk.mcp = [{ name: 'docs', status: 'connected' }];
  await expect(session.authenticated?.(RESOURCE, 'first', SERVER)).resolves.toBe(true);
  expect(session.awaiting?.()).toEqual([]);

  await expect(session.authenticated?.(RESOURCE, 'renewed', SERVER)).resolves.toBe(true);
  expect(header()).toBe('Bearer renewed');
  expect(sdk.reconnected).toEqual(['docs', 'docs']);
  // A token that names no server goes to a server that waits, and none does.
  await expect(session.authenticated?.(RESOURCE, 'unnamed')).resolves.toBe(false);
  expect(header()).toBe('Bearer renewed');
  await session.close();
});

/** The server's state as the session last drew it. */
const stateOf = (session: Session): Bag | undefined => ((session.sessionState().customizations ?? []) as Bag[])
  .find((one) => one.id === SERVER)?.state as Bag | undefined;

it('draws an expired token as the server asking again, until a token signs it in', async () => {
  const { session } = await signingIn();
  sdk.mcp = [{ name: 'docs', status: 'connected' }];
  await expect(session.authenticated?.(RESOURCE, 'first', SERVER)).resolves.toBe(true);
  expect(stateOf(session)).toEqual({ kind: 'ready' });

  // Not the server's resource, so not its token.
  await expect(session.expired?.('https://other.example.com/', SERVER)).resolves.toBe(false);
  await expect(session.expired?.(RESOURCE, SERVER)).resolves.toBe(true);
  expect(header()).toBeUndefined();
  expect(session.awaiting?.()).toEqual([RESOURCE]);
  expect(stateOf(session)).toMatchObject({ kind: 'authRequired', reason: 'expired', resource: { resource: RESOURCE } });

  await expect(session.authenticated?.(RESOURCE, 'again', SERVER)).resolves.toBe(true);
  expect(header()).toBe('Bearer again');
  expect(stateOf(session)).toEqual({ kind: 'ready' });
  await session.close();
});

/** A call of the server's tool, as the CLI streams it. */
const called = (id: string, name: string): Record<string, unknown> => ({
  type: 'assistant', parent_tool_use_id: null, uuid: `a-${id}`,
  message: { id: `msg-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] },
});

/** A call's result, failed or not. */
const answered = (id: string, failed: boolean): Record<string, unknown> => ({
  type: 'user', parent_tool_use_id: null, uuid: `u-${id}`,
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: failed ? '401 Unauthorized' : 'ok', ...(failed ? { is_error: true } : {}) }] },
});

it('reads the server status again after a call of its tool fails, and draws the sign-in the CLI now asks for', async () => {
  sdk.mcp = [{ name: 'docs', status: 'connected' }];
  let release = (): void => {};
  sdk.hold = new Promise<void>((resolve) => { release = resolve; });
  sdk.frames = [called('toolu_bash', 'Bash'), called('toolu_docs', 'mcp__docs__search')];
  const { session, sent } = await signingIn();
  expect(stateOf(session)).toEqual({ kind: 'ready' });
  const before = sdk.statusReads;

  // A failed call of a tool that is no server's reads nothing again.
  sdk.pushed.push(answered('toolu_bash', true));
  // The CLI's refusal of the server's token, which moves the server itself.
  sdk.pushed.push(answered('toolu_docs', true));
  sdk.mcp = [{ name: 'docs', status: 'needs-auth' }];
  release();
  await settle();

  expect(sdk.statusReads).toBe(before + 1);
  expect(stateOf(session)).toMatchObject({ kind: 'authRequired', reason: 'required', resource: { resource: RESOURCE } });
  expect(sent.find((one) => one.type === 'session/mcpServerStateChanged' && one.id === SERVER)?.state)
    .toMatchObject({ kind: 'authRequired' });
  expect(session.awaiting?.()).toEqual([RESOURCE]);
  await session.close();
});
