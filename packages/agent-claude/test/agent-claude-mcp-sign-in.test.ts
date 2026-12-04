import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { Bag, BoundTool, Session } from '@ahpd/sdk';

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
  /** The options of each CLI built, in order. */
  built: [] as Record<string, unknown>[],
}));

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  getSessionMessages: async () => [],
  query: ({ prompt, options }: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => {
    sdk.built.push(options);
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
  // GitHub's MCP server, moved to a closed port here, answers with the metadata GitHub publishes for it.
  protectedResource: async (url: string) => (url === 'http://127.0.0.1:9/mcp/'
    ? { resource: 'https://api.githubcopilot.com/mcp/', authorization_servers: ['https://github.com/login/oauth'], resource_name: 'GitHub MCP Server' }
    : { resource: RESOURCE, authorization_servers: ['https://login.example.com'] }),
}));

const { createSession } = await import('../src/session.js');
const { githubMcpServerOf } = await import('../../sdk/src/host/githubmcp.js');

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
  sdk.built = [];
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

/** A session under `cliStart: send`, with one remote server that waits for a sign-in, its CLI not started. */
async function beforeFirstSend(): Promise<Session> {
  const session = createSession({
    uri: 'ahp-session:/before-first-send',
    chatUri: 'ahp-chat:/before-first-send',
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-mcp-sign-in-')),
    mcpServers: { docs: { type: 'http', url: 'https://docs.example.com/mcp' } },
    preset: { cliStart: 'send' },
    emit: () => {},
  } as never);
  await settle();
  return session;
}

/** A tool a client offers, which is all `setTools` reads of one. */
const offeredTool = (name: string): BoundTool => ({
  owner: 'probe',
  definition: { name, description: name, inputSchema: { type: 'object', properties: {} } },
}) as unknown as BoundTool;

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

it('takes a token aimed at a server that connected without asking, and sends it on its next request', async () => {
  // The server answers its connect with 200, so it is in neither map that
  // waits for a sign-in.
  sdk.mcp = [{ name: 'docs', status: 'connected' }];
  const { session } = await signingIn();
  expect(session.awaiting?.()).toEqual([]);
  expect(stateOf(session)).toEqual({ kind: 'ready' });

  await expect(session.authenticated?.(RESOURCE, 'first', SERVER)).resolves.toBe(true);
  expect(header()).toBe('Bearer first');
  expect(sdk.reconnected).toEqual(['docs']);
  // What the next request of the server is sent with.
  expect(sdk.declared.at(-1)?.docs?.headers).toEqual({ Authorization: 'Bearer first' });
  expect(session.awaiting?.()).toEqual([]);
  await session.close();
});

it('renews and expires a token a server that never asked took', async () => {
  sdk.mcp = [{ name: 'docs', status: 'connected' }];
  const { session } = await signingIn();
  await expect(session.authenticated?.(RESOURCE, 'first', SERVER)).resolves.toBe(true);

  await expect(session.authenticated?.(RESOURCE, 'renewed', SERVER)).resolves.toBe(true);
  expect(header()).toBe('Bearer renewed');
  expect(sdk.reconnected).toEqual(['docs', 'docs']);

  await expect(session.expired?.(RESOURCE, SERVER)).resolves.toBe(true);
  expect(header()).toBeUndefined();
  expect(session.awaiting?.()).toEqual([RESOURCE]);
  expect(stateOf(session)).toMatchObject({ kind: 'authRequired', reason: 'expired', resource: { resource: RESOURCE } });

  await expect(session.authenticated?.(RESOURCE, 'again', SERVER)).resolves.toBe(true);
  expect(header()).toBe('Bearer again');
  expect(stateOf(session)).toEqual({ kind: 'ready' });
  await session.close();
});

it('keeps a token sent before the CLI starts, and starts its CLI with it', async () => {
  const session = await beforeFirstSend();
  expect(sdk.built).toEqual([]);
  await expect(session.authenticated?.(RESOURCE, 'before', SERVER)).resolves.toBe(true);
  expect(sdk.reconnected).toEqual([]);

  // A client's tools announced before the first send re-declare the set the
  // CLI starts with, and the header stays on the server.
  await expect(session.setTools?.([offeredTool('openFile')])).resolves.toBe(true);
  session.sendMessage('t1', 'go');
  await settle();

  expect(sdk.built).toHaveLength(1);
  const declared = (sdk.built[0]?.mcpServers as Record<string, Bag> | undefined)?.docs;
  expect((declared?.headers as Bag | undefined)?.Authorization).toBe('Bearer before');
  await session.close();
});

it('drops a token that expired before the CLI starts, and starts its CLI without it', async () => {
  const session = await beforeFirstSend();
  await expect(session.authenticated?.(RESOURCE, 'before', SERVER)).resolves.toBe(true);
  await expect(session.expired?.(RESOURCE, SERVER)).resolves.toBe(true);
  // The session has no CLI to re-declare the set to yet.
  expect(sdk.built).toEqual([]);

  session.sendMessage('t1', 'go');
  await settle();

  expect(sdk.built).toHaveLength(1);
  const declared = (sdk.built[0]?.mcpServers as Record<string, Bag> | undefined)?.docs;
  expect(declared?.url).toBe('https://docs.example.com/mcp');
  expect((declared?.headers as Bag | undefined)?.Authorization).toBeUndefined();
  expect(session.awaiting?.()).toEqual([RESOURCE]);
  expect(stateOf(session)).toMatchObject({ kind: 'authRequired', reason: 'expired', resource: { resource: RESOURCE } });
  await session.close();
});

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

/*
 * GitHub's MCP server, as the host hands it: the CLI reports it `needs-auth`,
 * the session draws GitHub's own resource, and a token aimed at it is its
 * `Authorization` header beside VS Code's two headers, and in no log line.
 */
it('signs GitHub\'s MCP server in with a targeted token, and logs no token', async () => {
  // At a closed port, so the session's own reads of the server reach nothing.
  const github = githubMcpServerOf({ githubMcpServerUrl: 'http://127.0.0.1:9/mcp/' }, () => true);
  const GITHUB = 'claude-internal:/mcp/github-mcp-server#mcp=github-mcp-server';
  sdk.mcp = [{ name: 'github-mcp-server', status: 'needs-auth' }];
  const sent: Bag[] = [];
  const logged: string[] = [];
  const session = createSession({
    uri: 'ahp-session:/github',
    chatUri: 'ahp-chat:/github',
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-mcp-sign-in-')),
    mcpServers: { 'github-mcp-server': { ...github! } },
    log: (line) => { logged.push(line); },
    emit: (_channel, action) => { sent.push(action as Bag); },
  });
  await settle();
  session.sendMessage('t1', 'go');
  await settle();

  expect(session.awaiting?.()).toEqual(['https://api.githubcopilot.com/mcp/']);
  const row = ((session.sessionState().customizations ?? []) as Bag[]).find((one) => one.id === GITHUB);
  expect(row?.state).toMatchObject({ kind: 'authRequired', resource: { resource: 'https://api.githubcopilot.com/mcp/' } });
  // The CLI was handed the server with no token of anybody's.
  const first = sdk.built.at(-1)?.mcpServers as Record<string, Bag> | undefined;
  expect(first?.['github-mcp-server']?.headers).toEqual({
    'X-MCP-Features': 'remote_mcp_ui_apps,mcp_apps_disable_form_deferral',
    'X-MCP-Tools': 'get_file_contents,search_code,get_copilot_space,list_copilot_spaces,web_search,search_users',
  });

  sdk.mcp = [{ name: 'github-mcp-server', status: 'connected' }];
  await expect(session.authenticated?.('https://api.githubcopilot.com/mcp/', 'gho_claude_secret', GITHUB)).resolves.toBe(true);
  expect(sdk.declared.at(-1)?.['github-mcp-server']?.headers).toMatchObject({
    Authorization: 'Bearer gho_claude_secret',
    'X-MCP-Features': 'remote_mcp_ui_apps,mcp_apps_disable_form_deferral',
  });
  expect(sdk.reconnected).toEqual(['github-mcp-server']);
  expect(session.awaiting?.()).toEqual([]);
  expect(logged.filter((line) => line.includes('gho_claude_secret'))).toEqual([]);
  expect(JSON.stringify(sent)).not.toContain('gho_claude_secret');
  await session.close();
});
