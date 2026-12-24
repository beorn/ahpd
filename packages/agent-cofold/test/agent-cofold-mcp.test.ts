import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createFakeModel } from '@cofold/agents/testing';
import type { Bag, McpServer, Session, Start } from '@ahpd/sdk';
import { cofoldAgent } from '../src/index.js';
import { startedNow } from '../../sdk/test/support/started.js';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * The host's MCP servers in a cofold session.
 *
 * A cofold session connects each server of `Start.mcpServers` through
 * `@cofold/mcp-client`, offers the model its tools, draws each server as a row
 * with its state, takes a client's targeted token for one, and starts and
 * stops one on request, as an agent-pi session does. The server is a fake on
 * loopback, the model is a script, and the store is in memory: nothing here
 * reaches the network.
 */

vi.setConfig({ testTimeout: 30_000 });

type Script = Parameters<typeof createFakeModel>[0]['script'];

/** A fake MCP server over Streamable HTTP, which may ask for a bearer. */
interface Fake {
  url: string;
  /** The `Authorization` header of each request, in order, `''` where there was none. */
  auths: string[];
  /** Whether a request with no bearer is refused, as GitHub's server refuses one. */
  bearer: boolean;
  close(): Promise<void>;
}

const reply = (id: unknown, method: string, params: Bag): Bag => {
  if (method === 'initialize') {
    return { jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } };
  }
  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: [{ name: 'echo', description: 'Say it back', inputSchema: { type: 'object', properties: { text: { type: 'string' } } }, annotations: { readOnlyHint: true } }] } };
  }
  const args = (params.arguments ?? {}) as Bag;
  return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `http:${String(args.text)}` }] } };
};

const body = (request: IncomingMessage): Promise<Bag> => new Promise((done) => {
  let text = '';
  request.on('data', (chunk: Buffer) => { text += chunk.toString(); });
  request.on('end', () => { done(JSON.parse(text) as Bag); });
});

const fakes: Fake[] = [];
afterEach(async () => { await Promise.all(fakes.splice(0).map((one) => one.close())); });

const fake = async (bearer: boolean): Promise<Fake> => {
  const made: Fake = { url: '', auths: [], bearer, close: async () => undefined };
  const server: Server = createServer((request, response) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    if (request.method === 'GET' && request.url === '/.well-known/oauth-protected-resource/mcp') {
      response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ resource: made.url, authorization_servers: ['https://login.example'], scopes_supported: ['repo'] }));
      return;
    }
    if (request.method !== 'POST') { response.writeHead(404).end(); return; }
    void body(request).then((message) => {
      made.auths.push(request.headers.authorization ?? '');
      if (made.bearer && request.headers.authorization === undefined) {
        response.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` }).end();
        return;
      }
      if (message.id === undefined) { response.writeHead(202).end(); return; }
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply(message.id, String(message.method), (message.params ?? {}) as Bag)));
    });
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  made.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  made.close = () => new Promise((done) => { server.closeAllConnections(); server.close(() => { done(); }); });
  fakes.push(made);
  return made;
};

/** One cofold session over a scripted model, handed these servers, and what it emitted. */
const opened = (servers: Record<string, McpServer>, script: Script) => {
  const model = createFakeModel({ script, stream: true });
  const agent = cofoldAgent({ adapter: model, memory: true, tools: { files: false, shell: false, web: false, memory: false } });
  const sent: Bag[] = [];
  const session: Session = startedNow(agent.create({
    uri: 'ahp-session:/mcp',
    chatUri: 'ahp-chat:/mcp',
    settings: { ...agent.defaults() },
    workingDirectory: mkdtempSync(join(tmpdir(), 'ahpd-cofold-mcp-')),
    schema: () => agent.schema(),
    emit: (_channel: string, action: Bag) => { sent.push(action); },
    tools: [],
    mcpServers: servers,
  } as unknown as Start));
  const ended = (): number => sent.filter((one) => one.type === 'chat/turnComplete' || one.type === 'chat/error').length;
  return { model, session, sent, ended };
};

/** A server's row in a session's customizations. */
const rowOf = (session: Session, name: string): Bag | undefined =>
  session.customizations().find((one) => one.type === 'mcpServer' && one.name === name);

const ID = 'cofold-internal:/mcp/docs#mcp=docs';

it('refuses unresolved credential references before connecting an MCP server', async () => {
  const docs = await fake(false);
  expect(() => opened({ docs: {
    type: 'http', url: docs.url, headers: { Authorization: { $secret: 'host:docs' } },
  } }, [])).toThrow('MCP_SERVER_VALUE_NOT_A_STRING: docs header Authorization');
  expect(docs.auths).toEqual([]);
});

it('offers the model a server\'s tool, runs its call, and draws the server ready', async () => {
  const docs = await fake(false);
  const { model, session, sent, ended } = opened({ docs: { type: 'http', url: docs.url } }, [
    { toolCalls: [{ name: 'mcp__docs__echo', input: { text: 'hi' }, callId: 'c1' }] },
    { text: 'done' },
  ]);
  await vi.waitFor(() => { expect(rowOf(session, 'docs')?.state).toEqual({ kind: 'ready' }); }, { timeout: WAIT_MS });
  expect(rowOf(session, 'docs')?.id).toBe(ID);
  // The row is said, so a client that watches the session draws it.
  expect(sent.some((one) => one.type === 'session/customizationsChanged')).toBe(true);

  session.sendMessage('t1', 'use the tool');
  await vi.waitFor(() => { expect(ended()).toBe(1); }, { timeout: WAIT_MS });
  // The tool's answer went back to the model.
  expect(JSON.stringify(model.requests.at(-1))).toContain('http:hi');
  session.close();
});

it('draws a 401 as authRequired, and its targeted token rides on the next request', async () => {
  const docs = await fake(true);
  const { session } = opened({ docs: { type: 'http', url: docs.url } }, [{ text: 'ok' }]);
  // From the metadata the challenge named.
  await vi.waitFor(() => {
    expect(rowOf(session, 'docs')?.state).toMatchObject({
      kind: 'authRequired', reason: 'required', requiredScopes: ['repo'], resource: { resource: docs.url, authorization_servers: ['https://login.example'] },
    });
  }, { timeout: WAIT_MS });
  expect(docs.auths.every((one) => one === '')).toBe(true);

  // A token that names no server is not this session's.
  expect(await session.authenticated?.(docs.url, 'untargeted')).toBe(false);
  expect(await session.authenticated?.(docs.url, 'tok-1', ID)).toBe(true);
  expect(rowOf(session, 'docs')?.state).toEqual({ kind: 'ready' });
  expect(docs.auths.at(-1)).toBe('Bearer tok-1');
  expect(docs.auths).not.toContain('Bearer untargeted');
  session.close();
});

it('takes the token away when it expires, and draws the server expired', async () => {
  const docs = await fake(true);
  const { session } = opened({ docs: { type: 'http', url: docs.url } }, [{ text: 'ok' }]);
  await vi.waitFor(() => { expect(rowOf(session, 'docs')?.state).toMatchObject({ kind: 'authRequired' }); }, { timeout: WAIT_MS });
  expect(await session.authenticated?.(docs.url, 'short', ID)).toBe(true);

  expect(await session.expired?.(docs.url, ID)).toBe(true);
  expect(rowOf(session, 'docs')?.state).toMatchObject({ kind: 'authRequired', reason: 'expired', resource: { resource: docs.url } });
  // Started again, the server is asked with no token.
  const before = docs.auths.length;
  expect(await session.startMcpServer?.('docs')).toBe(true);
  expect(docs.auths.slice(before).every((one) => one === '')).toBe(true);
  session.close();
});

it('stops and starts one server on request, and its tools leave and come back', async () => {
  const docs = await fake(false);
  const { model, session, ended } = opened({ docs: { type: 'http', url: docs.url } }, [{ text: 'one' }, { text: 'two' }]);
  await vi.waitFor(() => { expect(rowOf(session, 'docs')?.state).toEqual({ kind: 'ready' }); }, { timeout: WAIT_MS });

  expect(await session.stopMcpServer?.(ID)).toBe(true);
  expect(rowOf(session, 'docs')?.state).toEqual({ kind: 'stopped' });
  session.sendMessage('t1', 'first');
  await vi.waitFor(() => { expect(ended()).toBe(1); }, { timeout: WAIT_MS });
  expect(JSON.stringify(model.requests.at(-1))).not.toContain('mcp__docs__echo');

  expect(await session.startMcpServer?.(ID)).toBe(true);
  expect(rowOf(session, 'docs')?.state).toEqual({ kind: 'ready' });
  session.sendMessage('t2', 'second');
  await vi.waitFor(() => { expect(ended()).toBe(2); }, { timeout: WAIT_MS });
  expect(JSON.stringify(model.requests.at(-1))).toContain('mcp__docs__echo');
  // Plugin child ids (#mcp=<name>) also resolve to the server.
  expect(await session.stopMcpServer?.('file:///plugin/.mcp.json#mcp=docs')).toBe(true);
  expect(rowOf(session, 'docs')?.state).toEqual({ kind: 'stopped' });
  expect(await session.startMcpServer?.('file:///plugin/.mcp.json#mcp=docs')).toBe(true);
  expect(rowOf(session, 'docs')?.state).toEqual({ kind: 'ready' });
  // A name this session does not hold is not its to start or stop.
  expect(await session.stopMcpServer?.('nowhere')).toBe(false);
  session.close();
});
