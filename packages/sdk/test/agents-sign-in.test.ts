import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentsChannel } from '../src/agents/channel.js';
import { invokeOperation } from '../src/kinds/operations.js';
import { createHost } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { memoryRecords } from '../src/resources/records.js';
import { servedRecords } from '../src/resources/recordschannel.js';
import { shellTerminals } from '../src/machines/terminals.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, AgentLogin, AgentSignInState, AgentVerifyRead } from '../src/types/agent.js';
import type { AgentView, ServedEngine } from '../src/types/agents.js';
import type { HostOptions, Users } from '../src/types/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * An agent record whose row names a sign-in says where its sign-in stands.
 *
 * The agent is a stand-in: its sign-in state, its verification and what a
 * read of it answers are what each case sets, as agent-acp keeps them for a
 * program. The sign-in program is a script that prints the shape `agy acp
 * --login` prints and exits 0 for the right code. No case runs `agy`. The
 * host is in this process, over a real users file, with a real shell on pipes.
 */

const URI = 'x-ahpd-agents://';
const ROOT = 'ahp-root://';
const LINK = 'https://accounts.google.com/o/oauth2/auth?client_id=fake&state=s1';
const CODE = '4/0AbFakeCode-2026';
const SENTENCE = 'Mine cannot answer until the account it signs in as is verified.';

type Bag = Record<string, any>;

let home: string;
let usersFile: string;
/** The sign-in the agent's row names, or nothing. */
let login: AgentLogin | undefined;
/** Where the agent says its sign-in stands, what its verifier says, and what a read answers. */
let state: AgentSignInState | undefined;
let pending: string | undefined;
let answer: AgentVerifyRead;
/** Whether the agent answers a verifier at all. */
let verifies = true;
/** The listener the channel handed the agent's `probeChanged`, once it asked. */
let changed: (() => void) | undefined;

/** A program that prints `agy acp --login`'s shape, reads one line, and exits 0 when it is `CODE`. */
function program(): string {
  const file = join(home, 'fake-login');
  writeFileSync(file, [
    '#!/bin/sh',
    'echo "Open this link in a browser to log in with Google:"',
    `printf '    %s\\n' '${LINK}'`,
    'echo "Then paste the authorization code, or the full URL of the page you land on, and press Enter:"',
    'read code',
    `[ "$code" = '${CODE}' ] && { echo "Signed in."; exit 0; }`,
    'echo "Error: the code was refused"',
    'exit 4',
    '',
  ].join('\n'));
  chmodSync(file, 0o755);
  return file;
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-sign-in-'));
  usersFile = join(home, 'users.json');
  writeFileSync(usersFile, JSON.stringify({
    roles: { admin: ['agent:list', 'agent:put', 'agent:remove', 'agent:host', 'config:change', 'terminal:*'] },
    users: [{ id: 'ad', roles: ['admin'] }],
  }));
  login = { program: program(), args: ['acp', '--login'], link: { hosts: ['accounts.google.com'] }, code: true };
  state = undefined;
  pending = undefined;
  answer = { verified: false, link: 'https://accounts.google.com/v3/signin/continue?plt=FAKE' };
  verifies = true;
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
    loginer: () => login,
    verifier: () => (verifies
      ? {
        pending,
        read: async () => {
          if (answer.verified) {
            pending = undefined;
            state = 'ready';
          }
          return answer;
        },
      }
      : undefined),
    signIn: () => ({ state, note: (next) => { state = next; } }),
  }),
});

async function served() {
  const keep = (): boolean => true;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation(keep);
  const collection = await memoryRecords().collection('agents', { format: 'json' });
  const engines = { checker: engine() };
  const users = fileUsers({ path: usersFile });
  // One store for every fold: the host refuses a fold that hands it another.
  const terminals = shellTerminals();
  let host: ReturnType<typeof createHost> | undefined;
  let wire: ReturnType<typeof servedRecords>;
  const hostOptions = (agents: Agent[]): HostOptions => ({
    path: home, agents, channels: wire.channels, methods: wire.methods, users, agentOwners: () => lists.owners(), terminals,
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
    probeAgain: (id) => { host?.probeAgain(id); },
    terminal: (asked) => host?.ownedTerminal(asked),
    progress: (owner, frame) => { host?.progress(owner, frame); },
  });
  wire = servedRecords('ahpd', [lists.channel], {
    ...lists.methods,
    'x-ahpd/invokeOperation': invokeOperation({ channels: () => ({ [URI]: lists.operations }), check: () => {} }),
  });
  host = createHost(hostOptions([]));
  await lists.openAll();
  return { host, users, close: async () => { await host?.close(); vi.restoreAllMocks(); } };
}

/** A client signed in as `id`, whose notifications are kept whole. */
const as = async (host: ReturnType<typeof createHost>, users: Users, id: string) => {
  const token = await users.mint(id);
  const heard: string[] = [];
  const frames: Bag[] = [];
  const client = host.accept({
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: (method, params) => {
      heard.push(JSON.stringify({ method, params }));
      if (method === 'root/progress') frames.push(params as Bag);
    },
  });
  await client.handle({ method: 'initialize', params: { clientId: id, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: users.resource.resource, token } });
  const call = async (method: string, params: Bag): Promise<Bag> => client.handle({ method, params }).then(
    (result) => ({ result: result as Bag }),
    (error: { code: number; message: string }) => ({ code: error.code, message: error.message }),
  );
  const row = async (): Promise<Bag | undefined> => {
    const answered = await call('subscribe', { channel: URI });
    const records = (answered['result'] as Bag)['snapshot'].state.records as { id: string; record: Bag }[];
    return records.find((one) => one.id === 'mine')?.record;
  };
  const logIn = () => call('x-ahpd/invokeOperation', { channel: URI, operationId: 'login', target: { id: 'mine' } });
  const sendCode = (code: string) => call('x-ahpd/invokeOperation', { channel: URI, operationId: 'loginCode', target: { id: 'mine' }, input: { code } });
  const verify = () => call('x-ahpd/invokeOperation', { channel: URI, operationId: 'verify', target: { id: 'mine' } });
  return { call, row, logIn, sendCode, verify, heard, frames };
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

/** Sign in with `code`, and wait for the sign-in's last frame. */
const signIn = async (ad: Awaited<ReturnType<typeof as>>, code: string): Promise<void> => {
  const started = await ad.logIn();
  const token = String(started['result']?.['progressToken']);
  expect(started['result']).toMatchObject({ link: LINK, code: true });
  await ad.sendCode(code);
  await until(() => ad.frames.some((one) => one['progressToken'] === token && one['total'] !== undefined));
};

// POSIX only: the sign-in program is a `/bin/sh` script.
describe.skipIf(!posix)('an agent row says its sign-in state', () => {
  it('carries no signIn while nothing is known, and offers login', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const row = await ad.row();
    expect(row).toBeDefined();
    expect('signIn' in (row ?? {})).toBe(false);
    expect(row?.['operations']).toContain('login');
    expect(row?.['operations']).not.toContain('verify');
    await close();
  });

  it('says ready once a sign-in ends well, keeps login, and adds no other key', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const before = Object.keys((await ad.row()) ?? {});
    await signIn(ad, CODE);
    await until(async () => (await ad.row())?.['signIn'] === 'ready');
    const row = await ad.row();
    expect(row?.['operations']).toContain('login');
    expect(row?.['operations']).not.toContain('verify');
    expect(Object.keys(row ?? {}).sort()).toEqual([...before, 'signIn'].sort());
    await close();
  });

  it('says required once a sign-in fails, beside the login alert, and keeps login', async () => {
    state = 'ready';
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    expect((await ad.row())?.['signIn']).toBe('ready');
    await signIn(ad, 'not-the-code');
    await until(async () => (await ad.row())?.['signIn'] === 'required');
    const row = await ad.row();
    expect(row?.['alerts']).toEqual([expect.objectContaining({ ref: 'login' })]);
    expect(row?.['operations']).toContain('login');
    await close();
  });

  it('says verify and offers verify while the account waits, and ready with no verify once it is verified', async () => {
    state = 'verify';
    pending = SENTENCE;
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    let row = await ad.row();
    expect(row?.['signIn']).toBe('verify');
    expect(row?.['operations']).toEqual(expect.arrayContaining(['login', 'verify']));
    expect(row?.['alerts']).toEqual([expect.objectContaining({ ref: 'verify', operation: 'verify' })]);
    answer = { verified: true };
    expect(await ad.verify()).toMatchObject({ result: { verified: true } });
    row = await ad.row();
    expect(row?.['signIn']).toBe('ready');
    expect(row?.['operations']).toContain('login');
    expect(row?.['operations']).not.toContain('verify');
    await close();
  });

  it('takes signIn from the verify alert when the agent\'s own state lags behind it, so signIn and verify agree', async () => {
    // The agent's verifier and its state disagree for a moment: the row's signIn is the alert's, and so is the operation.
    state = 'required';
    pending = SENTENCE;
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const row = await ad.row();
    expect(row?.['signIn']).toBe('verify');
    expect(row?.['operations']).toContain('verify');
    await close();
  });

  it('sends the row again with the new signIn when the agent says its sign-in moved', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    expect('signIn' in ((await ad.row()) ?? {})).toBe(false);
    await until(() => changed !== undefined);
    const before = ad.heard.length;
    state = 'required';
    changed?.();
    await until(() => ad.heard.slice(before).some((one) => one.includes('"signIn":"required"')));
    await close();
  });

  it('carries no signIn on a row that names no login, which keeps verify while its alert stands', async () => {
    login = undefined;
    state = 'verify';
    pending = SENTENCE;
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const row = await ad.row();
    expect('signIn' in (row ?? {})).toBe(false);
    expect(row?.['operations']).toContain('verify');
    expect(row?.['operations']).not.toContain('login');
    await close();
  });

  it('carries no signIn for an agent that names a login and answers no state', async () => {
    verifies = false;
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    expect('signIn' in ((await ad.row()) ?? {})).toBe(false);
    await close();
  });
});
