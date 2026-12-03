import { beforeEach, expect, it, vi } from 'vitest';
import { ROOT } from '../src/host.js';
import { claude, createHost, hello, machine, peer, resetSdk, sdk, sendAnswered, sessionQueries, settle } from './support/host.js';
import type { Fake } from './support/claude-sdk.js';
import { WORK } from './support/work.js';
import { uriOf } from '../src/resources/fileuri.js';

/*
 * A token aimed at one MCP server, with `authenticate`'s `target`.
 *
 * A client that answers one server's sign-in names that server by its session
 * and its customization id, and the protocol has the host give the token to
 * that server alone: never to a server beside it, another session, or a
 * backend's own resource, even when they share the resource. A target the host
 * cannot find is `-32602`.
 * https://github.com/microsoft/agent-host-protocol/blob/0b7b7f9f4ceb2fbd8846557416f765ac73da647d/docs/specification/authentication.md#L117-L155
 *
 * `src/mcp.js` is mocked because the real one reads the person's own
 * `~/.claude.json` and fetches each server's protected resource off the
 * network. Two of these servers share one resource, as two servers behind one
 * authorization server do, and the third shares the Claude backend's own.
 */

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

vi.mock('../../agent-claude/src/mcp.js', () => ({
  // The host offers none of its own here.
  toClaudeMcpServers: () => ({}),
  serversFor: () => ({
    desk: { type: 'http', url: 'https://desk.example/desk' },
    tickets: { type: 'http', url: 'https://desk.example/tickets' },
    keys: { type: 'http', url: 'https://api.anthropic.com/mcp' },
  }),
  urlOf: (config: { url?: string }) => config.url,
  protectedResource: async (url: string) => ({
    resource: url.startsWith('https://api.anthropic.com/') ? 'https://api.anthropic.com' : 'https://desk.example/',
    authorization_servers: ['https://login.example'],
  }),
}));

/*
 * A backend that cannot say an expiry as its server's state: the real Claude
 * servers with `expired` taken off, switched on per test.
 */
const backend = vi.hoisted(() => ({
  withoutExpiry: false,
  expirySaysFalse: false,
  expired: undefined as ((resource: string, server: string) => Promise<boolean>) | undefined,
}));
vi.mock('../../agent-claude/src/session/servers.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../agent-claude/src/session/servers.js')>();
  return {
    ...real,
    createServers: (...given: Parameters<typeof real.createServers>) => {
      const made = real.createServers(...given);
      if (backend.expired !== undefined) return { ...made, methods: { ...made.methods, expired: backend.expired } };
      if (backend.expirySaysFalse) return { ...made, methods: { ...made.methods, expired: async () => false } };
      if (!backend.withoutExpiry) return made;
      const { expired: _off, ...methods } = made.methods;
      return { ...made, methods: methods as typeof made.methods };
    },
  };
});

beforeEach(() => {
  resetSdk();
  backend.withoutExpiry = false;
  backend.expirySaysFalse = false;
  backend.expired = undefined;
});

const DIR = WORK;
const DESK = 'https://desk.example/';
const ANTHROPIC = 'https://api.anthropic.com';
const ONE = 'ahp-session:/one';
const TWO = 'ahp-session:/two';
const THREE = 'ahp-session:/three';

/** A target, as a client names the server whose sign-in it answers. */
const at = (session: string, customizationId: string) => ({ kind: 'mcpServer', session, customizationId });

/** A server's row id: no file here declares a server, so each is named by its internal uri. */
const serverId = (name: string): string => `claude-internal:/mcp/${name}#mcp=${name}`;

/**
 * One client with two Claude sessions, each with three servers that wait for a
 * sign-in, and the CLI each session runs.
 *
 * A skill too, so each session publishes a customization that is not a server.
 */
const twoSessions = async (said: string[] = []) => {
  sdk.init = { commands: [{ name: 'review', description: 'A review pass' }] };
  sdk.skills.push({ name: 'review', description: 'A review pass' });
  sdk.mcp = [
    { name: 'desk', status: 'needs-auth' },
    { name: 'tickets', status: 'needs-auth' },
    { name: 'keys', status: 'needs-auth' },
  ];
  const host = createHost({ path: DIR, agents: [claude({ paths: [DIR] })], ...machine(), onEvent: (line) => { said.push(line); } });
  const wire = peer();
  const client = host.accept(wire);
  await client.handle(hello(['0.9.0']));
  const opened = async (uri: string): Promise<Fake> => {
    await client.handle({
      method: 'createSession',
      params: { channel: uri, provider: 'claude', workingDirectories: [uriOf(DIR)] },
    });
    await client.handle({ method: 'subscribe', params: { channel: uri } });
    // The CLI its first send starts, whose `describe` answers on its own
    // clock; the servers' states arrive with it.
    await sendAnswered(client, uri);
    await settle(8);
    const cli = sessionQueries().at(-1);
    if (cli === undefined) throw new Error(`no CLI runs for ${uri}`);
    return cli;
  };
  const one = await opened(ONE);
  const two = await opened(TWO);
  return { client, wire, one, two };
};

/** The `Authorization` header a session's CLI was last given for one of its servers. */
const header = (cli: Fake, server: string): string | undefined =>
  (cli.options.mcpServers as Record<string, { headers?: Record<string, string> }> | undefined)?.[server]?.headers?.Authorization;

/**
 * The key the last session's CLI runs on: its own `env`'s, or the daemon's when
 * it has none.
 */
const spent = (): string | undefined => {
  const env = sessionQueries().at(-1)?.options.env as Record<string, string> | undefined;
  return env === undefined ? process.env.ANTHROPIC_API_KEY : env.ANTHROPIC_API_KEY;
};

it('gives a targeted token to that server in that session alone', async () => {
  const { client, one, two } = await twoSessions();
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'tickets-two', target: at(TWO, serverId('tickets')) },
  })).resolves.toEqual({});
  await settle(8);

  expect(header(two, 'tickets')).toBe('Bearer tickets-two');
  // Not the server beside it, which waits for the same resource.
  expect(header(two, 'desk')).toBeUndefined();
  // And nothing in the other session, whose servers wait for it too.
  expect(header(one, 'desk')).toBeUndefined();
  expect(header(one, 'tickets')).toBeUndefined();
  expect(sdk.mcpReconnected).toEqual(['tickets']);
});

/*
 * VS Code refuses a target only for a kind other than an MCP server, and for
 * one naming no MCP server of an existing session, in its words.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L2155-L2164
 */
it('refuses a target it cannot find in VS Code\'s words, and gives the token to nobody', async () => {
  const { client } = await twoSessions();
  const state = (await client.handle({ method: 'subscribe', params: { channel: TWO } }) as {
    snapshot: { state: { customizations: { id: string; type: string }[] } };
  }).snapshot.state;
  const skills = state.customizations.find((one) => one.type !== 'mcpServer');
  expect(skills).toBeDefined();

  for (const target of [{ ...at(TWO, serverId('tickets')), kind: 'hostOwned' }, serverId('tickets')]) {
    await expect(client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'lost', target },
    })).rejects.toMatchObject({ code: -32602, message: 'Unsupported authentication target kind' });
  }
  for (const target of [at('ahp-session:/nowhere', serverId('tickets')), at(TWO, serverId('nowhere')), at(TWO, skills?.id ?? '')]) {
    await expect(client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'lost', target },
    })).rejects.toMatchObject({ code: -32602, message: 'Authentication target must identify an MCP server in an existing session' });
  }
  await settle(8);
  expect(sdk.mcpDeclared).toEqual([]);
});

/*
 * A session declares the servers its CLI starts with before that CLI answers,
 * so the customization id a client reads is one a target may name from the
 * session's first moment.
 */
it('accepts a target naming a server its session declares before the CLI starts', async () => {
  const agent = claude({ paths: [DIR], preset: { cliStart: 'send' } });
  const host = createHost({ path: DIR, agents: [agent], ...machine() });
  const client = host.accept(peer());
  await client.handle(hello(['0.9.0']));
  await client.handle({
    method: 'createSession',
    params: { channel: ONE, provider: 'claude', workingDirectories: [uriOf(DIR)] },
  });
  // No first send: the session is provisional and its CLI has not started.
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'before', target: at(ONE, serverId('tickets')) },
  })).resolves.toEqual({});
  await settle(8);
});

it('keeps a targeted token off a server whose published resource differs', async () => {
  const { client, two } = await twoSessions();
  // A resource this host advertises, for the backend itself, and not the one
  // this server waits for.
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: 'sk-wrong', target: at(TWO, serverId('tickets')) },
  })).resolves.toEqual({});
  await settle(8);
  expect(header(two, 'tickets')).toBeUndefined();
  expect(header(two, 'desk')).toBeUndefined();
  expect(header(two, 'keys')).toBeUndefined();
});

it('never starts a session on a token aimed at a server, even one that shares the backend\'s resource', async () => {
  const { client, two } = await twoSessions();
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: 'sk-keys', target: at(TWO, serverId('keys')) },
  });
  await settle(8);
  expect(header(two, 'keys')).toBe('Bearer sk-keys');

  await client.handle({
    method: 'createSession',
    params: { channel: THREE, provider: 'claude', workingDirectories: [uriOf(DIR)] },
  });
  await settle(8);
  // The token is that server's, and an agent-level resource never gets it.
  expect(spent()).toBe(process.env.ANTHROPIC_API_KEY);
});

it('withdraws a targeted token and keeps the one pushed for the resource', async () => {
  const { client, two } = await twoSessions();
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: 'sk-agent' },
  });
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: 'sk-keys', target: at(TWO, serverId('keys')) },
  });
  await settle(8);
  expect(header(two, 'keys')).toBe('Bearer sk-keys');
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: '', target: at(TWO, serverId('keys')) },
  })).resolves.toEqual({});
  await settle(8);
  expect(header(two, 'keys')).toBeUndefined();

  await client.handle({
    method: 'createSession',
    params: { channel: THREE, provider: 'claude', workingDirectories: [uriOf(DIR)] },
  });
  await sendAnswered(client, THREE);
  await settle(8);
  // Revoked "limited to `target`", so the client's token for the backend stands.
  expect(spent()).toBe('sk-agent');
});

/** One server's customization state in a session, as a client subscribed to it reads it. */
const stateOf = async (client: Awaited<ReturnType<typeof twoSessions>>['client'], session: string, name: string): Promise<Record<string, unknown> | undefined> => {
  const snapshot = (await client.handle({ method: 'subscribe', params: { channel: session } }) as {
    snapshot: { state: { customizations: { id: string; state?: Record<string, unknown> }[] } };
  }).snapshot.state;
  return snapshot.customizations.find((one) => one.id === serverId(name))?.state;
};

it('tells the backend of a targeted revoke, and sends its client no auth/required', async () => {
  const expired = vi.fn<NonNullable<typeof backend.expired>>().mockResolvedValue(true);
  backend.expired = expired;
  const { client, wire } = await twoSessions();
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'tickets-token', target: at(TWO, serverId('tickets')) },
  });
  await settle(8);
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: '', target: at(TWO, serverId('tickets')) },
  })).resolves.toEqual({});
  await settle(8);
  // The target's own server, in the session the target names.
  expect(expired.mock.calls).toEqual([[DESK, serverId('tickets')]]);
  // The client that revoked already knows, so nothing is told.
  expect(expiredNotes(wire)).toEqual([]);
});

it('tells no backend of an untargeted revoke, and sends no auth/required', async () => {
  const expired = vi.fn<NonNullable<typeof backend.expired>>().mockResolvedValue(true);
  backend.expired = expired;
  const { client, wire } = await twoSessions();
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: 'both' },
  });
  await settle(8);
  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: DESK, token: '' },
  })).resolves.toEqual({});
  await settle(8);
  expect(expired).not.toHaveBeenCalled();
  expect(expiredNotes(wire)).toEqual([]);
});

/*
 * A targeted token running out is the server's own state, as the spec has it:
 * no `auth/required` notification for an MCP server, and the header that no
 * longer works is taken out of the CLI's set.
 * AHP 1.1.0 types/channels-session/state.ts, McpServerAuthRequiredState and McpAuthRequiredReason.Expired.
 */
it('says a targeted token ran out as its server\'s state, drops the header, and takes a new token after', async () => {
  const { client, wire, two } = await twoSessions();
  // The server the token reaches connects with it.
  sdk.mcp = [
    { name: 'desk', status: 'needs-auth' },
    { name: 'tickets', status: 'connected' },
    { name: 'keys', status: 'needs-auth' },
  ];
  vi.useFakeTimers();
  try {
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-short', expiresIn: 60, target: at(TWO, serverId('tickets')) },
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(header(two, 'tickets')).toBe('Bearer tickets-short');
    expect(await stateOf(client, TWO, 'tickets')).toEqual({ kind: 'ready' });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(wire.notes.filter((one) => one.method === 'auth/required')).toEqual([]);
    expect(header(two, 'tickets')).toBeUndefined();
    expect(await stateOf(client, TWO, 'tickets')).toMatchObject({ kind: 'authRequired', reason: 'expired', resource: { resource: DESK } });

    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-again', target: at(TWO, serverId('tickets')) },
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(header(two, 'tickets')).toBe('Bearer tickets-again');
    expect(await stateOf(client, TWO, 'tickets')).toEqual({ kind: 'ready' });
  }
  finally {
    vi.useRealTimers();
  }
});

/*
 * A backend that has the method and cannot answer for this token: a CLI that
 * is not running, or a server this session no longer holds. A client whose
 * token ran out must still be told, exactly as it is told for a backend with
 * no method at all — an expiry nothing is said about is a session that keeps
 * failing calls with no way to find out why.
 */
it('keeps auth/required when the backend answers false for an expiry it was told about', async () => {
  backend.expirySaysFalse = true;
  const { client, wire } = await twoSessions();
  vi.useFakeTimers();
  try {
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-short', expiresIn: 60, target: at(TWO, serverId('tickets')) },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    const expired = wire.notes.filter((one) => one.method === 'auth/required'
      && (one.params as { reason?: unknown }).reason === 'expired');
    expect(expired).toEqual([{
      method: 'auth/required',
      params: { channel: TWO, resource: { resource: DESK }, reason: 'expired' },
    }]);
  }
  finally {
    vi.useRealTimers();
  }
});

it('keeps auth/required on the session for a backend that cannot say an expiry as state', async () => {
  backend.withoutExpiry = true;
  const { client, wire } = await twoSessions();
  vi.useFakeTimers();
  try {
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-short', expiresIn: 60, target: at(TWO, serverId('tickets')) },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    const expired = wire.notes.filter((one) => one.method === 'auth/required'
      && (one.params as { reason?: unknown }).reason === 'expired');
    // On the session that server belongs to, which is where its requirement is drawn.
    expect(expired).toEqual([{
      method: 'auth/required',
      params: { channel: TWO, resource: { resource: DESK }, reason: 'expired' },
    }]);
  }
  finally {
    vi.useRealTimers();
  }
});


/*
 * A targeted renewal reaches its server while that server runs on the token it
 * renews: nothing in the session waits for the resource then, and the target
 * alone says where the token goes.
 */
it('applies a targeted renewal on arrival, to a server already signed in', async () => {
  const { client, two } = await twoSessions();
  // The server the first token reaches connects with it.
  sdk.mcp = [
    { name: 'desk', status: 'needs-auth' },
    { name: 'tickets', status: 'needs-auth' },
    { name: 'keys', status: 'connected' },
  ];
  await client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: 'keys-first', target: at(TWO, serverId('keys')) },
  });
  await settle(8);
  expect(header(two, 'keys')).toBe('Bearer keys-first');

  await expect(client.handle({
    method: 'authenticate',
    params: { channel: ROOT, resource: ANTHROPIC, token: 'keys-renewed', target: at(TWO, serverId('keys')) },
  })).resolves.toEqual({});
  await settle(8);
  expect(header(two, 'keys')).toBe('Bearer keys-renewed');
  expect(sdk.mcpReconnected).toEqual(['keys', 'keys']);
});

const expiredNotes = (wire: ReturnType<typeof peer>) => wire.notes.filter((one) => one.method === 'auth/required'
  && (one.params as { reason?: unknown }).reason === 'expired');

it('says nothing of a token renewed while its expiry is still being taken', async () => {
  let took: (taken: boolean) => void = () => {};
  let asked = 0;
  backend.expired = () => new Promise<boolean>((resolve) => { asked += 1; took = resolve; });
  const { client, wire } = await twoSessions();
  vi.useFakeTimers();
  try {
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-first', expiresIn: 60, target: at(TWO, serverId('tickets')) },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toBe(1);
    // The server has not answered yet when the client renews the same key.
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-renewed', target: at(TWO, serverId('tickets')) },
    });
    // The backend takes nothing, as a session without the server would, but
    // the key is back by the time it says so.
    took(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(expiredNotes(wire)).toEqual([]);
  }
  finally {
    vi.useRealTimers();
  }
});

it('logs a chat that cannot take an expiry, once, and tells its client', async () => {
  const said: string[] = [];
  backend.expired = async () => { throw new Error('the CLI is gone'); };
  const { client, wire } = await twoSessions(said);
  vi.useFakeTimers();
  try {
    await client.handle({
      method: 'authenticate',
      params: { channel: ROOT, resource: DESK, token: 'tickets-short', expiresIn: 60, target: at(TWO, serverId('tickets')) },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(expiredNotes(wire).map((one) => one.params)).toEqual([
      expect.objectContaining({ channel: TWO, resource: expect.objectContaining({ resource: DESK }), reason: 'expired' }),
    ]);
    expect(said.filter((line) => line.includes('could not take the expired token'))).toEqual([
      `${TWO}'s chat could not take the expired token for ${DESK}: the CLI is gone`,
    ]);
  }
  finally {
    vi.useRealTimers();
  }
});
