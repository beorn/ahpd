import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentsChannel } from '../src/agents/channel.js';
import { linkAt } from '../src/agents/links.js';
import { invokeOperation } from '../src/kinds/operations.js';
import { createHost } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { memoryRecords } from '../src/resources/records.js';
import { servedRecords } from '../src/resources/recordschannel.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, AgentVerifyRead } from '../src/types/agent.js';
import type { AgentView, ServedEngine } from '../src/types/agents.js';
import type { HostOptions, Users } from '../src/types/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * An agent whose program says its account waits on Google's verification.
 *
 * The verifier is a stand-in each case sets: what it says is pending, and what
 * a read of it answers. No case runs `agy`. The host is in this process, over a
 * real users file, so the grants are the ones the daemon checks.
 */

const URI = 'x-ahpd-agents://';
const ROOT = 'ahp-root://';
/** The shape of agy's verification link, with made-up values. */
const LINK = 'https://accounts.google.com/v3/signin/continue?plt=FAKEplt0123456789&continue=https%3A%2F%2Fdevelopers.google.com%2Fgemini-code-assist%2Fauth%2Fauth_success_gemini&flowName=GlifWebSignIn&authuser=0';
const SENTENCE = 'Mine cannot answer until Google verifies the account it signs in with.';

type Bag = Record<string, any>;

let home: string;
let usersFile: string;
/** What the verifier says is pending, and what its next read answers. */
let pending: string | undefined;
let answer: AgentVerifyRead;
let reads = 0;
/** The listener the host handed the agent's `probeChanged`, once it asked. */
let changed: (() => void) | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-verify-'));
  usersFile = join(home, 'users.json');
  writeFileSync(usersFile, JSON.stringify({
    roles: {
      reader: ['agent:list', 'session:create', 'session:write'],
      maker: ['agent:list', 'agent:put', 'agent:remove', 'session:create', 'session:write'],
      admin: ['agent:list', 'agent:put', 'agent:remove', 'agent:host', 'config:change'],
      root: ['*:*'],
    },
    users: [
      { id: 'ri', roles: ['reader'] },
      { id: 'cy', roles: ['maker'] },
      { id: 'ad', roles: ['admin'] },
      { id: 'su', roles: ['root'] },
    ],
  }));
  pending = SENTENCE;
  answer = { link: LINK, verified: false };
  reads = 0;
  changed = undefined;
});
afterEach(() => { clearFolder(home); });

const engine = (): ServedEngine => ({
  name: 'checker',
  title: 'Checker',
  description: 'Answers what it is told.',
  schema: { type: 'object', properties: { target: { type: 'string' } } },
  by: 'test',
  open: (record: AgentView): Agent => ({
    ...echo({ path: home, pace: 0 }),
    provider: record.id,
    displayName: record.name,
    probe: async () => ({ models: [], customizations: [], commands: [] }),
    probeChanged: (onChange) => { changed = onChange; return () => { changed = undefined; }; },
    verifier: () => ({
      pending,
      read: async () => {
        reads += 1;
        if (answer.verified) pending = undefined;
        return answer;
      },
    }),
  }),
});

/** Every line written to the console, stdout or stderr, and every problem the channel said. */
let logged: string[] = [];

async function served() {
  logged = [];
  const keep = (...said: unknown[]): boolean => { logged.push(said.map(String).join(' ')); return true; };
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation(keep);
  vi.spyOn(process.stdout, 'write').mockImplementation(keep as never);
  vi.spyOn(process.stderr, 'write').mockImplementation(keep as never);
  const probedAgain: string[] = [];
  const collection = await memoryRecords().collection('agents', { format: 'json' });
  const engines = { checker: engine() };
  const users = fileUsers({ path: usersFile });
  let host: ReturnType<typeof createHost> | undefined;
  let wire: ReturnType<typeof servedRecords>;
  const hostOptions = (agents: Agent[]): HostOptions => ({
    path: home, agents, channels: wire.channels, methods: wire.methods, users, agentOwners: () => lists.owners(),
  });
  const lists = agentsChannel({
    collection,
    engines: () => engines,
    vault: () => undefined,
    check: () => {},
    refold: async (agents) => {
      if (host === undefined) throw new Error('no host yet');
      const refused = host.replace(hostOptions(agents));
      if (refused !== undefined) throw new Error(refused);
      return new Set(agents.map((one) => one.provider));
    },
    endSessionsOf: async (id) => { await host?.endSessionsOf(id); },
    probeAgain: (id) => { probedAgain.push(id); host?.probeAgain(id); },
    onProblem: (line) => { logged.push(line); },
  });
  wire = servedRecords('ahpd', [lists.channel], {
    ...lists.methods,
    'x-ahpd/invokeOperation': invokeOperation({ channels: () => ({ [URI]: lists.operations }), check: () => {}, onProblem: (line) => { logged.push(line); } }),
  });
  host = createHost(hostOptions([]));
  await lists.openAll();
  return {
    host, users, probedAgain,
    close: async () => { await host?.close(); vi.restoreAllMocks(); },
  };
}

/** A client signed in as `id`, whose notifications are kept whole. */
const as = async (host: ReturnType<typeof createHost>, users: Users, id: string) => {
  const token = await users.mint(id);
  const heard: string[] = [];
  const client = host.accept({
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: (method, params) => { heard.push(JSON.stringify({ method, params })); },
  });
  await client.handle({ method: 'initialize', params: { clientId: id, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: users.resource.resource, token } });
  const call = async (method: string, params: Bag): Promise<Bag> => client.handle({ method, params }).then(
    (result) => ({ result: result as Bag }),
    (error: { code: number; message: string }) => ({ code: error.code, message: error.message }),
  );
  const snapshot = async (): Promise<Bag> => ((await call('subscribe', { channel: URI }))['result'] as Bag)['snapshot'].state;
  const rows = async (): Promise<Record<string, Bag>> =>
    Object.fromEntries(((await snapshot())['records'] as { id: string; record: Bag }[]).map((one) => [one.id, one.record]));
  const verify = (via: 'operation' | 'command' = 'operation') => (via === 'operation'
    ? call('x-ahpd/invokeOperation', { channel: URI, operationId: 'verify', target: { id: 'mine' } })
    : call('x-ahpd/agents/verify', { id: 'mine' }));
  return { call, snapshot, rows, verify, heard };
};

const until = async (check: () => boolean | Promise<boolean>, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => { setTimeout(done, 10); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

const put = { id: 'mine', engine: 'checker', owner: 'host', name: 'Mine', config: { target: 'a' } };

describe('a verification shows on the agent\'s row', () => {
  it('raises the verify alert, naming the operation, and no reader\'s row holds the link', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    for (const id of ['ri', 'cy', 'ad', 'su']) {
      const one = await as(host, users, id);
      const state = await one.snapshot();
      const row = (state['records'] as { id: string; record: Bag }[]).find((each) => each.id === 'mine')?.record;
      expect(row?.['alerts']).toEqual([expect.objectContaining({ level: 'warning', ref: 'verify', operation: 'verify', text: SENTENCE })]);
      expect(row?.['operations']).toContain('verify');
      // The link is in no row, no snapshot and no notification, for any reader.
      expect(JSON.stringify(state)).not.toContain('accounts.google.com');
      expect(one.heard.join('\n')).not.toContain('accounts.google.com');
    }
    const listed = Object.fromEntries(((await ad.snapshot())['operations'] as Bag[]).map((one) => [one['id'], one]));
    expect(listed['verify']).toMatchObject({ label: 'Open verification page', grant: 'config:change' });
    expect(listed['verify']?.['confirmation']).toBeUndefined();
    await close();
  });

  it('refuses verify to a caller without config:change, who gets no link and runs no read', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    for (const id of ['ri', 'cy']) {
      const one = await as(host, users, id);
      const viaOperation = await one.verify();
      const viaCommand = await one.verify('command');
      expect(viaOperation).toMatchObject({ code: -32009 });
      expect(viaCommand).toMatchObject({ code: -32009 });
      expect(JSON.stringify([viaOperation, viaCommand])).not.toContain('accounts.google.com');
    }
    expect(reads).toBe(0);
    await close();
  });

  it('answers the link to config:change, and to *:*, read again each time', async () => {
    const { host, users, probedAgain, close } = await served();
    const ad = await as(host, users, 'ad');
    const su = await as(host, users, 'su');
    await ad.call('x-ahpd/agents/put', put);
    expect(await ad.verify()).toMatchObject({ result: { verified: false, link: LINK, row: { id: 'mine' } } });
    expect(await su.verify('command')).toMatchObject({ result: { verified: false, link: LINK } });
    expect(reads).toBe(2);
    // The answer is the caller's; the row still holds no link.
    expect(JSON.stringify(await ad.rows())).not.toContain('accounts.google.com');
    expect(probedAgain).toEqual([]);
    await close();
  });

  it('drops the alert and probes the agent again once a read says it is verified', async () => {
    const { host, users, probedAgain, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    answer = { verified: true };
    const said = await ad.verify();
    expect(said).toMatchObject({ result: { verified: true } });
    expect(said['result']?.['link']).toBeUndefined();
    const row = (await ad.rows())['mine'];
    expect(row?.['alerts']).toBeUndefined();
    expect(row?.['operations']).not.toContain('verify');
    expect(probedAgain).toEqual(['mine']);
    await close();
  });

  it('answers no link for a read that found none, and keeps the alert', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    answer = { verified: false };
    const said = await ad.verify();
    expect(said).toMatchObject({ result: { verified: false } });
    expect(said['result']?.['link']).toBeUndefined();
    expect((await ad.rows())['mine']?.['alerts']).toEqual([expect.objectContaining({ ref: 'verify' })]);
    await close();
  });

  it('sends the row again when the agent says its verification moved, with no read of the reader\'s own', async () => {
    pending = undefined;
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    expect((await ad.rows())['mine']?.['alerts']).toBeUndefined();
    await until(() => changed !== undefined);
    const before = ad.heard.length;
    pending = SENTENCE;
    changed?.();
    await until(() => ad.heard.slice(before).some((one) => one.includes('"ref":"verify"')));
    await close();
  });

  it('writes the link in no log line or problem line', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    await ad.verify();
    await ad.verify('command');
    answer = { verified: true };
    await ad.verify();
    expect(logged.join('\n')).not.toContain('accounts.google.com');
    await close();
  });
});

describe('the link rule', () => {
  it('takes the first https link at a named host, whole, and nothing else', () => {
    const hosts = ['accounts.google.com'];
    expect(linkAt(`Please verify your account in your browser to continue:\n${LINK}\n`, hosts)).toBe(LINK);
    expect(linkAt('see https://evil.example/x then https://accounts.google.com/v3/signin/continue?plt=a.', hosts)).toBe('https://accounts.google.com/v3/signin/continue?plt=a');
    for (const bad of [
      'http://accounts.google.com/v3/signin/continue?plt=a',
      'https://evil.example/v3/signin/continue?plt=a',
      'https://someone@accounts.google.com/v3/signin/continue',
      'https://accounts.google.com:8443/v3/signin/continue',
      'https://accounts.google.com.evil.example/v3/signin/continue',
      'https://evil-accounts.google.com/v3/signin/continue',
    ]) expect(linkAt(bad, hosts)).toBeUndefined();
    expect(linkAt(LINK, hosts, ['FAKEplt0123456789'])).toBeUndefined();
  });
});
