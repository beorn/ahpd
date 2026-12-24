import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { Bag, BoundTool, Session } from '@ahpd/sdk';
import { WAIT_MS } from '../../../tools/wait.ts';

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
  // GitHub's MCP server, moved to a fake on loopback here, answers with the metadata GitHub publishes for it.
  protectedResource: async (url: string) => (url.includes('/github-mcp/')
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

/**
 * A fake of GitHub's MCP server on loopback: a request with no bearer is 401
 * with the `WWW-Authenticate` GitHub sends, and the headers of each request
 * are kept. `answer` replaces the 401, for a server that refuses nothing.
 */
const fakeGitHub = async (answer?: number): Promise<{ url: string; seen: IncomingHttpHeaders[]; close(): Promise<void> }> => {
  const seen: IncomingHttpHeaders[] = [];
  const server: Server = createServer((request, response) => {
    seen.push(request.headers);
    request.resume();
    request.on('end', () => {
      if (answer !== undefined) { response.writeHead(answer).end(); return; }
      response.writeHead(401, {
        'www-authenticate': 'Bearer error="invalid_request", error_description="No access token was provided in this request", resource_metadata="https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/"',
      }).end();
    });
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/github-mcp/`,
    seen,
    close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => { done(); }); }),
  };
};

/** A Claude session handed the host's GitHub entry at `url`, its CLI started by a first send. */
const githubSession = async (url: string) => {
  const github = githubMcpServerOf({ githubMcpServerUrl: url }, () => true);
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
  return { session, sent, logged };
};

const GITHUB = 'claude-internal:/mcp/github-mcp-server#mcp=github-mcp-server';

/** The GitHub server's row, as the session draws it now. */
const githubRow = (session: Session): Bag | undefined =>
  ((session.sessionState().customizations ?? []) as Bag[]).find((one) => one.id === GITHUB);

/*
 * GitHub's MCP server, as the host hands it and as the Claude CLI 2.1.325
 * reports it unsigned. The CLI runs its own OAuth on GitHub's 401, finds no
 * dynamic client registration, and says `failed`; or its connect outlasts the
 * CLI's 30 s bound. Either way the session asks the server once with no token,
 * reads its 401, and draws GitHub's own resource for a sign-in. A token aimed
 * at it is its `Authorization` header beside VS Code's two headers, which
 * turns the CLI's own OAuth off, and is in no log line.
 */
it.each([
  'Incompatible auth server: does not support dynamic client registration',
  'MCP server github-mcp-server connection timed out after 30000ms',
])('draws GitHub\'s MCP server as needing a sign-in when the CLI says "%s", and its token signs it in', async (error) => {
  const fake = await fakeGitHub();
  sdk.mcp = [{ name: 'github-mcp-server', status: 'failed', error }];
  const { session, sent, logged } = await githubSession(fake.url);

  await vi.waitFor(() => { expect(session.awaiting?.()).toEqual(['https://api.githubcopilot.com/mcp/']); }, { timeout: WAIT_MS });
  expect(githubRow(session)?.state).toMatchObject({ kind: 'authRequired', reason: 'required', resource: { resource: 'https://api.githubcopilot.com/mcp/' } });
  expect(githubRow(session)?.enablement).toEqual([{ kind: 'session', enabled: true }]);
  // The server was asked as the CLI asks it unsigned: VS Code's headers and no token.
  expect(fake.seen).toHaveLength(1);
  expect(fake.seen[0]?.authorization).toBeUndefined();
  expect(fake.seen[0]?.['x-mcp-tools']).toBe('get_file_contents,search_code,get_copilot_space,list_copilot_spaces,web_search,search_users');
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
  expect(githubRow(session)?.state).toEqual({ kind: 'ready' });
  expect(logged.filter((line) => line.includes('gho_claude_secret'))).toEqual([]);
  expect(JSON.stringify(sent)).not.toContain('gho_claude_secret');
  await session.close();
  await fake.close();
});

it('draws an expired GitHub token as expired while the CLI reports the server failed again', async () => {
  const fake = await fakeGitHub();
  sdk.mcp = [{ name: 'github-mcp-server', status: 'failed', error: 'Incompatible auth server: does not support dynamic client registration' }];
  const { session } = await githubSession(fake.url);
  await vi.waitFor(() => { expect(session.awaiting?.()).toHaveLength(1); }, { timeout: WAIT_MS });
  await session.authenticated?.('https://api.githubcopilot.com/mcp/', 'gho_short', GITHUB);

  await expect(session.expired?.('https://api.githubcopilot.com/mcp/', GITHUB)).resolves.toBe(true);
  expect(githubRow(session)?.state).toMatchObject({ kind: 'authRequired', reason: 'expired' });
  await session.close();
  await fake.close();
});

it('leaves a failed server that refuses nothing unsigned as an error, and asks it once', async () => {
  const fake = await fakeGitHub(500);
  sdk.mcp = [{ name: 'github-mcp-server', status: 'failed', error: 'spawn failed' }];
  const { session } = await githubSession(fake.url);
  await vi.waitFor(() => { expect(fake.seen).toHaveLength(1); }, { timeout: WAIT_MS });
  await settle();
  expect(session.awaiting?.()).toEqual([]);
  expect(githubRow(session)?.state).toEqual({ kind: 'error', error: { errorType: 'mcpServerFailed', message: 'spawn failed' } });
  // A status read again with the same failure asks the server nothing more.
  await session.startMcpServer?.(GITHUB);
  await settle();
  expect(fake.seen).toHaveLength(1);
  await session.close();
  await fake.close();
});
