import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toolServers } from '../src/tools/server.js';
import type { McpTrafficLine, ToolsServers, UpstreamRefusal } from '../src/tools/server.js';

/*
 * The pass-through a backend is handed in place of an upstream MCP server
 * (#38500 fix 1b). The agent holds this endpoint's URL and token; the
 * upstream's token stays with the host and is read on every request.
 *
 * The upstream here is a real HTTP server on loopback, and the endpoint is
 * asked through `request`, as the daemon's listener asks it.
 */

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

let upstream: Server;
let at: string;
let seen: Seen[];
/** What the upstream answers next; a test sets it. */
let answer: (request: IncomingMessage, response: ServerResponse) => void;
let servers: ToolsServers;

beforeEach(async () => {
  seen = [];
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'up-1', 'set-cookie': 'up=1' });
    response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
  };
  upstream = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); });
    request.on('end', () => {
      seen.push({ method: request.method ?? '', url: request.url ?? '', headers: request.headers, body });
      answer(request, response);
    });
  });
  await new Promise<void>((resolve) => { upstream.listen(0, '127.0.0.1', resolve); });
  at = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/mcp`;
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242' });
});

afterEach(async () => {
  vi.restoreAllMocks();
  upstream.closeAllConnections();
  await new Promise<void>((resolve) => { upstream.close(() => { resolve(); }); });
});

/** A request to an endpoint, as an agent sends one. */
const asked = (url: string, token: string, init: RequestInit = {}): Promise<Response | undefined> => servers.request(new Request(url, {
  method: 'POST',
  ...init,
  headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  ...(init.method === 'GET' ? {} : { body: init.body ?? JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }),
}));

/** Read a body as text, to its end. */
const textOf = async (body: ReadableStream<Uint8Array>): Promise<string> => {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let all = '';
  for (let part = await reader.read(); !part.done; part = await reader.read()) all += decoder.decode(part.value);
  return all;
};

/**
 * The signal the proxy hands the upstream `fetch`.
 *
 * Closing an endpoint aborts the calls still in flight, so a call that ended
 * leaves its own signal un-aborted even after the endpoint closes.
 */
const fetchSignal = (): (() => AbortSignal | undefined) => {
  let held: AbortSignal | undefined;
  const fetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    if (init?.signal != null) held = init.signal;
    return fetch(input, init);
  });
  return () => held;
};

it('sends the token the host holds now, so a renewal applies on the next request with no reconnect', async () => {
  let token = 'first';
  const endpoint = servers.openProxy({ url: at, tokenNow: () => token });
  if (endpoint === undefined) throw new Error('no endpoint');

  expect((await asked(endpoint.url, endpoint.token))?.status).toBe(200);
  token = 'renewed';
  expect((await asked(endpoint.url, endpoint.token))?.status).toBe(200);

  expect(seen.map((one) => one.headers.authorization)).toEqual(['Bearer first', 'Bearer renewed']);
  // The endpoint's own token never goes upstream.
  expect(JSON.stringify(seen)).not.toContain(endpoint.token);
});

it('does not forward a token revoked while the request body was arriving', async () => {
  let token: string | undefined = 'live-turn';
  const endpoint = servers.openProxy({ url: at, tokenNow: () => token });
  if (endpoint === undefined) throw new Error('no endpoint');
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (held) => { controller = held; } });
  const init: RequestInit = { body, duplex: 'half' };

  const response = asked(endpoint.url, endpoint.token, init);
  token = undefined;
  controller.enqueue(new TextEncoder().encode('{"jsonrpc":"2.0","id":1,"method":"tools/list"}'));
  controller.close();

  expect((await response)?.status).toBe(200);
  expect(seen[0]?.headers.authorization).toBeUndefined();
});

it('passes an SSE stream through as it arrives', async () => {
  let more: (() => void) | undefined;
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'up-1' });
    response.write('event: message\ndata: {"n":1}\n\n');
    more = () => { response.end('event: message\ndata: {"n":2}\n\n'); };
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { method: 'GET', headers: { accept: 'text/event-stream', 'mcp-session-id': 'up-1' } });
  expect(response?.headers.get('content-type')).toBe('text/event-stream');
  expect(response?.headers.get('mcp-session-id')).toBe('up-1');
  const reader = response!.body!.getReader();
  const decoder = new TextDecoder();
  // The first event arrives while the upstream still holds the stream open.
  expect(decoder.decode((await reader.read()).value)).toContain('"n":1');
  more?.();
  let rest = '';
  for (let part = await reader.read(); !part.done; part = await reader.read()) rest += decoder.decode(part.value);
  expect(rest).toContain('"n":2');
  expect(seen[0]?.method).toBe('GET');
  expect(seen[0]?.headers['mcp-session-id']).toBe('up-1');
});

it('answers a 401, and a 403 with the scope it named, as the call\'s own error - never the status, never the challenge', async () => {
  const refusals: UpstreamRefusal[] = [];
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't', refused: (one) => { refusals.push(one); } });
  if (endpoint === undefined) throw new Error('no endpoint');

  answer = (_request, response) => {
    response.writeHead(401, { 'www-authenticate': 'Bearer resource_metadata="https://up.example/.well-known/oauth-protected-resource"' });
    response.end();
  };
  const unauthorized = await asked(endpoint.url, endpoint.token);
  answer = (_request, response) => {
    response.writeHead(403, { 'www-authenticate': 'Bearer error="insufficient_scope", scope="tickets:write"' });
    response.end();
  };
  const forbidden = await asked(endpoint.url, endpoint.token);

  // #38864 (@cto 2026-11-28): a refusal is the host's to translate, not the agent's to interpret. Handed the
  // bare status an agent's MCP client has neither a result nor a challenge and holds the call to its timeout, so
  // the refusal is the call's own error and the person is offered the sign-in through ACP `authRequired`.
  expect([unauthorized?.status, forbidden?.status]).toEqual([200, 200]);
  expect(refusals).toEqual([
    { status: 401, metadataUrl: 'https://up.example/.well-known/oauth-protected-resource' },
    { status: 403, scope: 'tickets:write' },
  ]);
  expect(unauthorized?.headers.get('www-authenticate')).toBeNull();
  expect(await unauthorized?.json()).toMatchObject({ jsonrpc: '2.0', id: 1, error: { code: -32001 } });
  expect(String((await forbidden?.json() as { error: { message: string } }).error.message)).toContain('403');
});

it('bounds and cleans the upstream\'s own sentence before a model reads it', async () => {
  // Another server's text in an agent's context: control characters go, and a long message is cut.
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');
  const long = `line one\nline two\u0007${'x'.repeat(2000)}`;
  answer = (_request, response) => {
    response.writeHead(401, { 'www-authenticate': 'Bearer' });
    response.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: long } }));
  };

  const said = await (await asked(endpoint.url, endpoint.token))?.json() as { error: { message: string } };
  const message = said.error.message;

  expect(message.length).toBeLessThanOrEqual(500);
  expect(message.endsWith('…')).toBe(true);
  expect(/[\u0000-\u001f\u007f-\u009f]/u.test(message)).toBe(false);
  expect(message.startsWith('line one line two x')).toBe(true);
});

it('relays the typed -32001 a call gets before the person has signed in, and asks the host to start the sign-in', async () => {
  const refusals: UpstreamRefusal[] = [];
  const endpoint = servers.openProxy({ url: at, tokenNow: () => undefined, refused: (one) => { refusals.push(one); } });
  if (endpoint === undefined) throw new Error('no endpoint');

  // What hightea's tools server answers a call it holds no person token for
  // (hightea packages/ahp-host/src/mcp-http.ts: unauthorized()). The endpoint
  // passes the body through untouched, so the type survives to the agent.
  answer = (_request, response) => {
    response.writeHead(401, {
      'content-type': 'application/json',
      'www-authenticate': 'Bearer resource_metadata="https://up.example/.well-known/oauth-protected-resource"',
    });
    response.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Hightea token required' } }));
  };
  const refused = await asked(endpoint.url, endpoint.token, {
    body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'board', arguments: {} } }),
  });

  // The refusal is the call's own answer, in the call's own id: the status stops at the endpoint and the typed
  // -32001 goes on, so an agent's MCP client has a result rather than a bare 401 it would sit on.
  expect(refused?.status).toBe(200);
  expect(await refused?.json()).toEqual({ jsonrpc: '2.0', id: 7, error: { code: -32001, message: 'Hightea token required' } });
  // The refusal is what the session turns into authRequired, aimed at the challenge's resource.
  expect(refusals).toEqual([{ status: 401, metadataUrl: 'https://up.example/.well-known/oauth-protected-resource' }]);
  // A wait with no token yet sends none upstream: nothing of the person's, and no configured stand-in.
  expect(seen.map((one) => one.headers.authorization)).toEqual([undefined]);
});

it('refuses a wrong endpoint token with 401 and sends nothing upstream', async () => {
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  expect((await asked(endpoint.url, 'not-the-token'))?.status).toBe(401);
  expect(seen).toEqual([]);
});

it('forwards only the allow-listed headers, sends the configured ones, and the upstream it opened with', async () => {
  const endpoint = servers.openProxy({ url: at, headers: { 'x-tenant': 'acme', authorization: 'Bearer configured' } });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await servers.request(new Request(`${endpoint.url}/tools/../../admin?to=http://evil.example`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${endpoint.token}`, cookie: 'daemon=secret', 'x-forwarded-for': '1.2.3.4',
      'mcp-session-id': 'up-1', 'mcp-protocol-version': '2025-06-18', 'content-type': 'application/json',
    },
    body: '{}',
  }));

  // A path past the endpoint's own is never joined onto the upstream: it is no endpoint at all.
  expect(response?.status).toBe(404);
  expect(seen).toEqual([]);

  await asked(endpoint.url, endpoint.token, { headers: { cookie: 'daemon=secret', 'x-forwarded-for': '1.2.3.4', 'mcp-session-id': 'up-1' } });
  const headers = seen[0]?.headers ?? {};
  expect(seen[0]?.url).toBe('/mcp');
  // With no token held, the configured Authorization is the one sent.
  expect(headers.authorization).toBe('Bearer configured');
  expect(headers['x-tenant']).toBe('acme');
  expect(headers['mcp-session-id']).toBe('up-1');
  expect(headers.cookie).toBeUndefined();
  expect(headers['x-forwarded-for']).toBeUndefined();
  expect(headers.host).toBe(new URL(at).host);
});

it('refuses a redirect rather than follow it', async () => {
  answer = (_request, response) => {
    response.writeHead(307, { location: 'http://evil.example/mcp' });
    response.end();
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token);
  expect(response?.status).toBe(502);
  expect(seen).toHaveLength(1);
});

it('answers 404 once closed, and ends a stream that was open', async () => {
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('event: message\ndata: {}\n\n');
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');
  const open = await asked(endpoint.url, endpoint.token, { method: 'GET', headers: { accept: 'text/event-stream' } });
  const reader = open!.body!.getReader();
  await reader.read();

  endpoint.close();
  await expect((async () => { for (let part = await reader.read(); !part.done; part = await reader.read()); })()).rejects.toBeDefined();
  expect((await asked(endpoint.url, endpoint.token))?.status).toBe(404);
});

it('releases a call whose answer body errors', async () => {
  const signal = fetchSignal();
  let fail: (() => void) | undefined;
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('event: message\ndata: {}\n\n');
    fail = () => { response.socket?.destroy(); };
  };
  const endpoint = servers.openProxy({ url: at });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { method: 'GET' });
  const reader = response!.body!.getReader();
  expect((await reader.read()).done).toBe(false);
  fail?.();
  await expect(reader.read()).rejects.toBeDefined();
  endpoint.close();

  expect(signal()?.aborted).toBe(false);
});

it('releases a call the caller cancels', async () => {
  const signal = fetchSignal();
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('event: message\ndata: {}\n\n');
  };
  const endpoint = servers.openProxy({ url: at });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { method: 'GET' });
  const reader = response!.body!.getReader();
  expect((await reader.read()).done).toBe(false);
  await reader.cancel();
  endpoint.close();

  expect(signal()?.aborted).toBe(false);
});

it('aborts a GET whose headers time out, naming the upstream host', async () => {
  const signal = fetchSignal();
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 50 });
  answer = () => undefined;
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const from = Date.now();
  const response = await asked(endpoint.url, endpoint.token, { method: 'GET' });
  const took = Date.now() - from;

  expect(took).toBeGreaterThanOrEqual(40);
  expect(took).toBeLessThan(2_000);
  expect(response?.status).toBe(502);
  expect(await response?.json()).toEqual({
    jsonrpc: '2.0',
    id: null,
    // With no configured name, the upstream's URL host names it.
    error: { code: -32001, message: `${new URL(at).host} could not be reached` },
  });
  expect(signal()?.aborted).toBe(true);
});

it('names an unreachable GET upstream by its configured name', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 50 });
  answer = () => undefined;
  const endpoint = servers.openProxy({ url: at, name: 'github', tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { method: 'GET' });

  expect(response?.status).toBe(502);
  expect(await response?.json()).toEqual({
    jsonrpc: '2.0',
    id: null,
    error: { code: -32001, message: 'github could not be reached' },
  });
});

it('keeps an ordinary GET stream open across the tool answer budget', async () => {
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: first\n\n');
    setTimeout(() => { response.end('data: second\n\n'); }, 150);
  };
  const endpoint = servers.openProxy({ url: at, answerBudgetMs: 50 });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { method: 'GET' });
  expect(await response!.text()).toBe('data: first\n\ndata: second\n\n');
});

/*
 * #39585: an upstream that stops answering is bounded here, so the child is
 * told by name inside the budget instead of waiting out its own 300 s client
 * timeout with silence.
 */
it('fails a stalled upstream with a named error inside its answer budget', async () => {
  answer = () => { /* hold the request open: no headers, no body. */ };
  const endpoint = servers.openProxy({ url: at, name: 'hightea', tokenNow: () => 't', answerBudgetMs: 250 });
  if (endpoint === undefined) throw new Error('no endpoint');
  const started = Date.now();
  const response = await asked(endpoint.url, endpoint.token, {
    body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'hightea_thread_read', arguments: {} } }),
  });
  const elapsed = Date.now() - started;
  expect(response?.status).toBe(200);
  const said = await response!.json() as { id?: unknown; error?: { message?: unknown } };
  expect(said.id).toBe(7);
  expect(String(said.error?.message)).toContain('hightea tools upstream did not answer in 0.25 s');
  expect(String(said.error?.message)).toContain('tools/call hightea_thread_read');
  expect(elapsed).toBeLessThan(5_000);
});

it('lets a slow upstream that answers inside its budget through unchanged', async () => {
  answer = (_request, response) => {
    setTimeout(() => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } }));
    }, 80);
  };
  const endpoint = servers.openProxy({ url: at, name: 'hightea', tokenNow: () => 't', answerBudgetMs: 5_000 });
  if (endpoint === undefined) throw new Error('no endpoint');
  const response = await asked(endpoint.url, endpoint.token);
  expect(response?.status).toBe(200);
  expect(await response!.json()).toEqual({ jsonrpc: '2.0', id: 1, result: { ok: true } });
});

/*
 * Headers are not an answer: an upstream that sends them and then stalls the
 * body leaves the caller exactly as silent as one that never answers at all
 * (@cto 2026-11-30).
 */
it('fails an upstream that sends headers and then stalls the body', async () => {
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.write('{"jsonrpc":"2.0",');
    // and nothing else: the body never finishes
  };
  const endpoint = servers.openProxy({ url: at, name: 'hightea', tokenNow: () => 't', answerBudgetMs: 250 });
  if (endpoint === undefined) throw new Error('no endpoint');
  const started = Date.now();
  const response = await asked(endpoint.url, endpoint.token, {
    body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'hightea_thread_read', arguments: {} } }),
  });
  const elapsed = Date.now() - started;
  expect(response?.status).toBe(200);
  const said = await response!.json() as { id?: unknown; error?: { message?: unknown } };
  expect(said.id).toBe(8);
  expect(String(said.error?.message)).toContain('hightea tools upstream did not answer in 0.25 s');
  expect(String(said.error?.message)).toContain('tools/call hightea_thread_read');
  expect(elapsed).toBeLessThan(5_000);
});

it('ends a stalled event stream with the named refusal written into it', async () => {
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.flushHeaders();
    // headers, then silence
  };
  const endpoint = servers.openProxy({ url: at, name: 'hightea', tokenNow: () => 't', answerBudgetMs: 250 });
  if (endpoint === undefined) throw new Error('no endpoint');
  const response = await asked(endpoint.url, endpoint.token, {
    body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'hightea_thread_read', arguments: {} } }),
  });
  expect(response?.headers.get('content-type')).toBe('text/event-stream');
  const decoder = new TextDecoder();
  const reader = response!.body!.getReader();
  let written = '';
  for (let part = await reader.read(); !part.done; part = await reader.read()) written += decoder.decode(part.value);
  expect(written).toContain('"id":9');
  expect(written).toContain('hightea tools upstream did not answer in 0.25 s');
});

it('names an upstream that has no name by its host, without repeating a sentence for one', async () => {
  answer = () => { /* hold the request open: no headers, no body. */ };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't', answerBudgetMs: 250 });
  if (endpoint === undefined) throw new Error('no endpoint');
  const response = await asked(endpoint.url, endpoint.token);
  const said = await response!.json() as { error?: { message?: unknown } };
  const message = String(said.error?.message);
  expect(message).toContain(`${new URL(at).host} tools upstream did not answer in 0.25 s`);
  expect(message).toContain(`(server ${new URL(at).host}, request`);
  expect(message).not.toContain('upstream did not answer in 0.25 s (server The upstream');
});

it('answers a JSON body that stalls after its headers with the request\'s own error', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 50 });
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    // The first half of one message, and then silence.
    response.write('{"jsonrpc":"2.0","id":1,');
  };
  const endpoint = servers.openProxy({ url: at, name: 'github', tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token);
  const said = await response?.json() as { id: unknown; error: { code: number; message: string } };

  // A whole answer is held, so the stall is answered where it happened, by name.
  expect(response?.status).toBe(200);
  expect(said.id).toBe(1);
  expect(said.error.code).toBe(-32001);
  expect(said.error.message).toContain('github tools upstream did not answer in 0.05 s');
});

it('does not end an event stream that keeps arriving past the bound', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 100 });
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    let n = 0;
    const beat = setInterval(() => {
      n += 1;
      response.write(`event: message\ndata: {"n":${n}}\n\n`);
    }, 50);
    response.on('close', () => { clearInterval(beat); });
    setTimeout(() => { clearInterval(beat); response.end(); }, 280);
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { headers: { accept: 'text/event-stream' } });
  const all = await textOf(response!.body!);

  // The fourth event arrives at about 200 ms, past a bound of 100 ms that did not restart.
  expect(all).toContain('"n":4');
  expect(all).not.toContain('-32001');
});

it('ends a stream that goes quiet with one error event for the request', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 50 });
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('event: message\ndata: {"n":1}\n\n');
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { headers: { accept: 'text/event-stream' } });
  const all = await textOf(response!.body!);

  expect(all).toContain('"n":1');
  expect(all).toContain('"id":1');
  expect(all).toContain('did not answer');
  // The headers came already, so the refusal is one last event.
  expect(all.split('-32001')).toHaveLength(2);
});

it('leaves a GET stream open past the cap, which only a call is held to', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 0, streamMaxMs: 200 });
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const beat = setInterval(() => { response.write('event: message\ndata: {"tick":1}\n\n'); }, 50);
    response.on('close', () => { clearInterval(beat); });
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, { method: 'GET', headers: { accept: 'text/event-stream' } });
  const reader = response!.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const until = Date.now() + 600;
  // Three times the cap, and the stream still brings events and no refusal.
  while (Date.now() < until) {
    const part = await reader.read();
    if (part.done) break;
    text += decoder.decode(part.value);
  }
  await reader.cancel();
  expect(text).toContain('"tick":1');
  expect(text).not.toContain('stream maximum');
});

it('ends an event stream that never goes quiet at the cap', async () => {
  servers = toolServers({ origin: () => 'http://127.0.0.1:4242', timeoutMs: 0, streamMaxMs: 300 });
  answer = (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const beat = setInterval(() => { response.write('event: message\ndata: {"tick":1}\n\n'); }, 50);
    response.on('close', () => { clearInterval(beat); });
  };
  const endpoint = servers.openProxy({ url: at, tokenNow: () => 't' });
  if (endpoint === undefined) throw new Error('no endpoint');

  const from = Date.now();
  const response = await asked(endpoint.url, endpoint.token, { headers: { accept: 'text/event-stream' } });
  const all = await textOf(response!.body!);
  const took = Date.now() - from;

  expect(took).toBeGreaterThanOrEqual(250);
  expect(took).toBeLessThan(2_000);
  expect(all).toContain('ran past its 300 ms stream maximum');
  expect(all).toContain('"id":1');
});

it('writes one request and one answer to the server\'s log, and no header', async () => {
  const lines: McpTrafficLine[] = [];
  const endpoint = servers.openProxy({
    url: at,
    tokenNow: () => 'upstream-secret',
    headers: { authorization: 'Bearer configured-secret' },
  }, (line) => { lines.push(line); });
  if (endpoint === undefined) throw new Error('no endpoint');

  const response = await asked(endpoint.url, endpoint.token, {
    headers: { 'mcp-session-id': 'header-secret' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'peek', arguments: { what: 'the turnstile' } },
    }),
  });
  expect(response?.status).toBe(200);

  // The request the agent made, and the one answer the upstream gave.
  expect(lines.map((one) => one.level)).toEqual(['debug', 'trace']);
  expect(lines[0]?.message).toContain('request tools/call');
  expect(lines[0]?.message).toContain('the turnstile');
  expect(lines[1]?.message).toBe('answer 200');

  // A header may carry the token that reaches the upstream, so no line holds one.
  for (const one of lines) {
    expect(one.message).not.toContain('upstream-secret');
    expect(one.message).not.toContain('configured-secret');
    expect(one.message).not.toContain('header-secret');
  }
});

it('writes an answer the upstream failed with as an error, with its status', async () => {
  const lines: McpTrafficLine[] = [];
  answer = (_request, response) => {
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'upstream broke' } }));
  };
  const endpoint = servers.openProxy({ url: at }, (line) => { lines.push(line); });
  if (endpoint === undefined) throw new Error('no endpoint');

  expect((await asked(endpoint.url, endpoint.token))?.status).toBe(500);
  expect(lines.map((one) => one.level)).toEqual(['debug', 'error']);
  expect(lines[1]?.message).toBe('answer 500');
});

it('writes an upstream that could not be reached as an error', async () => {
  const lines: McpTrafficLine[] = [];
  const closed = createServer();
  await new Promise<void>((resolve) => { closed.listen(0, '127.0.0.1', resolve); });
  const port = (closed.address() as AddressInfo).port;
  await new Promise<void>((resolve) => { closed.close(() => { resolve(); }); });

  const endpoint = servers.openProxy({ url: `http://127.0.0.1:${port}/mcp` }, (line) => { lines.push(line); });
  if (endpoint === undefined) throw new Error('no endpoint');

  expect((await asked(endpoint.url, endpoint.token))?.status).toBe(502);
  expect(lines.map((one) => one.level)).toEqual(['debug', 'error']);
  expect(lines[1]?.message).toContain('could not be reached');
});
