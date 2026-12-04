/*
 * A session in a machine whose profile sets `modelGateway` calls the gateway
 * with its chat's own token, minted by the SDK's table and answered through
 * the same `whose` the daemon wires: the call goes out with the provider's key,
 * is charged to the session's owner, and is refused once the token is dropped.
 * The token never shows in a line the gateway logs or in what it answers.
 */

import { WAIT_MS } from '../../../tools/wait.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  createHost, fileSessions, memoryPolicies, sessionTokens,
  type Agent, type ComputerPort, type Host, type ModelUse, type NestedStart, type Peer, type Policy, type Principal, type SessionTokens,
} from '@ahpd/sdk';
import { callerOf } from '../src/proxy/caller.js';
import {
  answerJson, fakeProvider, MARKER, memoryUsage, pause, people, send, serveProxy,
  type FakeProvider, type People, type Served,
} from './fixtures/proxy-harness.js';
import { clearFolder } from '../../../tools/holders.ts';

let folder: string;
let who: People;
const open: Served[] = [];
const fakes: FakeProvider[] = [];

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'ahpd-gateway-session-'));
  who = await people(folder);
});

const hosts: Host[] = [];

afterEach(async () => {
  for (const one of hosts.splice(0)) await one.close();
  for (const one of open.splice(0)) await one.close();
  for (const one of fakes.splice(0)) await one.close();
  clearFolder(folder);
});

const MESSAGES = '/v1/messages';

/** An Anthropic answer reporting usage. */
const ANSWER = { id: 'm', type: 'message', role: 'assistant', content: [], usage: { input_tokens: 100, output_tokens: 20 } };

/** The records a store holds once `count` arrived, or what it has by the clock. */
const settled = async (usage: { entries: unknown[] }, count: number): Promise<ModelUse[]> => {
  const until = Date.now() + WAIT_MS;
  while (usage.entries.length < count && Date.now() < until) await pause(10);
  await pause(20);
  return usage.entries as ModelUse[];
};

/** The gateway in front of one fake Anthropic, asking `tokens` whose a token is. */
const gateway = async (tokens: Pick<SessionTokens, 'whose'>, policies?: Policy[]) => {
  const remote = await fakeProvider(answerJson(200, ANSWER));
  fakes.push(remote);
  const usage = memoryUsage();
  const served = await serveProxy({
    users: who.users,
    proxy: { models: { 'anthropic/claude-sonnet-5-5': [{ provider: 'anthropic', id: 'claude-sonnet-5-5' }] } },
    providers: [{ id: 'anthropic', adapter: 'anthropic', endpoint: remote.endpoint, accepts: ['anthropic-messages'] }],
    usage: () => usage,
    whose: (token) => tokens.whose(token),
    ...(policies === undefined ? {} : { policies: await rows(policies), policiesCheck: true }),
  });
  open.push(served);
  return { served, remote, usage };
};

const call = (served: Served, token: string) => send(served.port, MESSAGES, {
  headers: { 'x-api-key': token, 'anthropic-version': '2023-06-01' },
  body: { model: 'anthropic/claude-sonnet-5-5', max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] },
});

it('takes a session\'s token for its own calls, with the provider\'s key, charged to the session\'s owner', async () => {
  const ana = await who.users.verify(who.ana);
  if (ana === undefined) throw new Error('ana is not verified');
  const tokens = sessionTokens();
  const mine = tokens.mint('ahp-chat:/a', () => ({ session: 'ahp-session:/a', owner: 'user:ana', principal: ana, scope: { team: 'backend', project: 'billing' } }));
  const theirs = tokens.mint('ahp-chat:/b', () => ({ session: 'ahp-session:/b', owner: 'user:bo' }));
  const { served, remote, usage } = await gateway(tokens);

  expect((await call(served, mine)).status).toBe(200);
  const [entry] = await settled(usage, 1);
  expect(entry).toMatchObject({ source: 'gateway', session: 'ahp-session:/a', chat: 'ahp-chat:/a', owner: 'user:ana', team: 'backend', project: 'billing' });
  // The provider was called with this host's key, never with the session's token.
  const sent = remote.received.at(-1);
  expect(sent?.headers['x-api-key']).toBe(MARKER);
  expect(JSON.stringify(sent)).not.toContain(mine);

  // Another session's token is that session's, and charges its own owner.
  expect((await call(served, theirs)).status).toBe(200);
  const [, second] = await settled(usage, 2);
  expect(second).toMatchObject({ session: 'ahp-session:/b', owner: 'user:bo' });
});

it('refuses the token once it is dropped, and once its session is removed, without saying it', async () => {
  const tokens = sessionTokens();
  const one = tokens.mint('ahp-chat:/a', () => ({ session: 'ahp-session:/a', owner: 'user:ana' }));
  const two = tokens.mint('ahp-chat:/b', () => ({ session: 'ahp-session:/b', owner: 'user:ana' }));
  const { served } = await gateway(tokens);
  expect((await call(served, one)).status).toBe(200);

  tokens.drop('ahp-chat:/a', one);
  const refused = await call(served, one);
  expect(refused.status).toBe(401);
  expect(refused.text).not.toContain(one);

  tokens.dropSession('ahp-session:/b');
  const gone = await call(served, two);
  expect(gone.status).toBe(401);
  expect(gone.text).not.toContain(two);
  for (const line of served.log) {
    expect(line).not.toContain(one);
    expect(line).not.toContain(two);
  }
});

it('opens nothing but the gateway: a door without whose takes the token for nobody', async () => {
  const tokens = sessionTokens();
  const token = tokens.mint('ahp-chat:/a', () => ({ session: 'ahp-session:/a', owner: 'user:ana' }));
  const request = new Request('http://127.0.0.1/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  // `/mcp` and the API are checked with the directory alone, as `mcpHandler` builds its caller.
  const answer = await callerOf(request, { users: who.users }, 'mcp:call', { scoped: false });
  expect('refusal' in answer && answer.refusal.status).toBe(401);
  expect(JSON.stringify(answer)).not.toContain(token);
  // The gateway's own check, with `whose`, is the one that knows it.
  const known = await callerOf(request, { users: who.users, whose: (presented) => tokens.whose(presented) }, 'gateway:call');
  expect('caller' in known && known.caller.kind).toBe('session');
});

/*
 * A session in a gateway machine that resumes after a restart, before its
 * owner connects again: the process has met nobody, so the token's holder is
 * read from the users file, and an owner the file no longer names gets no
 * token at all. Two hosts over one session store stand for the daemon before
 * and after the restart.
 */

/** A store holding these policy rows. */
const rows = async (given: Policy[]) => {
  const store = memoryPolicies();
  for (const one of given) await store.put(one);
  return store;
};

const DENY_SONNET: Policy = { id: 'no-sonnet', scope: 'all', kind: 'model', effect: 'deny', match: { model: ['anthropic/claude-sonnet-5-5'] } };

/** An agent whose key and base URL are marked for the gateway. */
const keyed: Agent = {
  provider: 'keyed',
  displayName: 'Keyed',
  schema: () => ({ properties: {} }),
  defaults: () => ({}),
  machine: () => ({
    key: { name: 'ANTHROPIC_API_KEY', gateway: 'key' },
    url: { name: 'ANTHROPIC_BASE_URL', gateway: 'url' },
  }),
  create: () => { throw new Error('the backend must not be started on this host'); },
};

const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });

/** A host over the store, whose one machine `box` reaches its models through the gateway. */
const daemon = (store: string, asked: NestedStart[], lines: string[]): Host => {
  const computers: ComputerPort = {
    how: async () => ({ command: 'true', args: [] }),
    remote: (id: string) => id === 'box',
    modelGateway: async (id: string) => id === 'box',
    nested: async (_id, start) => {
      asked.push(start);
      return { command: process.execPath, args: ['-e', 'process.stdin.resume()'] };
    },
  };
  const host = createHost({
    path: folder,
    agents: [keyed],
    agentPlugins: { keyed: '@ahpd/agent-cofold' },
    users: who.users,
    sessions: fileSessions({ dir: store }),
    computers,
    modelGatewayAt: () => 'http://127.0.0.1:37537',
    onEvent: (line: string) => { lines.push(line); },
  });
  hosts.push(host);
  return host;
};

/** Wait by the clock for something a host does on its own time. */
const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    if (check()) return;
    await pause(10);
  }
  throw new Error(`still waiting after ${String(WAIT_MS)} ms`);
};

/** A session on `computer://box` made by `person` on one host, then that host stopped. */
const before = async (store: string, person: Principal): Promise<void> => {
  const asked: NestedStart[] = [];
  const host = daemon(store, asked, []);
  const client = host.accept(peer(), person);
  await client.handle({ method: 'initialize', params: { clientId: 'window', protocolVersions: ['0.9.0'] } });
  await client.handle({ method: 'createSession', params: { channel: 'ahp-session:/kept', provider: 'keyed', config: { computer: 'computer://box' } } });
  await until(() => asked.length === 1);
  await host.close();
  hosts.splice(hosts.indexOf(host), 1);
};

/** The same session opened after the restart by the host's own connection, before its owner is back. */
const after = async (store: string) => {
  const asked: NestedStart[] = [];
  const lines: string[] = [];
  const seen: { method: string; params: Record<string, any> }[] = [];
  const host = daemon(store, asked, lines);
  const root = host.accept({ ...peer(), notify: (method: string, params: unknown) => { seen.push({ method, params: params as Record<string, any> }); } }, undefined, true);
  await root.handle({ method: 'initialize', params: { clientId: 'root', protocolVersions: ['0.9.0'] } });
  const snapshot = await root.handle({ method: 'subscribe', params: { channel: 'ahp-session:/kept' } }) as { snapshot?: { state?: { defaultChat?: string } } };
  // A stored session starts its backend at its next turn.
  const chat = snapshot.snapshot?.state?.defaultChat ?? '';
  await root.handle({ method: 'subscribe', params: { channel: chat } });
  await root.handle({
    method: 'dispatchAction',
    params: {
      channel: chat, clientSeq: 1,
      action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: 'hi' } },
    },
  });
  return { host, asked, lines, seen, snapshot };
};

it('holds a resumed session\'s token to its owner from the users file, so a policy that refuses the model refuses the call', async () => {
  const store = join(folder, 'sessions');
  const ana = await who.users.verify(who.ana);
  if (ana === undefined) throw new Error('ana is not verified');
  await before(store, ana);

  const { host, asked } = await after(store);
  await until(() => asked.length === 1);
  const token = asked[0]?.gateway?.token ?? '';
  expect(token).not.toBe('');
  const holder = host.whose(token);
  expect(holder).toMatchObject({ session: 'ahp-session:/kept', owner: 'user:ana' });
  expect(holder?.principal?.id).toBe('ana');

  const { served, remote } = await gateway(host, [DENY_SONNET]);
  const refused = await call(served, token);
  expect(refused.status).toBe(403);
  expect(refused.text).toContain('no-sonnet');
  expect(remote.received).toEqual([]);
});

it('gives a resumed session whose owner the users file no longer names no token, and refuses its start', async () => {
  const store = join(folder, 'sessions');
  await who.users.add('kim', ['member'], { memberships: ['backend:billing'], primary: 'backend:billing' });
  const kim = await who.users.verify(await who.users.mint('kim'));
  if (kim === undefined) throw new Error('kim is not verified');
  await before(store, kim);
  await who.users.remove('kim');

  const { asked, lines, seen, snapshot } = await after(store);
  const said = (): string => `${JSON.stringify(seen)} ${JSON.stringify(snapshot)}`;
  await until(() => said().includes('is not in this host\'s users file'));
  expect(said()).toContain('computer://box reaches its models through this host\'s model gateway, and the session\'s owner user:kim is not in this host\'s users file, so the session gets no model gateway token');
  expect(asked).toEqual([]);
  expect(lines.some((line) => line.includes('deny') && line.includes('owner-not-in-users-file') && line.includes('user:kim'))).toBe(true);
});
