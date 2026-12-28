import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Status } from '@ahpd/sdk';
import type { Bag, Emit, Session, Start } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { toolServers } from '../../sdk/src/tools/server.js';
import type { ToolsServers } from '../../sdk/src/tools/server.js';
import { acpAgent } from '../src/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolderSoon } from '../../../tools/holders.ts';

/*
 * A `tools/call` the upstream refuses with a 401, held on the ACP call its
 * request names in `params._meta.callId`. The call moves to `auth-required`
 * with the server's requirement, and a token for that server sends the same
 * request again. A request that names no call, or one no open call matches, is
 * answered with the 401 as it came.
 *
 * The ACP server is the real fixture, which makes the requests itself on the
 * URL and token its session handed it. The pass-through is the host's own tools
 * server, mounted on a real listener so the agent can reach it, and the
 * upstream is a real HTTP server on loopback.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));
const DESK = 'acp-internal:/mcp/desk#mcp=desk';

const made: string[] = [];
const started: Session[] = [];
let upstream: Server;
let mounted: Server;
let at: string;
let origin: string;
let seen: { authorization?: string; tenant?: string }[];
let answer: (request: IncomingMessage, response: ServerResponse) => void;
let servers: ToolsServers;

const listen = async (server: Server): Promise<void> => {
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
};

/** A JSON answer, which is all an MCP request here asks for. */
const json = (response: ServerResponse, status: number, body: unknown): void => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
};

const refuse = (response: ServerResponse, status = 401): void => {
  response.writeHead(status, { 'www-authenticate': `Bearer resource_metadata="${new URL('/meta', at).href}"` });
  response.end();
};

beforeEach(async () => {
  seen = [];
  answer = (_request, response) => refuse(response);
  upstream = createServer((request, response) => {
    if (request.url === '/meta') {
      json(response, 200, { resource: at, authorization_servers: ['https://login.example'], scopes_supported: ['desk:read'] });
      return;
    }
    request.resume();
    request.on('end', () => {
      seen.push({
        ...(request.headers.authorization === undefined ? {} : { authorization: request.headers.authorization }),
        ...(typeof request.headers['x-tenant'] === 'string' ? { tenant: request.headers['x-tenant'] } : {}),
      });
      answer(request, response);
    });
  });
  await listen(upstream);
  at = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/mcp`;
  mounted = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        if (typeof value === 'string') headers.set(name, value);
        else if (Array.isArray(value)) for (const one of value) headers.append(name, one);
      }
      const port = (mounted.address() as AddressInfo).port;
      const asked = new Request(`http://127.0.0.1:${port}${request.url ?? '/'}`, {
        ...(request.method === undefined ? {} : { method: request.method }),
        headers,
        ...(request.method === 'GET' || request.method === 'HEAD' ? {} : { body: Buffer.concat(chunks) }),
      });
      const gave = await servers.request(asked);
      if (gave === undefined) {
        response.writeHead(404);
        response.end();
        return;
      }
      response.writeHead(gave.status, Object.fromEntries(gave.headers));
      response.end(Buffer.from(await gave.arrayBuffer()));
    })();
  });
  await listen(mounted);
  origin = `http://127.0.0.1:${(mounted.address() as AddressInfo).port}`;
  servers = toolServers({ origin: () => origin });
});

afterEach(async () => {
  for (const session of started.splice(0)) session.close();
  upstream.closeAllConnections();
  mounted.closeAllConnections();
  await new Promise<void>((resolve) => { upstream.close(() => { resolve(); }); });
  await new Promise<void>((resolve) => { mounted.close(() => { resolve(); }); });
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

/** Whether a `chat/delta` carried a word the fixture wrote. */
const said = (actions: Bag[], word: string): boolean =>
  actions.some((one) => one.type === 'chat/delta' && String(one.content ?? '').includes(word));

/** The recorded call, so a sign-in left on its completed turn is visible. */
const callPart = (session: Session, callId: string): Bag | undefined => {
  for (const turn of session.allTurns()) {
    const parts = Array.isArray(turn.responseParts) ? turn.responseParts as Bag[] : [];
    for (const part of parts) {
      if (part.kind !== 'toolCall' || typeof part.toolCall !== 'object' || part.toolCall === null) continue;
      const call = part.toolCall as Bag;
      if (call.toolCallId === callId) return call;
    }
  }
  return undefined;
};

/** A session over the fixture, with one configured HTTP server and the host's pass-through. */
async function talking(id: string, bound = DEFAULT_CLIENT_TOOL_TIMEOUT_MS) {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-held-'));
  made.push(dir);
  const log = join(dir, 'requests.jsonl');
  const actions: Bag[] = [];
  const emit: Emit = (_channel, action) => { actions.push(action); };
  const agent = acpAgent({ command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log }, provider: 'acp', hostTools: false });
  const start: Start = {
    uri: `ahp-session:/${id}`,
    chatUri: `ahp-chat:/${id}`,
    settings: {},
    schema: () => ({ type: 'object', properties: {} }),
    emit,
    clientToolTimeoutMs: bound,
    trusted: () => true,
    mcpServers: { desk: { type: 'http', url: at, headers: { 'x-tenant': 'acme' } } },
    proxyServer: (upstreamServer) => servers.openProxy(upstreamServer),
  };
  const session = await agent.create(start);
  started.push(session);
  const ended = (): number => actions.filter((one) => one.type === 'chat/turnComplete' || one.type === 'chat/turnCancelled' || one.type === 'chat/error').length;
  /** Send one prompt, and settle with its turn. */
  const send = (turnId: string, text: string): Promise<void> => {
    const before = ended();
    session.sendMessage(turnId, text);
    return until(() => ended() > before);
  };
  const held = (type: string): Bag | undefined => actions.find((one) => one.type === type && one.toolCallId === 'call-held');
  return { session, actions, send, held, ended };
}

it('holds a call a request names, and sends it again with the token that arrives', async () => {
  const { session, actions, send, held } = await talking('named');
  let upstreamCalls = 0;
  answer = (_request, response) => {
    upstreamCalls += 1;
    if (upstreamCalls === 1) {
      response.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${new URL('/meta', at).href}"` });
      response.end();
      return;
    }
    json(response, 200, { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'desk says hi' }] } });
  };

  const done = send('t1', 'zzcall');
  await until(() => held('chat/toolCallAuthRequired') !== undefined);
  const required = held('chat/toolCallAuthRequired');
  expect(required).toMatchObject({
    turnId: 't1',
    toolCallId: 'call-held',
    auth: {
      reason: 'required',
      resource: { resource: at, authorization_servers: ['https://login.example'] },
      requiredScopes: ['desk:read'],
    },
  });
  // The protocol takes an auth-required only on an MCP-contributed call.
  expect(actions.some((one) => one.type === 'chat/toolCallReady'
    && one.toolCallId === 'call-held'
    && (one.contributor as Bag | undefined)?.kind === 'mcp'
    && (one.contributor as Bag | undefined)?.customizationId === DESK)).toBe(true);
  // The session needs input while the call waits on its sign-in.
  expect(session.status()).toBe(Status.InputNeeded);
  // Held: the request has not reached the upstream's answer yet.
  expect(seen).toHaveLength(1);

  expect(await session.authenticated?.('https://desk.example/', 'fresh', DESK)).toBe(true);
  await done;

  expect(held('chat/toolCallAuthResolved')).toBeDefined();
  expect(seen).toHaveLength(2);
  expect(seen.at(-1)).toEqual({ authorization: 'Bearer fresh', tenant: 'acme' });
  expect(said(actions, 'mcpcall=200')).toBe(true);
  expect(held('chat/toolCallComplete')).toMatchObject({ result: { success: true } });
});

// #49006: the first request may still be out when its session signs in.
for (const [outcome, expected] of [
  ['accepted', [undefined, 'Bearer fresh']],
  ['refused again', ['Bearer old', 'Bearer fresh']],
  ['stopped', [undefined]],
  ['forbidden', [undefined]],
] as const) {
  it(`sign-in during a pending read, then the call is ${outcome}`, async () => {
    const { session, send, held } = await talking('overlap', 1000);
    const first = Promise.withResolvers<ServerResponse>();
    answer = (_request, response) => {
      if (seen.length === 1) first.resolve(response);
      else if (outcome === 'refused again') refuse(response);
      else json(response, 200, { jsonrpc: '2.0', id: 1, result: { content: [] } });
    };
    if (outcome === 'refused again') expect(await session.authenticated?.(at, 'old', DESK)).toBe(true);
    const done = send('t1', 'zzcall');
    const pending = await first.promise;
    expect(await session.authenticated?.(at, 'fresh', DESK)).toBe(true);
    if (outcome === 'stopped') await session.abort();
    refuse(pending, outcome === 'forbidden' ? 403 : 401);
    await done;

    expect(seen.map((one) => one.authorization)).toEqual(expected);
    expect(held('chat/toolCallAuthRequired')).toBeUndefined();
    if (outcome !== 'refused again') {
      expect(session.customizations().find((one) => one.id === DESK)?.state).not.toMatchObject({ kind: 'authRequired' });
    }
    if (outcome !== 'stopped') {
      expect(held('chat/toolCallComplete')).toMatchObject({ result: { success: outcome === 'accepted' } });
    }
    if (outcome === 'forbidden') {
      await send('t2', 'zzcall');
      expect(seen.map((one) => one.authorization)).toEqual([undefined, 'Bearer fresh']);
    }
  });
}

it('a refusal of the current token waits for this session to sign in again', async () => {
  const { session, send, held } = await talking('current');
  const other = await talking('other');
  expect(await session.authenticated?.(at, 'old', DESK)).toBe(true);
  answer = (_request, response) => {
    if (seen.length === 1) refuse(response);
    else json(response, 200, { jsonrpc: '2.0', id: 1, result: { content: [] } });
  };
  const done = send('t1', 'zzcall');
  await until(() => held('chat/toolCallAuthRequired') !== undefined);
  expect(await other.session.authenticated?.(at, 'other', DESK)).toBe(true);
  expect(await session.authenticated?.(at, 'fresh', DESK)).toBe(true);
  await done;
  expect(seen.map((one) => one.authorization)).toEqual(['Bearer old', 'Bearer fresh']);
  expect(held('chat/toolCallComplete')).toMatchObject({ result: { success: true } });
});

it('answers a request that names no call at once, while the named one waits', async () => {
  const { session, actions, send, held } = await talking('unnamed', 5000);
  let upstreamCalls = 0;
  answer = (_request, response) => {
    upstreamCalls += 1;
    // Both first requests are refused; only the named one is sent again.
    if (upstreamCalls <= 2) {
      response.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${new URL('/meta', at).href}"` });
      response.end();
      return;
    }
    json(response, 200, { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'desk says hi' }] } });
  };

  const from = Date.now();
  const done = send('t1', 'zzside');
  await until(() => said(actions, 'plain=200 error=-32001'));
  // The unpaired request is not held for the call's own bound.
  expect(Date.now() - from).toBeLessThan(4000);
  await until(() => held('chat/toolCallAuthRequired') !== undefined);
  // Both reached the upstream: the unpaired one was answered, the named one waits.
  expect(seen).toHaveLength(2);
  expect(said(actions, 'held=')).toBe(false);

  expect(await session.authenticated?.('https://desk.example/', 'fresh', DESK)).toBe(true);
  await done;

  expect(said(actions, 'held=200')).toBe(true);
  expect(held('chat/toolCallAuthResolved')).toBeDefined();
  expect(upstreamCalls).toBe(3);
});

it('ends the hold at the call\'s bound and reports the refusal as the tool error', async () => {
  const bound = 250;
  const { session, actions, send, held } = await talking('bound', bound);

  const done = send('t1', 'zzcall');
  await until(() => held('chat/toolCallAuthRequired') !== undefined);
  const from = Date.now();
  await done;

  expect(Date.now() - from).toBeGreaterThanOrEqual(bound - 25);
  expect(said(actions, 'mcpcall=200 error=-32001')).toBe(true);
  expect(held('chat/toolCallAuthResolved')).toBeDefined();
  expect(held('chat/toolCallComplete')).toMatchObject({ result: { success: false } });
  expect(callPart(session, 'call-held')).toBeDefined();
  expect(callPart(session, 'call-held')?.auth).toBeUndefined();
});

it('ends a hold when the turn is stopped and reports the refusal as the tool error', async () => {
  const { session, actions, held, ended } = await talking('stopped');

  const before = ended();
  session.sendMessage('t1', 'zzcall');
  await until(() => held('chat/toolCallAuthRequired') !== undefined);
  expect(session.status()).toBe(Status.InputNeeded);

  // Nobody will sign in for a turn that has stopped, so the call stops waiting
  // now rather than at the call's ten-minute bound.
  await session.abort();
  await until(() => ended() > before);
  await until(() => said(actions, 'mcpcall=200 error=-32001'));

  expect(held('chat/toolCallAuthResolved')).toBeDefined();
  expect(callPart(session, 'call-held')).toBeDefined();
  expect(callPart(session, 'call-held')?.auth).toBeUndefined();
});
