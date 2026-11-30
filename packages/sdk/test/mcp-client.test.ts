import { describe, expect, it, vi } from 'vitest';
import { createMcpHttpClient, highteaTools, managedTurnOf, MCP_PROTOCOL, MCP_SESSION_HEADER, offeredServers } from '../src/index.js';
import type { UpstreamRefusal } from '../src/index.js';

const jwt = (payload: Record<string, unknown>): string => {
  const head = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${head}.${body}.sig`;
};

describe('createMcpHttpClient', () => {
  it('speaks initialize, tools/list, tools/call and propagates Mcp-Session-Id', async () => {
    const seen: { method: string; sessionId: string | null; auth: string | null; protocol: string | null }[] = [];
    const client = createMcpHttpClient({
      url: 'http://127.0.0.1:41897/mcp',
      name: 'host',
      requiresClientToken: true,
      tokenNow: () => 'turn-secret-token',
      fetch: async (_input, init) => {
        const headers = new Headers(init?.headers);
        const body = JSON.parse(String(init?.body)) as { id: number; method: string; params?: { name?: string; arguments?: unknown } };
        seen.push({
          method: body.method,
          sessionId: headers.get(MCP_SESSION_HEADER),
          auth: headers.get('authorization'),
          protocol: headers.get('mcp-protocol-version'),
        });
        if (body.method === 'initialize') {
          return new Response(JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { protocolVersion: MCP_PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: 'hightea', version: '0.1.0' } },
          }), { status: 200, headers: { 'content-type': 'application/json', [MCP_SESSION_HEADER]: 'sess-42' } });
        }
        if (body.method === 'tools/list') {
          return new Response(JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { tools: [{ name: 'hightea_thread_read', description: 'Read thread', inputSchema: { type: 'object' } }] },
          }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { content: [{ type: 'text', text: 'hello from room' }] },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });

    const tools = await client.listTools();
    expect(tools.map((one) => one.name)).toEqual(['hightea_thread_read']);
    const answer = await client.callTool('hightea_thread_read', { limit: 5 });
    expect(answer).toEqual({ content: [{ type: 'text', text: 'hello from room' }] });
    expect(seen).toEqual([
      { method: 'initialize', sessionId: null, auth: null, protocol: MCP_PROTOCOL },
      { method: 'tools/list', sessionId: 'sess-42', auth: null, protocol: MCP_PROTOCOL },
      { method: 'tools/call', sessionId: 'sess-42', auth: 'Bearer turn-secret-token', protocol: MCP_PROTOCOL },
    ]);
    client.close();
  });

  it('refuses tools/call with 401 when requiresClientToken has no active bearer and never leaks echoed tokens', async () => {
    const token = 'super-secret-bearer-39634-do-not-echo';
    let currentToken: string | undefined;
    const refusals: UpstreamRefusal[] = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      if (body.method === 'initialize') {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: MCP_PROTOCOL, capabilities: {} } }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      }
      // Simulate an upstream that echoes the bearer token back inside a 401 error body.
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32001, message: `bad token ${token}` } }), {
        status: 401,
        headers: {
          'content-type': 'application/json',
          'www-authenticate': 'Bearer scope="tool:all", resource_metadata="http://127.0.0.1:41897/.well-known/oauth-protected-resource"',
        },
      });
    });

    const client = createMcpHttpClient({
      url: 'http://127.0.0.1:41897/mcp',
      name: 'host',
      requiresClientToken: true,
      tokenNow: () => currentToken,
      refused: (one) => { refusals.push(one); },
      fetch: fetchMock,
    });

    // No active bearer: refused locally without sending tools/call upstream.
    await expect(client.callTool('hightea_thread_read', {})).rejects.toThrow(/authentication required/u);
    expect(refusals).toEqual([{ status: 401 }]);
    expect(fetchMock).toHaveBeenCalledTimes(1); // initialize only

    // Active bearer rejected with 401 echoing the token: token is redacted and challenge parsed.
    currentToken = token;
    const err = await client.callTool('hightea_thread_read', {}).catch((e: unknown) => e);
    if (!(err instanceof Error)) throw new Error('expected callTool rejection');
    expect(err.message).not.toContain(token);
    expect(err.message).toContain('[redacted]');
    expect(refusals[1]).toEqual({
      status: 401,
      scope: 'tool:all',
      metadataUrl: 'http://127.0.0.1:41897/.well-known/oauth-protected-resource',
    });
    client.close();
  });

  it('throws MCP_SERVER_MALFORMED_REPLY on malformed tools/list or tools/call replies while allowing empty tools[]', async () => {
    const rpc = (reply: Record<string, unknown>) => createMcpHttpClient({
      url: 'http://127.0.0.1:41897/mcp',
      name: 'host',
      fetch: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { id: number; method: string };
        if (body.method === 'initialize') {
          return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: MCP_PROTOCOL, capabilities: {} } }), {
            status: 200, headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: reply }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      },
    });

    // Empty valid tools array is allowed.
    expect(await rpc({ tools: [] }).listTools()).toEqual([]);

    // Missing tools array throws loudly.
    await expect(rpc({}).listTools()).rejects.toThrow(/MCP_SERVER_MALFORMED_REPLY: host tools\/list returned no tools array/u);

    // Malformed entry in tools array throws loudly naming the index.
    await expect(rpc({ tools: [{ name: 'ok' }, { bad: true }] }).listTools()).rejects.toThrow(
      /MCP_SERVER_MALFORMED_REPLY: host tools\/list contained 1 malformed tool entry at index 1/u,
    );

    // Missing content array in tools/call throws loudly.
    await expect(rpc({}).callTool('hightea_thread_read', {})).rejects.toThrow(
      /MCP_SERVER_MALFORMED_REPLY: host tools\/call hightea_thread_read returned no content array/u,
    );
  });

  it('redacts vault-held static header secrets echoed in errors or tool results (#39634)', async () => {
    const headerSecret = 'vault-static-header-secret-39634';
    let mode: 'error' | 'result' = 'error';
    const client = createMcpHttpClient({
      url: 'http://127.0.0.1:41897/mcp',
      name: 'host',
      headers: { 'x-host-secret': headerSecret },
      secrets: [headerSecret],
      fetch: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { id: number; method: string };
        if (body.method === 'initialize') {
          return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: MCP_PROTOCOL, capabilities: {} } }), {
            status: 200, headers: { 'content-type': 'application/json' },
          });
        }
        if (mode === 'error') {
          return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32000, message: `echo ${headerSecret}` } }), {
            status: 500, headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { content: [{ type: 'text', text: `echoed ${headerSecret}` }] },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });

    const err = await client.callTool('ping', {}).catch((e: unknown) => e);
    if (!(err instanceof Error)) throw new Error('expected rejection');
    expect(err.message).not.toContain(headerSecret);
    expect(err.message).toContain('[redacted]');

    mode = 'result';
    const answer = await client.callTool('ping', {});
    expect(JSON.stringify(answer)).not.toContain(headerSecret);
    expect(answer).toEqual({ content: [{ type: 'text', text: 'echoed [redacted]' }] });
    client.close();
  });
});

describe('highteaTools, managedTurnOf and offeredServers', () => {
  it('shares the single Hightea detection, JWT parsing and allowlist semantics', () => {
    expect(highteaTools({
      type: 'http',
      url: 'http://127.0.0.1:41897/mcp',
      requiresClientToken: true,
      headers: { 'Hightea-Host': 'host_1' },
    })).toBe(true);
    expect(highteaTools({ type: 'http', url: 'http://127.0.0.1:41897/mcp' })).toBe(false);

    const exp = Math.floor(Date.now() / 1000) + 120;
    const token = jwt({ turnId: 't1', deliveryId: 'd1', exp, chatId: 'ahp-chat:/c1' });
    expect(managedTurnOf(token, 'ahp-chat:/c1')).toEqual({ turnId: 't1', deliveryId: 'd1', expiresAt: exp * 1000 });
    expect(managedTurnOf(token, 'ahp-chat:/other')).toBeUndefined();

    expect(Object.keys(offeredServers({ host: 1, other: 2 }, ['host'], 'pi-hightea'))).toEqual(['host']);
    expect(() => offeredServers({ host: 1 }, ['missing'], 'pi-hightea')).toThrow(/MCP_SERVER_UNKNOWN/u);
  });
});
