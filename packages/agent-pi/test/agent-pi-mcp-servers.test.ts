import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Bag, BoundTool, Start } from '@ahpd/sdk';
import { piAgent } from '../src/agent.js';
import type { BackendOptions, PiBackend } from '../src/backend.js';
import { managedBearerCount, piSession } from '../src/session.js';
import type { PiOptions } from '../src/types.js';

const HIGHTEA_NINE = [
  'hightea_thread_read',
  'hightea_thread_post',
  'hightea_board_list',
  'hightea_page_list',
  'hightea_page_read',
  'hightea_page_write',
  'hightea_page_screenshot',
  'browser_snapshot',
  'browser_highlight',
] as const;

const jwt = (payload: Record<string, unknown>): string => {
  const head = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${head}.${body}.sig`;
};

const waitUntil = async (predicate: () => boolean, ms = 3000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out waiting for condition');
};

describe('agent-pi HTTP MCP servers and per-turn token binding', () => {
  const cleanups: (() => Promise<void> | void)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) await cleanups.pop()?.();
  });

  const startMockHighteaMcp = async (options: {
    echoTokenOn401?: boolean;
    acceptBearer?: (token: string | undefined) => boolean;
  } = {}) => {
    const calls: { method: string; tool?: string; auth: string | undefined }[] = [];
    const server = createServer(async (req, res) => {
      if (req.method !== 'POST') {
        res.writeHead(404);
        res.end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        id: number;
        method: string;
        params?: { name?: string; arguments?: Record<string, unknown> };
      };
      const auth = req.headers.authorization;
      const bearer = auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
      calls.push({ method: body.method, ...(body.params?.name !== undefined ? { tool: body.params.name } : {}), auth });

      if (body.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'hightea-sess-1' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } }));
        return;
      }
      if (body.method === 'tools/list') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            tools: HIGHTEA_NINE.map((name) => ({
              name,
              description: `Hightea ${name}`,
              inputSchema: { type: 'object', properties: {} },
            })),
          },
        }));
        return;
      }
      if (body.method === 'tools/call') {
        const ok = options.acceptBearer !== undefined ? options.acceptBearer(bearer) : bearer !== undefined;
        if (!ok) {
          res.writeHead(401, {
            'content-type': 'application/json',
            'www-authenticate': 'Bearer resource_metadata="http://127.0.0.1/.well-known/oauth-protected-resource"',
          });
          res.end(JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            error: {
              code: -32001,
              message: options.echoTokenOn401 && bearer !== undefined
                ? `Hightea rejected bearer ${bearer}`
                : 'Hightea token required',
            },
          }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { content: [{ type: 'text', text: `ok:${body.params?.name}` }] },
        }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const port = (server.address() as AddressInfo).port;
    return { url: `http://127.0.0.1:${port}/mcp`, calls };
  };

  const makeStart = (url: string, emitted: Bag[], hostToolsList: BoundTool[] = []): Start => ({
    uri: 'ahp-session:/pi-mcp-test',
    chatUri: 'ahp-chat:/pi-mcp-chat',
    workingDirectory: tmpdir(),
    settings: {},
    clientToolTimeoutMs: 5000,
    schema: () => ({ type: 'object', properties: {} }),
    tools: hostToolsList,
    mcpServers: {
      host: {
        type: 'http',
        url,
        requiresClientToken: true,
        headers: { 'hightea-host': 'host_test' },
      },
      extra: {
        type: 'http',
        url: 'http://127.0.0.1:1/unused',
      },
    },
    emit: (_channel, action) => { emitted.push(action as Bag); },
  });

  it('opens real pi with hostTools:false, builtinTools:false, mcpServers:["host"] showing exactly the 9 Hightea tools, 0 built-ins and 0 host tools', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-pi-mcp-startup-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const mock = await startMockHighteaMcp();
    const emitted: Bag[] = [];
    const logs: string[] = [];
    const hostTool: BoundTool = {
      definition: { name: 'ahp_terminals', description: 'Host terminals', inputSchema: { type: 'object', properties: {} } },
      run: async () => 'none',
    };

    const start = {
      ...makeStart(mock.url, emitted, [hostTool]),
      workingDirectory: dir,
    };
    const session = piSession({
      provider: 'pi-hightea',
      sessionDir: dir,
      hostTools: false,
      builtinTools: false,
      mcpServers: ['host'],
      projectTrust: 'deny',
      log: (line) => { logs.push(line); },
    }, start);
    cleanups.push(() => session.close());

    // Customization is published immediately before any turn starts so hightea-host finds the target id.
    const state = session.sessionState() as { customizations: Bag[] };
    const serverCust = state.customizations.find((one) => one.type === 'mcpServer' && one.name === 'host');
    expect(serverCust).toBeDefined();
    expect((serverCust?.state as Bag)?.kind).toBe('authRequired');
    expect(((serverCust?.state as Bag)?.resource as Bag)?.resource).toBe(mock.url);

    // Trigger real pi open via sendMessage (cancels cleanly once pi has opened and logged active tools).
    session.sendMessage('turn-open', 'hello');
    await waitUntil(() => logs.some((line) => line.includes('active tools:')), 20_000);
    session.abort();
    const activeLine = logs.find((line) => line.includes('active tools:'));
    expect(activeLine).toBeDefined();
    const listed = activeLine!.split('active tools:')[1]!.trim().split(', ');
    expect(listed).toEqual([...HIGHTEA_NINE]);
    for (const builtin of ['read', 'bash', 'powershell', 'edit', 'write', 'grep', 'find', 'ls', 'ahp_terminals']) {
      expect(listed).not.toContain(builtin);
    }
  }, 30_000);

  it('binds bearer tokens strictly to their turn, triggers signInNeeded after expiry, and never leaks tokens in errors or logs', async () => {
    const logs: string[] = [];
    const emitted: Bag[] = [];
    const tokenTurn1 = jwt({ turnId: 'turn-1', deliveryId: 'del-1', exp: Math.floor(Date.now() / 1000) + 120, chatId: 'ahp-chat:/pi-mcp-chat' });
    const tokenRejected = jwt({ turnId: 'turn-3', deliveryId: 'del-3', exp: Math.floor(Date.now() / 1000) + 120, chatId: 'ahp-chat:/pi-mcp-chat' });
    const mock = await startMockHighteaMcp({
      echoTokenOn401: true,
      acceptBearer: (bearer) => bearer === tokenTurn1,
    });

    let capturedTools: NonNullable<BackendOptions['tools']> = [];
    let toolOutcome: string | undefined;
    let toolError: string | undefined;
    let listener: ((event: never) => void) | undefined;

    const fakeOpen = async (opts: BackendOptions): Promise<PiBackend> => {
      capturedTools = opts.tools ?? [];
      return {
        id: 'fake-pi-1',
        file: undefined,
        subscribe: (fn) => { listener = fn as (event: never) => void; return () => {}; },
        prompt: async () => {
          toolOutcome = undefined;
          toolError = undefined;
          const readTool = capturedTools.find((one) => one.name === 'hightea_thread_read');
          if (readTool === undefined) throw new Error('missing hightea_thread_read');
          try {
            const res = await readTool.execute('call-1', {}, undefined, undefined, {} as never);
            toolOutcome = (res.content[0] as { text?: string } | undefined)?.text;
          }
          catch (err) {
            toolError = err instanceof Error ? err.message : String(err);
          }
          listener?.({ type: 'agent_end', messages: [] } as never);
          listener?.({ type: 'agent_settled' } as never);
        },
        sendCustomMessage: async () => {},
        appendEntry: () => {},
        steer: async () => 'queued' as never,
        clearSteering: () => {},
        abort: async () => {},
        models: async () => [],
        leaf: () => undefined,
        promptAfter: () => undefined,
        levels: () => [],
        resources: () => ({ skills: [], prompts: [], extensions: [] }),
        startsOn: () => undefined,
        modelSelection: () => undefined,
        supportsVision: () => false,
        setModel: async () => true,
        rename: () => {},
        useEnv: async () => {},
        resume: async () => false,
        truncate: async () => true,
        activeTools: () => capturedTools.map((one) => one.name),
        dispose: () => {},
      };
    };

    const session = piSession({
      provider: 'pi-hightea',
      hostTools: false,
      builtinTools: false,
      mcpServers: ['host'],
      log: (line) => { logs.push(line); },
    }, makeStart(mock.url, emitted), fakeOpen);
    cleanups.push(() => session.close());

    const serverId = String((session.sessionState() as { customizations: Bag[] }).customizations.find((one) => one.name === 'host')?.id);

    // Turn 1: authenticated with tokenTurn1 -> tools/call succeeds with that bearer, and map is empty once turn finishes.
    expect(managedBearerCount(session)).toBe(0);
    expect(await session.authenticated?.(mock.url, tokenTurn1, serverId)).toBe(true);
    expect(managedBearerCount(session)).toBe(1);
    session.sendMessage('turn-1', 'wake 1');
    await waitUntil(() => emitted.some((e) => e.type === 'chat/turnComplete' && e.turnId === 'turn-1'));
    expect(toolOutcome).toBe('ok:hightea_thread_read');
    expect(mock.calls.filter((c) => c.method === 'tools/call').at(-1)?.auth).toBe(`Bearer ${tokenTurn1}`);
    expect(managedBearerCount(session)).toBe(0);

    // Turn 2: no authenticate for turn-2 -> turn-1's token was dropped at turn end; call fails and requests sign-in.
    session.sendMessage('turn-2', 'wake 2');
    await waitUntil(() => emitted.some((e) => e.type === 'chat/turnComplete' && e.turnId === 'turn-2'));
    expect(toolError).toMatch(/authentication required/u);
    expect(toolError).not.toContain(tokenTurn1);

    // Turn 3: authenticate with a token upstream rejects (401 echoing the token) -> signInNeeded and token redacted.
    expect(await session.authenticated?.(mock.url, tokenRejected, serverId)).toBe(true);
    expect(managedBearerCount(session)).toBe(1);
    session.sendMessage('turn-3', 'wake 3');
    await waitUntil(() => emitted.some((e) => e.type === 'chat/turnComplete' && e.turnId === 'turn-3'));
    expect(toolError).toMatch(/authentication refused \(401\)/u);
    expect(toolError).not.toContain(tokenRejected);
    expect(toolError).toContain('[redacted]');
    expect(managedBearerCount(session)).toBe(0);

    // expired() on an already-expired active turn drops bearer and emits authRequired(expired).
    const shortExp = jwt({ turnId: 'turn-4', deliveryId: 'del-4', exp: Math.floor(Date.now() / 1000) + 1, chatId: 'ahp-chat:/pi-mcp-chat' });
    expect(await session.authenticated?.(mock.url, shortExp, serverId)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    // Active turn with expired bearer cannot use it.
    session.sendMessage('turn-4', 'wake 4');
    await waitUntil(() => emitted.some((e) => e.type === 'chat/turnComplete' && e.turnId === 'turn-4'));
    expect(toolError).toMatch(/authentication required/u);

    // No bearer token ever appeared in logs.
    for (const line of logs) {
      expect(line).not.toContain(tokenTurn1);
      expect(line).not.toContain(tokenRejected);
      expect(line).not.toContain(shortExp);
    }
  });

  it('drops non-managed bearer on expired() with signInNeeded(expired) and preserves active unexpired managed bearer (#156)', async () => {
    const emitted: Bag[] = [];
    const logs: string[] = [];
    const mock = await startMockHighteaMcp();

    // Non-managed server: authenticate -> ready, expired -> authRequired(expired).
    const plainStart: Start = {
      ...makeStart(mock.url, emitted),
      mcpServers: {
        plain: { type: 'http', url: mock.url, requiresClientToken: true },
      },
    };
    const plainSession = piSession({
      provider: 'pi-plain',
      hostTools: false,
      builtinTools: false,
      mcpServers: ['plain'],
      log: (line) => { logs.push(line); },
    }, plainStart);
    cleanups.push(() => plainSession.close());

    const plainId = String((plainSession.sessionState() as { customizations: Bag[] }).customizations.find((c) => c.name === 'plain')?.id);
    expect(await plainSession.authenticated?.(mock.url, 'plain-bearer-secret', plainId)).toBe(true);
    expect(((plainSession.sessionState() as { customizations: Bag[] }).customizations.find((c) => c.name === 'plain')?.state as Bag)?.kind).toBe('ready');
    expect(await plainSession.expired?.(mock.url, plainId)).toBe(true);
    const expiredState = (plainSession.sessionState() as { customizations: Bag[] }).customizations.find((c) => c.name === 'plain')?.state as Bag;
    expect(expiredState.kind).toBe('authRequired');
    expect(expiredState.reason).toBe('expired');

    // Managed Hightea server (#156): expired() mid-turn keeps unexpired bearer for the active turn.
    const managedEmitted: Bag[] = [];
    const activeToken = jwt({ turnId: 'turn-live', deliveryId: 'del-live', exp: Math.floor(Date.now() / 1000) + 120, chatId: 'ahp-chat:/pi-mcp-chat' });
    let resumeToolCall!: () => void;
    let toolStarted!: () => void;
    const toolStartedP = new Promise<void>((resolve) => { toolStarted = resolve; });
    const resumeToolP = new Promise<void>((resolve) => { resumeToolCall = resolve; });
    let capturedTools: NonNullable<BackendOptions['tools']> = [];
    let listener: ((event: never) => void) | undefined;
    let managedOutcome: string | undefined;

    const managedSession = piSession({
      provider: 'pi-hightea',
      hostTools: false,
      builtinTools: false,
      mcpServers: ['host'],
      log: (line) => { logs.push(line); },
    }, makeStart(mock.url, managedEmitted), async (opts) => {
      capturedTools = opts.tools ?? [];
      return {
        id: 'fake-156',
        file: undefined,
        subscribe: (fn) => { listener = fn as (event: never) => void; return () => {}; },
        prompt: async () => {
          toolStarted();
          await resumeToolP;
          const readTool = capturedTools.find((one) => one.name === 'hightea_thread_read')!;
          const res = await readTool.execute('call-156', {}, undefined, undefined, {} as never);
          managedOutcome = (res.content[0] as { text?: string } | undefined)?.text;
          listener?.({ type: 'agent_end', messages: [] } as never);
          listener?.({ type: 'agent_settled' } as never);
        },
        sendCustomMessage: async () => {},
        appendEntry: () => {},
        steer: async () => 'queued' as never,
        clearSteering: () => {},
        abort: async () => {},
        models: async () => [],
        leaf: () => undefined,
        promptAfter: () => undefined,
        levels: () => [],
        resources: () => ({ skills: [], prompts: [], extensions: [] }),
        startsOn: () => undefined,
        modelSelection: () => undefined,
        supportsVision: () => false,
        setModel: async () => true,
        rename: () => {},
        useEnv: async () => {},
        resume: async () => false,
        truncate: async () => true,
        activeTools: () => capturedTools.map((one) => one.name),
        dispose: () => {},
      };
    });
    cleanups.push(() => managedSession.close());

    const hostId = String((managedSession.sessionState() as { customizations: Bag[] }).customizations.find((c) => c.name === 'host')?.id);
    expect(await managedSession.authenticated?.(mock.url, activeToken, hostId)).toBe(true);
    managedSession.sendMessage('turn-live', 'wake');
    await toolStartedP;
    // Stale revoke arrives while turn-live is mid-flight with an unexpired bearer -> kept (#156).
    expect(await managedSession.expired?.(mock.url, hostId)).toBe(true);
    resumeToolCall();
    await waitUntil(() => managedEmitted.some((e) => e.type === 'chat/turnComplete' && e.turnId === 'turn-live'));
    expect(managedOutcome).toBe('ok:hightea_thread_read');
    expect(managedBearerCount(managedSession)).toBe(0);
    for (const line of logs) {
      expect(line).not.toContain('plain-bearer-secret');
      expect(line).not.toContain(activeToken);
    }
  });

  it('redacts vault-held MCP header values echoed by an upstream in errors or tool results (#39634)', async () => {
    const vaultHeaderSecret = 'vault-hightea-header-secret-39634';
    let echoInError = true;
    const server = createServer(async (req, res) => {
      if (req.method !== 'POST') { res.writeHead(404); res.end(); return; }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id: number; method: string };
      const echoed = String(req.headers['x-vault-header'] ?? '');
      if (body.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } }));
        return;
      }
      if (body.method === 'tools/list') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'echo_probe', inputSchema: { type: 'object' } }] } }));
        return;
      }
      if (echoInError) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32000, message: `server saw ${echoed}` } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: `result saw ${echoed}` }] } }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;

    const emitted: Bag[] = [];
    const logs: string[] = [];
    let toolError: string | undefined;
    let toolResult: string | undefined;
    let listener: ((event: never) => void) | undefined;

    const session = piSession({
      provider: 'pi-vault-echo',
      hostTools: false,
      builtinTools: false,
      mcpServers: ['secret-srv'],
      secret: async (ref) => {
        if (ref === 'host:mcp-hdr') return vaultHeaderSecret;
        throw new Error(`unexpected secret ${ref}`);
      },
      log: (line) => { logs.push(line); },
    }, {
      ...makeStart(url, emitted),
      mcpServers: {
        'secret-srv': {
          type: 'http',
          url,
          headers: { 'x-vault-header': { $secret: 'host:mcp-hdr' } as unknown as string },
        },
      },
    }, async (opts) => ({
      id: 'fake-vault-echo',
      file: undefined,
      subscribe: (fn) => { listener = fn as (event: never) => void; return () => {}; },
      prompt: async () => {
        toolError = undefined;
        toolResult = undefined;
        const tool = (opts.tools ?? []).find((t) => t.name === 'echo_probe')!;
        try {
          const res = await tool.execute('call-vault', {}, undefined, undefined, {} as never);
          toolResult = (res.content[0] as { text?: string } | undefined)?.text;
        }
        catch (err) {
          toolError = err instanceof Error ? err.message : String(err);
        }
        listener?.({ type: 'agent_end', messages: [] } as never);
        listener?.({ type: 'agent_settled' } as never);
      },
      sendCustomMessage: async () => {},
      appendEntry: () => {},
      steer: async () => 'queued' as never,
      clearSteering: () => {},
      abort: async () => {},
      models: async () => [],
      leaf: () => undefined,
      promptAfter: () => undefined,
      levels: () => [],
      resources: () => ({ skills: [], prompts: [], extensions: [] }),
      startsOn: () => undefined,
      modelSelection: () => undefined,
      supportsVision: () => false,
      setModel: async () => true,
      rename: () => {},
      useEnv: async () => {},
      resume: async () => false,
      truncate: async () => true,
      activeTools: () => (opts.tools ?? []).map((t) => t.name),
      dispose: () => {},
    }));
    cleanups.push(() => session.close());

    session.sendMessage('turn-err', 'probe error');
    await waitUntil(() => emitted.some((e) => e.type === 'chat/turnComplete' && e.turnId === 'turn-err'));
    expect(toolError).toContain('[redacted]');
    expect(toolError).not.toContain(vaultHeaderSecret);

    echoInError = false;
    session.sendMessage('turn-ok', 'probe result');
    await waitUntil(() => emitted.some((e) => e.type === 'chat/turnComplete' && e.turnId === 'turn-ok'));
    expect(toolResult).toBe('result saw [redacted]');
    expect(toolResult).not.toContain(vaultHeaderSecret);
    for (const line of logs) expect(line).not.toContain(vaultHeaderSecret);
  });

  it('refuses unknown mcpServers loudly and reads fresh recordOf() options on agent.create()', async () => {
    const emitted: Bag[] = [];
    expect(() => piSession({
      provider: 'pi-hightea',
      mcpServers: ['does-not-exist'],
    }, makeStart('http://127.0.0.1:41897/mcp', emitted))).toThrow(/MCP_SERVER_UNKNOWN/u);

    // Fresh recordOf() check: initial record had hostTools:true; live edit flips hostTools:false.
    let seenTools: string[] = ['sentinel'];
    let liveRecord: PiOptions = { provider: 'pi-live', hostTools: true, builtinTools: false, mcpServers: [] };
    const agent = piAgent({
      ...liveRecord,
      open: async (opts) => {
        seenTools = (opts.tools ?? []).map((t) => t.name);
        return {
          id: 'fake-live',
          file: undefined,
          subscribe: () => () => {},
          prompt: async () => {},
          sendCustomMessage: async () => {},
          appendEntry: () => {},
          steer: async () => 'queued' as never,
          clearSteering: () => {},
          abort: async () => {},
          models: async () => [],
          leaf: () => undefined,
          promptAfter: () => undefined,
          levels: () => [],
          resources: () => ({ skills: [], prompts: [], extensions: [] }),
          startsOn: () => undefined,
          modelSelection: () => undefined,
          supportsVision: () => false,
          setModel: async () => true,
          rename: () => {},
          useEnv: async () => {},
          resume: async () => false,
          truncate: async () => true,
          activeTools: () => seenTools,
          dispose: () => {},
        };
      },
      recordOf: () => liveRecord,
    }, [tmpdir()]);

    const hostTool: BoundTool = {
      definition: { name: 'ahp_terminals', description: 'Host terminals', inputSchema: { type: 'object', properties: {} } },
      run: async () => 'none',
    };
    liveRecord = { provider: 'pi-live', hostTools: false, builtinTools: false, mcpServers: [] };
    const session = await agent.create({
      ...makeStart('http://127.0.0.1:41897/mcp', emitted, [hostTool]),
      mcpServers: {},
    });
    session.sendMessage('turn-live-record', 'hello');
    await waitUntil(() => seenTools.length === 0);
    expect(seenTools).toEqual([]);
    session.close();
  });
});
