import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mcpServerCustomization, protectedResource } from '../src/tools/mcpserver.js';

/*
 * The builders agent-claude and agent-acp share. The id expressions are the
 * ones agent-claude wrote inline before the move, so the test proves the ids
 * are unchanged byte for byte: a targeted token names a server by this id, and
 * one that moved would stop reaching it.
 */
const agentClaudeBefore = (uri: string, name: string): string =>
  `${uri.replaceAll('#', '%23')}#mcp=${encodeURIComponent(name)}`;

const cases: Array<[string, string]> = [
  ['file:///home/me/.claude/plugins/x/.mcp.json', 'github'],
  ['file:///p/plugin.json#frag', 'a#b'],
  ['claude-internal:/mcp/user', 'name with spaces/and&symbols'],
  ['acp-internal:/mcp/hightea', 'hightea'],
  ['file:///a##b', ''],
  ['file:///ünï', 'sérvér'],
];

describe('mcpServerCustomization', () => {
  it.each(cases)('is the id agent-claude gave %s / %s', (uri, name) => {
    expect(mcpServerCustomization(uri, name, { kind: 'ready' }).id).toBe(agentClaudeBefore(uri, name));
  });

  it('builds agent-claude\'s shapes for starting, ready, authRequired and error', () => {
    const resource = { resource: 'https://desk.example/mcp', authorization_servers: ['https://login.example'] };
    expect(mcpServerCustomization('claude-internal:/mcp/desk', 'desk', { kind: 'starting' })).toEqual({
      type: 'mcpServer', id: 'claude-internal:/mcp/desk#mcp=desk', name: 'desk', uri: 'claude-internal:/mcp/desk', state: { kind: 'starting' },
    });
    expect(mcpServerCustomization('claude-internal:/mcp/desk', 'desk', { kind: 'ready' }).state).toEqual({ kind: 'ready' });
    expect(mcpServerCustomization('claude-internal:/mcp/desk', 'desk', {
      kind: 'authRequired',
      reason: 'required',
      resource,
      requiredScopes: ['desk:read'],
    }).state).toEqual({ kind: 'authRequired', reason: 'required', resource, requiredScopes: ['desk:read'] });
    expect(mcpServerCustomization('claude-internal:/mcp/desk', 'desk', {
      kind: 'error',
      error: { errorType: 'mcpServerFailed', message: 'The server did not start.' },
    }).state).toEqual({ kind: 'error', error: { errorType: 'mcpServerFailed', message: 'The server did not start.' } });
  });

  it('puts the extra fields first, so the host\'s identity comes last', () => {
    const built = mcpServerCustomization('claude-internal:/mcp/user', 'gh', { kind: 'ready' }, {
      enablement: [{ kind: 'session', enabled: true }],
    });
    expect(built).toEqual({
      type: 'mcpServer',
      id: 'claude-internal:/mcp/user#mcp=gh',
      name: 'gh',
      uri: 'claude-internal:/mcp/user',
      enablement: [{ kind: 'session', enabled: true }],
      state: { kind: 'ready' },
    });
    expect(Object.keys(built)).toEqual(['enablement', 'type', 'id', 'name', 'uri', 'state']);
  });

  it('keeps the host\'s identity when extra names one', () => {
    const built = mcpServerCustomization('claude-internal:/mcp/user', 'gh', { kind: 'ready' }, {
      type: 'other',
      id: 'somebody-elses',
      name: 'theirs',
      uri: 'file:///theirs',
      state: { kind: 'error' },
    });
    expect(built).toEqual({
      type: 'mcpServer',
      id: 'claude-internal:/mcp/user#mcp=gh',
      name: 'gh',
      uri: 'claude-internal:/mcp/user',
      state: { kind: 'ready' },
    });
  });
});

describe('protectedResource with the metadata URL a server named', () => {
  let server: Server;
  let origin: string;
  const asked: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      asked.push(request.url ?? '');
      const send = (status: number, body?: unknown, headers: Record<string, string> = {}): void => {
        response.writeHead(status, { 'content-type': 'application/json', ...headers });
        response.end(body === undefined ? undefined : JSON.stringify(body));
      };
      if (request.url === '/named-meta') send(200, { resource: `${origin}/mcp`, authorization_servers: ['https://named.example'] });
      else if (request.url === '/moved-meta') send(302, undefined, { location: `${origin}/named-meta` });
      else if (request.url === '/.well-known/oauth-protected-resource/mcp') send(200, { resource: `${origin}/mcp`, authorization_servers: ['https://wellknown.example'] });
      else send(404);
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise<void>((resolve) => { server.close(() => { resolve(); }); }); });

  it('asks the URL the server named first', async () => {
    expect(await protectedResource(`${origin}/mcp`, 'up', 5_000, `${origin}/named-meta`))
      .toMatchObject({ authorization_servers: ['https://named.example'] });
  });

  it('never follows a redirect from the named URL, and falls back to the well-known path', async () => {
    asked.length = 0;
    expect(await protectedResource(`${origin}/mcp`, 'up', 5_000, `${origin}/moved-meta`))
      .toMatchObject({ authorization_servers: ['https://wellknown.example'] });
    expect(asked).not.toContain('/named-meta');
  });

  it('does not ask a named URL that is plain http off this machine', async () => {
    asked.length = 0;
    expect(await protectedResource(`${origin}/mcp`, 'up', 5_000, 'http://upstream.invalid/meta'))
      .toMatchObject({ authorization_servers: ['https://wellknown.example'] });
  });
});
