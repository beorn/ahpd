import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AgentView, Bag, Emit, Engine, Session, Start } from '@ahpd/sdk';
import { loadPlugins } from '../../server/src/plugins.js';
import { echo } from '../../../examples/echo/agent.js';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { toolServers } from '../../sdk/src/tools/server.js';
import type { ToolsServers } from '../../sdk/src/tools/server.js';
import { GITHUB_MCP_SERVER_NAME, githubMcpServerOf } from '../../sdk/src/host/githubmcp.js';
import { acpAgent } from '../src/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolderSoon } from '../../../tools/holders.ts';

/*
 * GitHub's MCP server, through the host's pass-through, as an ACP agent is
 * handed it.
 *
 * The upstream is a fake that answers as GitHub's server does: a request with
 * no token is 401 with a `WWW-Authenticate` naming its protected resource
 * metadata, and one with a bearer is 200. `githubMcpServerUrl` points the
 * host's entry at it, so no case reaches GitHub. This test plays the agent: it
 * calls the URL and token the session handed it.
 * https://api.githubcopilot.com/.well-known/oauth-protected-resource/mcp/
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));
const ROW = `acp-internal:/mcp/${GITHUB_MCP_SERVER_NAME}#mcp=${GITHUB_MCP_SERVER_NAME}`;

const made: string[] = [];
const started: Session[] = [];
let upstream: Server;
let at: string;
let seen: Record<string, string | undefined>[];
let servers: ToolsServers;

beforeEach(async () => {
  seen = [];
  upstream = createServer((request: IncomingMessage, response) => {
    const base = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    if (request.url === '/.well-known/oauth-protected-resource/mcp/') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        resource: at,
        authorization_servers: ['https://github.com/login/oauth'],
        scopes_supported: ['repo', 'read:org'],
        resource_name: 'GitHub MCP Server',
      }));
      return;
    }
    request.resume();
    request.on('end', () => {
      seen.push({
        authorization: request.headers.authorization,
        features: request.headers['x-mcp-features'] as string | undefined,
        tools: request.headers['x-mcp-tools'] as string | undefined,
      });
      if (request.headers.authorization === undefined) {
        // GitHub's own words, checked 2026-12-04.
        response.writeHead(401, {
          'www-authenticate': `Bearer error="invalid_request", error_description="No access token was provided in this request", resource_metadata="${base}/.well-known/oauth-protected-resource/mcp/"`,
        });
        response.end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}');
    });
  });
  await new Promise<void>((resolve) => { upstream.listen(0, '127.0.0.1', resolve); });
  at = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/mcp/`;
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242' });
});

afterEach(async () => {
  for (const session of started.splice(0)) session.close();
  upstream.closeAllConnections();
  await new Promise<void>((resolve) => { upstream.close(() => { resolve(); }); });
  for (const path of made.splice(0)) await clearFolderSoon(path);
});

const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 1); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

const requests = (log: string): { method?: string; params?: Record<string, unknown> }[] => {
  try {
    return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as { method?: string; params?: Record<string, unknown> });
  }
  catch {
    return [];
  }
};

/** A session over the fixture, handed the host's GitHub entry, moved to the fake. */
async function talking(id: string) {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-github-'));
  made.push(dir);
  const log = join(dir, 'requests.jsonl');
  const actions: Bag[] = [];
  const lines: string[] = [];
  const emit: Emit = (_channel, action) => { actions.push(action); };
  const agent = acpAgent({ command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log }, provider: 'acp', hostTools: false, log: (line) => { lines.push(line); } });
  const github = githubMcpServerOf({ githubMcpServerUrl: at }, () => true);
  const start: Start = {
    uri: `ahp-session:/${id}`,
    chatUri: `ahp-chat:/${id}`,
    settings: {},
    schema: () => ({ type: 'object', properties: {} }),
    emit,
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    trusted: () => true,
    mcpServers: { [GITHUB_MCP_SERVER_NAME]: github! },
    proxyServer: (upstreamServer) => servers.openProxy(upstreamServer),
  };
  const session = await agent.create(start);
  started.push(session);
  const ended = () => actions.filter((one) => one.type === 'chat/turnComplete' || one.type === 'chat/turnCancelled' || one.type === 'chat/error').length;
  session.sendMessage('t1', 'hi');
  await until(() => ended() > 0);
  const handed = (requests(log).find((one) => one.method === 'session/new')?.params?.['mcpServers'] as Bag[])[0] as { name: string; url: string; headers: { name: string; value: string }[] };
  /** One request from the agent, to the URL and with the token it was handed. */
  const call = async (): Promise<unknown> => (await servers.request(new Request(handed.url, {
    method: 'POST',
    headers: { authorization: handed.headers[0]!.value, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
  })))?.json();
  const row = (): Bag | undefined => session.customizations().find((one) => one.id === ROW);
  return { session, handed, call, row, lines, actions };
}

it('draws the server as needing a sign-in from GitHub\'s challenge, and its owner\'s token signs it in', async () => {
  const { session, handed, call, row, lines, actions } = await talking('github');
  // The agent is handed the pass-through, named as the host names the server.
  expect(handed.name).toBe(GITHUB_MCP_SERVER_NAME);
  expect(handed.url).toMatch(/^http:\/\/127\.0\.0\.1:4242\/ahp-mcp\//u);

  // The fork's proxy reports the upstream refusal in the tool's JSON-RPC response.
  expect(await call()).toMatchObject({ id: 1, error: { code: -32001, message: expect.stringContaining('401') } });
  await until(() => (row()?.state as Bag | undefined)?.kind === 'authRequired');
  expect(row()?.state).toMatchObject({
    kind: 'authRequired',
    reason: 'required',
    resource: { resource: at, authorization_servers: ['https://github.com/login/oauth'] },
  });
  // VS Code's two headers reach the server, and no token was sent.
  expect(seen.at(-1)).toEqual({
    authorization: undefined,
    features: 'remote_mcp_ui_apps,mcp_apps_disable_form_deferral',
    tools: 'get_file_contents,search_code,get_copilot_space,list_copilot_spaces,web_search,search_users',
  });

  expect(await session.authenticated?.(at, 'gho_acp_secret', ROW)).toBe(true);
  expect(row()?.state).toEqual({ kind: 'ready' });
  expect(await call()).toEqual({ jsonrpc: '2.0', id: 1, result: { tools: [] } });
  expect(seen.at(-1)?.authorization).toBe('Bearer gho_acp_secret');

  // The token is in no line the backend logged, no action it said, and not in
  // what the agent was handed.
  expect(lines.filter((line) => line.includes('gho_acp_secret'))).toEqual([]);
  expect(JSON.stringify(actions)).not.toContain('gho_acp_secret');
  expect(JSON.stringify(handed)).not.toContain('gho_acp_secret');
});

it('takes no token that names no server', async () => {
  const { session, call } = await talking('untargeted');
  expect(await session.authenticated?.(at, 'gho_untargeted')).toBe(false);
  expect(await call()).toMatchObject({ id: 1, error: { code: -32001, message: expect.stringContaining('401') } });
  expect(seen.every((one) => one.authorization === undefined)).toBe(true);
});

/*
 * Copilot's CLI starts GitHub's MCP server itself, so a session of the
 * `copilot` row, or of a record based on it, is not handed the host's, unless
 * the record's own `mcpServers` names it. Every other row is handed it.
 */
const REPO = join(import.meta.dirname, '../../..');

/** The `acp` engine, as the daemon's loader registers it. */
const engine = async (): Promise<Engine> => {
  const { options } = await loadPlugins([{ name: './packages/agent-acp/src/index.ts', options: {} }], {
    base: { path: '/tmp/acp-github', agents: [echo({ path: '/tmp/acp-github' })] },
    configDir: REPO,
    cwd: REPO,
    log: () => {},
  });
  const acp = options.engines?.['acp'];
  if (acp === undefined) throw new Error('no acp engine was registered');
  return acp;
};

/** The names of the servers a record's session hands its agent on `session/new`. */
const handedBy = async (id: string, config: Bag, mcpServers?: string[]): Promise<string[]> => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-own-'));
  made.push(dir);
  const log = join(dir, 'requests.jsonl');
  const view: AgentView = {
    id, engine: 'acp', owner: 'host', name: id, description: undefined, icon: undefined, model: undefined,
    ...(mcpServers === undefined ? {} : { mcpServers }),
    config: { command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log }, hostTools: false, ...config },
  };
  const actions: Bag[] = [];
  const agent = (await engine()).open(view);
  const session = await agent.create({
    uri: `ahp-session:/${id}`,
    chatUri: `ahp-chat:/${id}`,
    settings: {},
    schema: () => ({ type: 'object', properties: {} }),
    emit: (_channel, action) => { actions.push(action); },
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    trusted: () => true,
    mcpServers: { desk: { type: 'http', url: at }, [GITHUB_MCP_SERVER_NAME]: githubMcpServerOf({ githubMcpServerUrl: at }, () => true)! },
    proxyServer: (upstreamServer) => servers.openProxy(upstreamServer),
  });
  started.push(session);
  session.sendMessage('t1', 'hi');
  await until(() => actions.some((one) => one.type === 'chat/turnComplete' || one.type === 'chat/error'));
  const opened = requests(log).find((one) => one.method === 'session/new')?.params?.['mcpServers'] as Bag[] | undefined;
  // The servers it draws are the ones it was handed.
  const drawn = session.customizations().filter((one) => one.type === 'mcpServer').map((one) => String(one.name));
  expect(drawn.sort()).toEqual((opened ?? []).map((one) => String(one.name)).sort());
  return (opened ?? []).map((one) => String(one.name));
};

it('hands a copilot session the host\'s other servers and not GitHub\'s, and a gemini session both', async () => {
  expect(await handedBy('copilot', {})).toEqual(['desk']);
  expect(await handedBy('my-copilot', { base: 'copilot' })).toEqual(['desk']);
  expect(await handedBy('gemini', {})).toEqual(['desk', GITHUB_MCP_SERVER_NAME]);
});

it('hands a copilot record GitHub\'s server when its own mcpServers names it', async () => {
  expect(await handedBy('copilot', {}, ['desk', GITHUB_MCP_SERVER_NAME])).toEqual(['desk', GITHUB_MCP_SERVER_NAME]);
  expect(await handedBy('copilot', {}, ['desk'])).toEqual(['desk']);
});
