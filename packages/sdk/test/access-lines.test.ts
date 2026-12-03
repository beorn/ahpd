import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { clearFolder } from '../../../tools/holders.ts';
import { echo } from '../../../examples/echo/agent.js';
import { fileUsers } from '../src/access/users.js';
import { createHost, ROOT } from '../src/host.js';
import { fileResources, uriOf } from '../src/resources/resources.js';
import { actorOf, formatAccessLine, formatTurnLine, parseAccessLine } from '../src/host/accesslines.js';
import type { LogLevel } from '../src/log.js';
import type { HostOptions } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { BoundTool, Agent, Start } from '../src/types/agent.js';
import type { Users } from '../src/types/users.js';

/*
 * Each access decision is one line in the host log, with the actor who asked.
 *
 * The fixture is file-access's: a person's folder beside one they do not reach,
 * and the host's `onEvent` is the log the lines land in.
 */

let base: string;
let root: string;
let outside: string;
let users: Users;
let token: string;
let lines: { message: string; level: LogLevel | undefined }[];
const made: ReturnType<typeof createHost>[] = [];

beforeEach(async () => {
  lines = [];
  base = mkdtempSync(join(tmpdir(), 'ahpd-access-lines-'));
  root = join(base, 'app');
  outside = join(base, 'elsewhere');
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(join(root, 'a.txt'), 'inside');
  writeFileSync(join(outside, 'secret.txt'), 'outside-body');
  users = fileUsers({ path: join(base, 'users.json'), paths: [root] });
  await users.add('ana', ['member']);
  await users.add('bo', ['member']);
  token = await users.mint('ana');
});

afterEach(async () => {
  for (const one of made.splice(0)) await one.close();
  clearFolder(base);
});

const peer = (): Peer => ({ send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} });

const hosting = (extra: Partial<HostOptions> = {}) => {
  const one = createHost({
    path: root,
    agents: [{ ...echo({ path: root, pace: 0 }), provider: 'base', displayName: 'Base' }],
    resources: fileResources(),
    users,
    onEvent: (message, level) => { lines.push({ message, level }); },
    ...extra,
  });
  made.push(one);
  return one;
};

type Client = ReturnType<ReturnType<typeof hosting>['accept']>;

const signedIn = async (extra: Partial<HostOptions> = {}, secret = token): Promise<Client> => {
  const client = hosting(extra).accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: String(users.resource['resource'] ?? ''), token: secret } });
  return client;
};

const call = async (client: Client, method: string, params: Record<string, unknown>): Promise<{ result?: unknown; code?: number }> =>
  client.handle({ method, params }).then((result) => ({ result }), (error: { code: number }) => error);

/** The access lines the host wrote, parsed, with the level each was written at. */
const decisions = () => lines.flatMap((one) => {
  const read = parseAccessLine(one.message);
  return read?.ok === true ? [{ ...read.record, said: one.level }] : [];
});

it('writes one deny line for a refused resourceRead, with the person, the path and the rule', async () => {
  const client = await signedIn();
  const refused = await call(client, 'resourceRead', { channel: ROOT, uri: uriOf(join(outside, 'secret.txt')) });
  expect(refused).toMatchObject({ code: -32009 });
  const denied = decisions().filter((one) => one.decision === 'deny');
  expect(denied).toHaveLength(1);
  expect(denied[0]).toMatchObject({
    said: 'warn',
    fields: {
      actor: 'ana', principal: 'ana', 'principal-proof': 'proven:ahpd-auth', member: 'absent', 'member-proof': 'absent',
      action: 'file:get', resource: expect.stringContaining('secret.txt'), rule: 'folders', reason: 'outside-folders',
    },
  });
});

it('writes one deny line for a refused subscribe to a session of somebody else', async () => {
  const ana = await signedIn();
  await call(ana, 'createSession', { channel: 'base:/mine', provider: 'base' });
  const bo = await signedIn({}, await users.mint('bo'));
  lines.length = 0;
  expect(await call(bo, 'subscribe', { channel: 'base:/mine' })).toMatchObject({ code: -32009 });
  const denied = decisions().filter((one) => one.decision === 'deny');
  expect(denied).toHaveLength(1);
  expect(denied[0]?.fields).toMatchObject({ actor: 'bo', action: 'session:others', method: 'subscribe', reason: 'not-owner', 'owner-kind': expect.any(String) });
});

it('writes one deny line for a tool path outside the folders, and one for a relative path', async () => {
  const host = hosting({
    tools: [{
      definition: { name: 'reads_path', description: 'reads', inputSchema: { type: 'object' as const, properties: { where: { type: 'string' } } } },
      sessionless: true,
      paths: ['where'],
      run: () => 'read',
    }],
  });
  const principal = await users.verify(token);
  const bound = host.sessionlessTools(principal === undefined ? {} : { principal }).find((one) => one.definition.name === 'reads_path') as BoundTool;
  await expect(Promise.resolve(bound.run?.({ where: join(outside, 'secret.txt') }))).rejects.toThrow('outside the folders');
  await expect(Promise.resolve(bound.run?.({ where: 'a.txt' }))).rejects.toThrow('absolute');
  const denied = decisions().filter((one) => one.decision === 'deny');
  expect(denied.map((one) => one.fields['reason'])).toEqual(['outside-folders', 'relative-path']);
  expect(denied[0]?.fields).toMatchObject({ actor: 'ana', tool: 'reads_path', action: 'folder', rule: 'folders' });
  expect(denied[1]?.fields).toMatchObject({ actor: 'ana', tool: 'reads_path', input: 'where' });
  // A call that reaches its folder writes nothing.
  lines.length = 0;
  await Promise.resolve(bound.run?.({ where: join(root, 'a.txt') }));
  expect(decisions()).toEqual([]);
});

it('writes one allow line, at info, for a write that is let through', async () => {
  const client = await signedIn();
  const uri = uriOf(join(root, 'new.txt'));
  expect(await call(client, 'resourceWrite', { channel: ROOT, uri, data: 'x', encoding: 'utf-8' })).toHaveProperty('result');
  const allowed = decisions().filter((one) => one.decision === 'allow');
  expect(allowed).toHaveLength(1);
  expect(allowed[0]).toMatchObject({ said: 'info', fields: { actor: 'ana', action: 'file:put', method: 'resourceWrite', resource: uri, rule: 'folders' } });
});

it('writes a line for a refused grant', async () => {
  const bare = fileUsers({ path: join(base, 'bare.json'), paths: [root] });
  await bare.add('cy', []);
  const secret = await bare.mint('cy');
  const client = hosting({ users: bare }).accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: String(bare.resource['resource'] ?? ''), token: secret } });
  expect(await call(client, 'resourceRead', { channel: ROOT, uri: uriOf(join(root, 'a.txt')) })).toMatchObject({ code: -32009 });
  const denied = decisions().filter((one) => one.decision === 'deny');
  expect(denied).toHaveLength(1);
  expect(denied[0]?.fields).toMatchObject({ actor: 'cy', action: 'file:get', reason: 'no-grant' });
});

it('holds no token and no secret in any line', async () => {
  const client = await signedIn();
  await call(client, 'resourceRead', { channel: ROOT, uri: uriOf(join(outside, 'secret.txt')) });
  await call(client, 'resourceWrite', { channel: ROOT, uri: uriOf(join(root, 'b.txt')), data: 'BODY-OF-THE-FILE', encoding: 'utf-8' });
  const written = lines.map((one) => one.message).filter((one) => one.startsWith('access '));
  expect(written.length).toBeGreaterThan(1);
  for (const one of written) {
    expect(one).not.toContain(token);
    expect(one).not.toContain('BODY-OF-THE-FILE');
    expect(one).not.toContain('outside-body');
  }
});

it('writes one turn line for a turn that starts, with its actor, and it is not an access line', async () => {
  const base2 = echo({ path: root, pace: 0 });
  const seen: Start[] = [];
  const agent: Agent = { ...base2, provider: 'base', displayName: 'Base', create: (start: Start) => { seen.push(start); return base2.create(start); } };
  const client = await signedIn({ agents: [agent] });
  await call(client, 'createSession', { channel: 'base:/turned', provider: 'base' });
  const opened = await call(client, 'subscribe', { channel: 'base:/turned' }) as { result: { snapshot: { state: { defaultChat: string } } } };
  const chat = opened.result.snapshot.state.defaultChat;
  await call(client, 'subscribe', { channel: chat });
  await call(client, 'dispatchAction', {
    channel: chat, clientSeq: 1,
    action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' } } },
  });
  const turns = lines.map((one) => one.message).filter((one) => one.startsWith('turn '));
  expect(turns).toHaveLength(1);
  expect(turns[0]).toContain('turn=t1');
  expect(turns[0]).toContain('actor=ana');
  expect(turns[0]).toContain('principal-proof=proven:ahpd-auth');
  expect(decisions()).toEqual([]);
});

it('round-trips a value with a space, and reads what beorn\'s writers wrote', () => {
  const line = formatAccessLine('deny', { actor: 'ana', resource: '/a b/"c"', reason: undefined, rule: 'folders' });
  expect(line).toBe('access deny actor=ana resource="/a b/\\"c\\"" rule=folders');
  expect(parseAccessLine(`2026-12-02 10:00:00.000 [warning] ${line}`)).toMatchObject({
    ok: true, record: { decision: 'deny', level: 'warning', fields: { actor: 'ana', resource: '/a b/"c"', rule: 'folders' } },
  });
  // An older line with an unquoted space folds back into its field.
  expect(parseAccessLine('access deny actor=ana resource=/a b rule=x')).toMatchObject({ ok: true, record: { fields: { resource: '/a b', rule: 'x' } } });
  expect(parseAccessLine('access deny nonsense')).toMatchObject({ ok: false });
  expect(parseAccessLine('something else')).toBeUndefined();
  expect(formatTurnLine(actorOf('root', { kind: 'agent-instance' }), { turn: 't' })).toContain('principal=absent');
});
