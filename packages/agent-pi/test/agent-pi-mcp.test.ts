import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createHost } from '../../sdk/src/host.js';
import { ROOT } from '../../sdk/src/host/channels.js';
import { fileResources } from '../../sdk/src/resources/resources.js';
import type { Bag, McpServer, Peer } from '../../sdk/src/types/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { piAgent } from '../src/agent.js';
import { createPiMcp } from '../src/mcp.js';
import type { ServerTool } from '../src/mcp.js';
import { fakePi, opened, root } from './fake-pi.js';

// A fake MCP server over Streamable HTTP -----------------------------------

type Mode = 'open' | 'bearer' | 'malformed';

interface Fake {
  url: string;
  /** The `Authorization` header of each request, in order, `''` where there was none. */
  auths: string[];
  /** The methods asked, in order. */
  asked: string[];
  mode: Mode;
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

const fakeHttp = async (mode: Mode): Promise<Fake> => {
  const fake: Fake = { url: '', auths: [], asked: [], mode, close: async () => undefined };
  const server: Server = createServer((request, response) => {
    if (request.method !== 'POST') { response.writeHead(404).end(); return; }
    void body(request).then((message) => {
      const method = String(message.method);
      fake.asked.push(method);
      fake.auths.push(request.headers.authorization ?? '');
      if (fake.mode === 'bearer' && request.headers.authorization === undefined) {
        response.writeHead(401, { 'www-authenticate': 'Bearer realm="fake"' }).end();
        return;
      }
      if (message.id === undefined) { response.writeHead(202).end(); return; }
      if (fake.mode === 'malformed' && method === 'tools/call') {
        response.writeHead(200, { 'content-type': 'application/json' }).end('<html>not json</html>');
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply(message.id, method, (message.params ?? {}) as Bag)));
    });
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  fake.close = () => new Promise((done) => { server.closeAllConnections(); server.close(() => { done(); }); });
  return fake;
};

/** A fake MCP server as a process: one JSON-RPC message per line. */
const STDIO = `
import { createInterface } from 'node:readline';
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  if (message.method === 'initialize') {
    send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
  } else if (message.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'shout', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] } });
  } else {
    send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'stdio:' + String(message.params.arguments.text).toUpperCase() + ':' + String(process.env.FAKE_MCP_BASE) }] } });
  }
});
`;

const stdioServer = (): McpServer => {
  const script = join(root, 'fake-mcp-stdio.mjs');
  writeFileSync(script, STDIO);
  return { type: 'stdio', command: process.execPath, args: [script] };
};

const fakes: Fake[] = [];
const fake = async (mode: Mode): Promise<Fake> => {
  const made = await fakeHttp(mode);
  fakes.push(made);
  return made;
};
afterEach(async () => { await Promise.all(fakes.splice(0).map((one) => one.close())); });

/** The server rows of a session, by name. */
const rowsOf = (list: Bag[]): Record<string, Bag> => Object.fromEntries(
  list.filter((one) => one.type === 'mcpServer').map((one) => [String(one.name), one]),
);

const stateOf = (list: Bag[], name: string): Bag => (rowsOf(list)[name]?.state ?? {}) as Bag;

/** Call a pi tool the way pi does. */
const call = async (tools: { name: string; execute: (...args: never[]) => Promise<unknown> }[] | undefined, name: string, params: Bag): Promise<string> => {
  const tool = tools?.find((one) => one.name === name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  const result = await (tool.execute as unknown as (...args: unknown[]) => Promise<Bag>)('c1', params, undefined, undefined, undefined) as { content: { text: string }[] };
  return result.content.map((one) => one.text).join('');
};

const created = (servers: Record<string, McpServer>, extra: Partial<Parameters<typeof createPiMcp>[0]> = {}) =>
  createPiMcp({ uri: 'ahp-session:/s1', servers, baseEnv: { PATH: process.env.PATH ?? '', FAKE_MCP_BASE: 'base' }, cwd: root, changed: () => undefined, ...extra });

const serverText = async (tool: ServerTool | undefined, params: Bag): Promise<string> => {
  const answer = await tool?.call(params);
  return answer?.content.map((part) => part.type === 'text' ? part.text : '').join('') ?? '';
};

// Through a session --------------------------------------------------------

it('offers pi the tools of an http and a stdio server, and each row reads ready', async () => {
  const web = await fake('open');
  const { session, pi } = opened({ mcpServers: { web: { type: 'http', url: web.url }, local: stdioServer() } });
  expect(stateOf(session.customizations(), 'web')).toEqual({ kind: 'starting' });
  session.sendMessage('t1', 'hello');
  await vi.waitFor(() => { expect(pi.opens.length).toBe(1); }, { timeout: WAIT_MS });
  const tools = pi.opens[0]?.tools;
  expect((tools ?? []).map((one) => one.name).sort()).toEqual(['mcp__local__shout', 'mcp__web__echo']);
  expect(await call(tools, 'mcp__web__echo', { text: 'hi' })).toBe('http:hi');
  // The stdio server starts from the base the session names, not the daemon's whole environment.
  expect(await call(tools, 'mcp__local__shout', { text: 'hi' })).toMatch(/^stdio:HI:/);
  expect(stateOf(session.customizations(), 'web')).toEqual({ kind: 'ready' });
  expect(stateOf(session.customizations(), 'local')).toEqual({ kind: 'ready' });
  session.close();
});

it('reads failed with its reason for a server that does not start', async () => {
  const { session } = opened({ mcpServers: { gone: { type: 'stdio', command: join(root, 'no-such-command') } } });
  session.sendMessage('t1', 'hello');
  await vi.waitFor(() => { expect(stateOf(session.customizations(), 'gone').kind).toBe('error'); }, { timeout: WAIT_MS });
  const state = stateOf(session.customizations(), 'gone');
  expect((state.error as Bag).errorType).toBe('mcpServerFailed');
  expect(String((state.error as Bag).message)).not.toBe('');
  session.close();
});

it('stops a server, taking its tools from the list, and starts it again', async () => {
  const web = await fake('open');
  const { session, pi } = opened({ mcpServers: { web: { type: 'http', url: web.url } } });
  session.sendMessage('t1', 'one');
  await vi.waitFor(() => { expect(pi.opens.length).toBe(1); }, { timeout: WAIT_MS });
  expect(await session.stopMcpServer?.('web')).toBe(true);
  expect(stateOf(session.customizations(), 'web')).toEqual({ kind: 'stopped' });
  expect(await session.stopMcpServer?.('nothing')).toBe(false);
  expect(await session.startMcpServer?.('nothing')).toBe(false);
  session.sendMessage('t2', 'two');
  await vi.waitFor(() => { expect(pi.opens.length).toBe(2); }, { timeout: WAIT_MS });
  expect((pi.opens[1]?.tools ?? []).map((one) => one.name)).toEqual([]);
  expect(await session.startMcpServer?.('web')).toBe(true);
  expect(stateOf(session.customizations(), 'web')).toEqual({ kind: 'ready' });
  session.sendMessage('t3', 'three');
  await vi.waitFor(() => { expect(pi.opens.length).toBe(3); }, { timeout: WAIT_MS });
  expect((pi.opens[2]?.tools ?? []).map((one) => one.name)).toEqual(['mcp__web__echo']);
  session.close();
});

it('draws a server that answers 401 as authRequired, and a token signs it in', async () => {
  const web = await fake('bearer');
  const { session, pi } = opened({ mcpServers: { web: { type: 'http', url: web.url } } });
  session.sendMessage('t1', 'one');
  await vi.waitFor(() => { expect(stateOf(session.customizations(), 'web').kind).toBe('authRequired'); }, { timeout: WAIT_MS });
  const state = stateOf(session.customizations(), 'web');
  expect(state.reason).toBe('required');
  expect((state.resource as Bag).resource).toBe(web.url);
  const id = String(rowsOf(session.customizations()).web?.id);
  expect(await session.authenticated?.(web.url, 'tok-1', id)).toBe(true);
  expect(stateOf(session.customizations(), 'web')).toEqual({ kind: 'ready' });
  // A server the session does not hold is not signed in.
  expect(await session.authenticated?.(web.url, 'tok-1', 'other')).toBe(false);
  session.sendMessage('t2', 'two');
  await vi.waitFor(() => { expect(pi.opens.length).toBeGreaterThan(0); }, { timeout: WAIT_MS });
  session.close();
});

// The servers' own state ---------------------------------------------------

it('sends a targeted token on the next request, and a renewal needs no reconnect', async () => {
  const web = await fake('bearer');
  const mcp = created({ web: { type: 'http', url: web.url } });
  await mcp.open();
  const id = String(mcp.rows()[0]?.id);
  expect(await mcp.authenticated(id, 'first')).toBe(true);
  const tool = mcp.tools()[0];
  expect(await serverText(tool, { text: 'a' })).toBe('http:a');
  expect(web.auths.at(-1)).toBe('Bearer first');
  const initializes = web.asked.filter((one) => one === 'initialize').length;
  expect(await mcp.authenticated(id, 'second')).toBe(true);
  expect(await serverText(tool, { text: 'b' })).toBe('http:b');
  expect(web.auths.at(-1)).toBe('Bearer second');
  expect(web.asked.filter((one) => one === 'initialize').length).toBe(initializes);
  await mcp.close();
});

it('takes a token away when it expires, and the row reads expired', async () => {
  const web = await fake('bearer');
  const mcp = created({ web: { type: 'http', url: web.url } });
  await mcp.open();
  const id = String(mcp.rows()[0]?.id);
  await mcp.authenticated(id, 'first');
  expect(await mcp.expired(id)).toBe(true);
  const state = mcp.rows()[0]?.state as Bag;
  expect(state.kind).toBe('authRequired');
  expect(state.reason).toBe('expired');
  // Nothing was kept to expire twice, and a server that is not an http one has none.
  expect(await mcp.expired(id)).toBe(false);
  expect(await mcp.expired('nothing')).toBe(false);
  await mcp.close();
});

it('draws a server whose call is refused 401 as authRequired', async () => {
  const web = await fake('open');
  const mcp = created({ web: { type: 'http', url: web.url } });
  await mcp.open();
  const id = String(mcp.rows()[0]?.id);
  await mcp.authenticated(id, 'first');
  expect((mcp.rows()[0]?.state as Bag).kind).toBe('ready');
  web.mode = 'bearer';
  await mcp.expired(id);
  await expect(mcp.tools()[0]?.call({ text: 'a' })).rejects.toThrow();
  await vi.waitFor(() => { expect((mcp.rows()[0]?.state as Bag).kind).toBe('authRequired'); }, { timeout: WAIT_MS });
  await mcp.close();
});

it('fails a call on a malformed reply with a message that names the server', async () => {
  const web = await fake('malformed');
  const mcp = created({ docs: { type: 'http', url: web.url } });
  await mcp.open();
  await expect(mcp.tools()[0]?.call({ text: 'a' })).rejects.toThrow(/docs/);
  await mcp.close();
});

it("starts a stdio server from the session's base environment", async () => {
  const mcp = created({ local: stdioServer() });
  await mcp.open();
  expect(await serverText(mcp.tools()[0], { text: 'hi' })).toBe('stdio:HI:base');
  await mcp.close();
});

it('bounds HTTP listing and each call by the server entry or default', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const { id, method, params } = JSON.parse(String(init?.body)) as { id: number; method: string; params: Bag };
    return Response.json(reply(id, method, params));
  });
  const startup = vi.spyOn(AbortSignal, 'timeout');
  const timers = vi.spyOn(globalThis, 'setTimeout');
  try {
    for (const [timeoutMs, expected] of [[undefined, 60_000], [5_000, 5_000], [0, undefined]] as const) {
      const mcp = created({ one: { type: 'http', url: 'http://127.0.0.1:1/mcp', ...(timeoutMs === undefined ? {} : { timeoutMs }) } }, { fetch });
      startup.mockClear();
      await mcp.open();
      expect(startup).toHaveBeenCalledWith(10_000);
      timers.mockClear();
      expect(await serverText(mcp.tools()[0], { text: 'hi' })).toBe('http:hi');
      expect(timers.mock.calls.map((args) => args[1])).toEqual(expected === undefined ? [] : [expected]);
      await mcp.close();
    }
  }
  finally { timers.mockRestore(); startup.mockRestore(); }
});

it('names each server\'s log on its row, and writes what the server did there', async () => {
  const lines: string[] = [];
  const connect = (async () => ({
    tools: () => [{ name: 'echo', inputSchema: { type: 'object' } }],
    call: async () => ({ isError: true, content: [] }),
    close: async () => undefined,
  })) as unknown as NonNullable<Parameters<typeof createPiMcp>[0]['connect']>;
  const mcp = created({ one: stdioServer() }, {
    connect, serverLog: (server, line) => { lines.push(`${server} ${line.level} ${line.message}`); },
  });
  await mcp.open();
  expect(String(((mcp.rows()[0] ?? {})._meta as Bag | undefined)?.['vscode.agentHost/mcpServerLogs'])).toMatch(/^ahp-otlp:\/\/mcp-logs\//);
  await expect(mcp.tools()[0]?.call({})).resolves.toMatchObject({ isError: true });
  await mcp.stop('one');
  expect(lines).toEqual(['one info state ready', 'one warn echo answered an error', 'one info state stopped']);
  // A host that keeps no server logs gets rows that name none.
  const quiet = created({ one: { type: 'http', url: 'http://127.0.0.1:1/mcp' } }, { connect });
  expect(((quiet.rows()[0] ?? {})._meta as Bag | undefined)?.['vscode.agentHost/mcpServerLogs']).toBeUndefined();
});

/** A stdio MCP server that logs process start, stdin EOF, and tool calls to `logFile`. */
const loggedStdioServer = (logFile: string): McpServer => {
  const script = join(root, `logged-mcp-stdio-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(script, `
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const log = (entry) => appendFileSync(${JSON.stringify(logFile)}, entry + '\\n');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
log('start:' + process.pid);
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  if (message.method === 'initialize') {
    send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'logged', version: '1' } } });
  } else if (message.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'ping', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] } });
  } else {
    log('call:' + process.pid + ':' + String(message.params?.arguments?.text ?? ''));
    send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'pong:' + process.pid }] } });
  }
});
rl.on('close', () => {
  log('eof:' + process.pid);
  process.exit(0);
});
`);
  return { type: 'stdio', command: process.execPath, args: [script] };
};

const readLog = (logFile: string): string[] => {
  try { return readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean); }
  catch { return []; }
};

it('stops a stdio MCP server by customization id (terminating its process and removing its tools) and respawns it on start', async () => {
  const logFile = join(root, `mcp-lifecycle-${Math.random().toString(36).slice(2)}.log`);
  const { session, pi } = opened({ mcpServers: { local: loggedStdioServer(logFile) } });
  const id = String(rowsOf(session.customizations()).local?.id);
  expect(id).toBe('pi-internal:/mcp/local#mcp=local');

  // Turn 1 connects the stdio server and exposes its tool.
  session.sendMessage('t1', 'one');
  await vi.waitFor(() => { expect(pi.opens.length).toBe(1); }, { timeout: WAIT_MS });
  expect((pi.opens[0]?.tools ?? []).map((one) => one.name)).toEqual(['mcp__local__ping']);
  const firstPid = readLog(logFile).find((line) => line.startsWith('start:'))?.slice('start:'.length);
  expect(firstPid).toBeTruthy();
  expect(await call(pi.opens[0]?.tools, 'mcp__local__ping', { text: 'a' })).toBe(`pong:${firstPid}`);

  // Stopping by customization id closes stdin, exits the process, and drops the tool on the next turn.
  expect(await session.stopMcpServer?.(id)).toBe(true);
  expect(stateOf(session.customizations(), 'local')).toEqual({ kind: 'stopped' });
  await vi.waitFor(() => { expect(readLog(logFile)).toContain(`eof:${firstPid}`); }, { timeout: WAIT_MS });
  session.sendMessage('t2', 'two');
  await vi.waitFor(() => { expect(pi.opens.length).toBe(2); }, { timeout: WAIT_MS });
  expect((pi.opens[1]?.tools ?? []).map((one) => one.name)).toEqual([]);

  // Starting by customization id spawns a new process and restores the tool bound to the new process.
  expect(await session.startMcpServer?.(id)).toBe(true);
  expect(stateOf(session.customizations(), 'local')).toEqual({ kind: 'ready' });
  const starts = readLog(logFile).filter((line) => line.startsWith('start:'));
  expect(starts).toHaveLength(2);
  const secondPid = starts[1]!.slice('start:'.length);
  expect(secondPid).not.toBe(firstPid);
  session.sendMessage('t3', 'three');
  await vi.waitFor(() => { expect(pi.opens.length).toBe(3); }, { timeout: WAIT_MS });
  expect((pi.opens[2]?.tools ?? []).map((one) => one.name)).toEqual(['mcp__local__ping']);
  expect(await call(pi.opens[2]?.tools, 'mcp__local__ping', { text: 'b' })).toBe(`pong:${secondPid}`);

  session.close();
});

it('resolves plugin-child customization ids (#mcp=<name>) and mirrors state changes to them', async () => {
  const web = await fake('open');
  const { session, pi, sent } = opened({ mcpServers: { web: { type: 'http', url: web.url } } });
  const childId = 'file:///plugin/.mcp.json#mcp=web';

  session.sendMessage('t1', 'one');
  await vi.waitFor(() => { expect(pi.opens.length).toBe(1); }, { timeout: WAIT_MS });

  expect(await session.stopMcpServer?.(childId)).toBe(true);
  expect(stateOf(session.customizations(), 'web')).toEqual({ kind: 'stopped' });
  expect(sent.some((one) => one.action.type === 'session/mcpServerStateChanged' && one.action.id === childId && (one.action.state as Bag).kind === 'stopped')).toBe(true);

  expect(await session.startMcpServer?.(childId)).toBe(true);
  expect(stateOf(session.customizations(), 'web')).toEqual({ kind: 'ready' });
  expect(sent.some((one) => one.action.type === 'session/mcpServerStateChanged' && one.action.id === childId && (one.action.state as Bag).kind === 'ready')).toBe(true);

  session.close();
});

it('tracks initial connect per server so starting or stopping one before turn 1 does not break siblings', async () => {
  const one = await fake('open');
  const two = await fake('open');
  const { session, pi } = opened({
    mcpServers: {
      first: { type: 'http', url: one.url },
      second: { type: 'http', url: two.url },
    },
  });
  const firstId = String(rowsOf(session.customizations()).first?.id);
  expect(await session.stopMcpServer?.(firstId)).toBe(true);
  expect(stateOf(session.customizations(), 'first')).toEqual({ kind: 'stopped' });

  session.sendMessage('t1', 'hello');
  await vi.waitFor(() => { expect(pi.opens.length).toBe(1); }, { timeout: WAIT_MS });
  expect(stateOf(session.customizations(), 'first')).toEqual({ kind: 'stopped' });
  expect(stateOf(session.customizations(), 'second')).toEqual({ kind: 'ready' });
  expect((pi.opens[0]?.tools ?? []).map((tool) => tool.name)).toEqual(['mcp__second__echo']);
  session.close();
});

it('re-emits ready when start is requested for an already-connected server, and handles host dispatchAction end-to-end', async () => {
  const logFile = join(root, `mcp-host-${Math.random().toString(36).slice(2)}.log`);
  const agent = piAgent({
    provider: 'pi',
    open: async () => fakePi().backend,
  }, [root]);
  const host = createHost({
    path: root,
    agents: [agent],
    mcpServers: { local: loggedStdioServer(logFile) },
    resources: fileResources(),
  });
  const heard: { channel: string; action: Bag }[] = [];
  const peer: Peer = {
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: (method, params) => { if (method === 'action') heard.push(params as { channel: string; action: Bag }); },
  };
  const client = host.accept(peer);
  const SESSION = 'ahp-session:/pi-mcp-host';
  try {
    await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
    await client.handle({ method: 'createSession', params: { channel: SESSION, provider: 'pi' } });
    const sub = await client.handle({ method: 'subscribe', params: { channel: SESSION } }) as { snapshot: { state: { customizations?: Bag[] } } };
    const id = String((sub.snapshot.state.customizations ?? []).find((one) => one.type === 'mcpServer' && one.name === 'local')?.id);
    expect(id).toBe('pi-internal:/mcp/local#mcp=local');

    // Start via host dispatchAction spawns the stdio process and settles to ready.
    await client.handle({ method: 'dispatchAction', params: { channel: SESSION, action: { type: 'session/mcpServerStartRequested', id } } });
    await vi.waitFor(() => {
      const latest = heard.filter((one) => one.channel === SESSION && one.action.type === 'session/customizationsChanged').at(-1);
      const list = (latest?.action.customizations as Bag[] | undefined) ?? [];
      expect(stateOf(list, 'local')).toEqual({ kind: 'ready' });
    }, { timeout: WAIT_MS });
    const firstPid = readLog(logFile).find((line) => line.startsWith('start:'))?.slice('start:'.length);
    expect(firstPid).toBeTruthy();

    // Requesting start again while already ready still emits ready so the reducer does not stick in starting.
    const countBefore = heard.filter((one) => one.channel === SESSION && one.action.type === 'session/customizationsChanged').length;
    await client.handle({ method: 'dispatchAction', params: { channel: SESSION, action: { type: 'session/mcpServerStartRequested', id } } });
    await vi.waitFor(() => {
      const updates = heard.filter((one) => one.channel === SESSION && one.action.type === 'session/customizationsChanged');
      expect(updates.length).toBeGreaterThan(countBefore);
      expect(stateOf((updates.at(-1)?.action.customizations as Bag[]) ?? [], 'local')).toEqual({ kind: 'ready' });
    }, { timeout: WAIT_MS });

    // Stop via host dispatchAction terminates the stdio process and flips state to stopped.
    await client.handle({ method: 'dispatchAction', params: { channel: SESSION, action: { type: 'session/mcpServerStopRequested', id } } });
    await vi.waitFor(() => { expect(readLog(logFile)).toContain(`eof:${firstPid}`); }, { timeout: WAIT_MS });

    // Start again spawns a new process and settles to ready.
    await client.handle({ method: 'dispatchAction', params: { channel: SESSION, action: { type: 'session/mcpServerStartRequested', id } } });
    await vi.waitFor(() => {
      const starts = readLog(logFile).filter((line) => line.startsWith('start:'));
      expect(starts).toHaveLength(2);
      const latest = heard.filter((one) => one.channel === SESSION && one.action.type === 'session/customizationsChanged').at(-1);
      expect(stateOf((latest?.action.customizations as Bag[]) ?? [], 'local')).toEqual({ kind: 'ready' });
    }, { timeout: WAIT_MS });
  }
  finally {
    await host.close();
  }
});
