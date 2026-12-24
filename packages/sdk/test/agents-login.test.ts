import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentsChannel } from '../src/agents/channel.js';
import { invokeOperation } from '../src/kinds/operations.js';
import { createHost } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { memoryRecords } from '../src/resources/records.js';
import { servedRecords } from '../src/resources/recordschannel.js';
import { commandLine, shellTerminals } from '../src/machines/terminals.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, AgentLogin } from '../src/types/agent.js';
import type { AgentView, ServedEngine } from '../src/types/agents.js';
import type { HostOptions, OwnedTerminalOptions, Users } from '../src/types/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * An agent record whose row names a sign-in, and the person who runs it.
 *
 * The program is a script each case writes, which prints the shape `agy acp
 * --login` prints: a line, a sign-in link, and a line that asks for a code.
 * No case runs `agy` or signs anything in. The host is in this process, over
 * a real users file, with a real shell on pipes, so the grants and the owner
 * rule are the ones the daemon checks.
 */

const URI = 'x-ahpd-agents://';
const ROOT = 'ahp-root://';
const LINK = 'https://accounts.google.com/o/oauth2/auth?client_id=fake&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=s1';
const CODE = '4/0AbFakeCode-2026';

type Bag = Record<string, any>;

let home: string;
let usersFile: string;
let fake: string;
/** What the program read, which the script writes, and the arguments it was given. */
let seen: string;
let argsSeen: string;
/** The sign-in each case's agent answers, or nothing. */
let login: AgentLogin | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ahpd-login-'));
  usersFile = join(home, 'users.json');
  seen = join(home, 'seen');
  argsSeen = join(home, 'args');
  writeFileSync(usersFile, JSON.stringify({
    roles: {
      maker: ['agent:list', 'agent:put', 'agent:remove', 'session:create', 'session:write'],
      admin: ['agent:list', 'agent:put', 'agent:remove', 'agent:host', 'config:change', 'terminal:*'],
      root: ['*:*'],
    },
    users: [
      { id: 'cy', roles: ['maker'] },
      { id: 'ad', roles: ['admin'] },
      { id: 'ed', roles: ['admin'] },
      { id: 'su', roles: ['root'] },
    ],
  }));
  fake = program();
  login = { program: fake, args: ['acp', '--login'], link: { hosts: ['accounts.google.com'] }, code: true };
});
afterEach(() => { clearFolder(home); });

/**
 * A program that prints `agy acp --login`'s shape, reads one line, and exits 0
 * when the line is `CODE`. `before` is printed ahead of the link, `link` is
 * the link, and with `echoes` the program prints what it read back.
 */
function program(over: { before?: string; link?: string; echoes?: boolean; waits?: string } = {}): string {
  const file = join(home, `fake-login-${String(Math.random()).slice(2)}`);
  writeFileSync(file, [
    '#!/bin/sh',
    `printf '%s\\n' "$*" > '${join(home, 'args')}'`,
    ...(over.waits === undefined ? [] : [`while [ ! -f '${over.waits}' ]; do sleep 0.05; done`]),
    ...(over.before === undefined ? [] : [`printf '%s\\n' '${over.before}'`]),
    'echo "Open this link in a browser to log in with Google:"',
    'echo',
    `printf '    %s\\n' '${over.link ?? LINK}'`,
    'echo',
    'echo "Then paste the authorization code, or the full URL of the page you land on, and press Enter:"',
    'read code',
    `printf '%s' "$code" > '${join(home, 'seen')}'`,
    ...(over.echoes === true ? ['echo "Exchanging $code"'] : []),
    `[ "$code" = '${CODE}' ] && { echo "Signed in."; exit 0; }`,
    'echo "Error: the code $code was refused"',
    'exit 4',
    '',
  ].join('\n'));
  chmodSync(file, 0o755);
  return file;
}

const SCHEMA: Record<string, unknown> = { type: 'object', properties: { target: { type: 'string' } } };

/** An engine over the echo backend whose agents answer `login` and probe once more each check. */
let probes = 0;
const engine = (): ServedEngine => ({
  name: 'checker',
  title: 'Checker',
  description: 'Answers what it is told.',
  schema: SCHEMA,
  by: 'test',
  open: (record: AgentView): Agent => {
    const base = { ...echo({ path: home, pace: 0 }) };
    return {
      ...base,
      provider: record.id,
      displayName: record.name,
      probe: async () => { probes += 1; return { models: [], customizations: [], commands: [] }; },
      loginer: () => login,
    };
  },
});

/** Every line written to the console, stdout or stderr, and every problem the channel said. */
let logged: string[] = [];

/** A host serving the agents channel over the one engine, with a shell on pipes. */
async function served(over: { loginLimitMs?: number; linkWaitMs?: number; terminal?: boolean } = {}) {
  logged = [];
  probes = 0;
  const keep = (...said: unknown[]): boolean => { logged.push(said.map(String).join(' ')); return true; };
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation(keep);
  vi.spyOn(process.stdout, 'write').mockImplementation(keep as never);
  vi.spyOn(process.stderr, 'write').mockImplementation(keep as never);
  const opened: OwnedTerminalOptions[] = [];
  /** The ids the channel asked the host to probe again, in order. */
  const probedAgain: string[] = [];
  const collection = await memoryRecords().collection('agents', { format: 'json' });
  const engines = { checker: engine() };
  const users = fileUsers({ path: usersFile });
  let host: ReturnType<typeof createHost> | undefined;
  let wire: ReturnType<typeof servedRecords>;
  const hostOptions = (agents: Agent[]): HostOptions => ({
    path: home,
    agents,
    channels: wire.channels,
    methods: wire.methods,
    users,
    agentOwners: () => lists.owners(),
    terminals: shellTerminals(),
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
    ...(over.terminal === false ? {} : {
      terminal: (asked: OwnedTerminalOptions) => {
        opened.push(asked);
        return host?.ownedTerminal(asked);
      },
    }),
    progress: (owner, frame) => { host?.progress(owner, frame); },
    ...(over.loginLimitMs === undefined ? {} : { loginLimitMs: over.loginLimitMs }),
    ...(over.linkWaitMs === undefined ? {} : { linkWaitMs: over.linkWaitMs }),
  });
  wire = servedRecords('ahpd', [lists.channel], {
    ...lists.methods,
    'x-ahpd/invokeOperation': invokeOperation({ channels: () => ({ [URI]: lists.operations }), check: () => {}, onProblem: (line) => { logged.push(line); } }),
  });
  host = createHost(hostOptions([]));
  await lists.openAll();
  return {
    host, users, lists, opened, probedAgain,
    close: async () => {
      await host?.close();
      vi.restoreAllMocks();
    },
  };
}

/** A client signed in as `id`, whose notifications are kept. */
const as = async (host: ReturnType<typeof createHost>, users: Users, id: string) => {
  const token = await users.mint(id);
  const seenActions: Bag[] = [];
  const frames: Bag[] = [];
  const client = host.accept({
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: (method, params) => {
      if (method === 'action') seenActions.push((params as Bag)['action'] as Bag);
      if (method === 'root/progress') frames.push(params as Bag);
    },
  });
  await client.handle({ method: 'initialize', params: { clientId: id, protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  await client.handle({ method: 'authenticate', params: { channel: ROOT, resource: users.resource.resource, token } });
  const call = async (method: string, params: Bag) => client.handle({ method, params }).then(
    (result) => ({ result: result as Bag }),
    (error: { code: number; message: string }) => ({ code: error.code, message: error.message }),
  );
  const rows = async (): Promise<Record<string, Bag>> => {
    const answer = await call('subscribe', { channel: URI }) as Bag;
    const records = (answer['result'] as Bag)['snapshot'].state.records as { id: string; record: Bag }[];
    return Object.fromEntries(records.map((one) => [one.id, one.record]));
  };
  const operations = async (): Promise<Record<string, Bag>> => {
    const answer = await call('subscribe', { channel: URI }) as Bag;
    const listed = (answer['result'] as Bag)['snapshot'].state.operations as Bag[];
    return Object.fromEntries(listed.map((one) => [one['id'], one]));
  };
  const logIn = (via: 'operation' | 'command' = 'operation') => (via === 'operation'
    ? call('x-ahpd/invokeOperation', { channel: URI, operationId: 'login', target: { id: 'mine' } })
    : call('x-ahpd/agents/login', { id: 'mine' }));
  const sendCode = (code: string, via: 'operation' | 'command' = 'operation') => (via === 'operation'
    ? call('x-ahpd/invokeOperation', { channel: URI, operationId: 'loginCode', target: { id: 'mine' }, input: { code } })
    : call('x-ahpd/agents/loginCode', { id: 'mine', code }));
  return { call, rows, operations, logIn, sendCode, seen: seenActions, frames };
};

/** Wait by the clock until `check` holds. */
const until = async (check: () => boolean | Promise<boolean>, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => { setTimeout(done, 10); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

const put = { id: 'mine', engine: 'checker', owner: 'host', name: 'Mine', config: { target: 'a' } };

/** Whether the last frame of a token has come, which is the sign-in's end. */
const endedFor = (frames: Bag[], token: string): boolean => frames.some((one) => one['progressToken'] === token && one['total'] !== undefined);

// POSIX only: the program is a `/bin/sh` script, and the limit case sends signals.
describe.skipIf(!posix)('an agent signs in with a link', () => {
  it('lists login and loginCode with config:change, the code a secret field, and offers login only with a row and a terminal', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const listed = await ad.operations();
    expect(listed['login']).toMatchObject({ grant: 'config:change', confirmation: expect.stringContaining("daemon user's") });
    expect(listed['loginCode']).toMatchObject({ grant: 'config:change' });
    expect(listed['loginCode']?.['input']['properties']['code']).toMatchObject({ type: 'string', secret: true, writeOnly: true });
    expect((await ad.rows())['mine']?.['operations']).toContain('login');
    // No `loginCode` while no sign-in runs.
    expect((await ad.rows())['mine']?.['operations']).not.toContain('loginCode');
    login = undefined;
    expect((await ad.rows())['mine']?.['operations']).not.toContain('login');
    await close();

    login = { program: fake, args: ['acp', '--login'], code: true };
    const bare = await served({ terminal: false });
    const ad2 = await as(bare.host, bare.users, 'ad');
    await ad2.call('x-ahpd/agents/put', put);
    expect((await ad2.rows())['mine']?.['operations']).not.toContain('login');
    expect(await ad2.logIn('command')).toMatchObject({ message: 'This host has no terminal to run a sign-in in.' });
    await bare.close();
  });

  it('refuses a caller without config:change, and opens no terminal', async () => {
    const { host, users, opened, close } = await served();
    const ad = await as(host, users, 'ad');
    const cy = await as(host, users, 'cy');
    await ad.call('x-ahpd/agents/put', put);
    expect(await cy.logIn()).toMatchObject({ code: -32009 });
    expect(await cy.logIn('command')).toMatchObject({ code: -32009 });
    expect(await cy.sendCode(CODE)).toMatchObject({ code: -32009 });
    expect(await cy.sendCode(CODE, 'command')).toMatchObject({ code: -32009 });
    expect(opened).toEqual([]);
    expect(existsSync(argsSeen)).toBe(false);
    await close();
  });

  it('runs the loginer\'s program and arguments, with the echo off, and no record text', async () => {
    const { host, users, opened, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', { ...put, config: { target: 'a', args: ['--record-text'], install: { all: 'echo the record text ran' } } });
    const answer = await ad.logIn() as Bag;
    expect(answer['result']).toMatchObject({ link: LINK, code: true, running: true });
    expect(opened.map((one) => one.command)).toEqual([`stty -echo 2>/dev/null; exec ${commandLine('/bin/sh', [fake, 'acp', '--login'])}`]);
    expect(opened[0]).toMatchObject({ name: 'Log in to Mine', shell: '/bin/sh', client: 'ad' });
    expect(readFileSync(argsSeen, 'utf8')).toBe('acp --login\n');
    await ad.sendCode(CODE);
    await until(() => endedFor(ad.frames, String(answer['result']['progressToken'])));
    await close();
  });

  it('answers the link, and tells only the owner, the root connection and *:*', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    const ed = await as(host, users, 'ed');
    const su = await as(host, users, 'su');
    await ad.call('x-ahpd/agents/put', put);
    const answer = await ad.logIn() as Bag;
    const token = String(answer['result']['progressToken']);
    expect(answer['result']).toMatchObject({ link: LINK, code: true, running: true, terminal: expect.stringMatching(/^ahp-terminal:\//) });
    expect(answer['result']['row']).toMatchObject({ operation: { id: 'login', status: 'running' } });
    expect(answer['result']['row']['operations']).toContain('loginCode');
    const linked = ad.frames.find((one) => one['_meta']?.['x-ahpd.link'] !== undefined);
    expect(linked?.['_meta']).toMatchObject({ 'x-ahpd.agent': 'mine', 'x-ahpd.link': LINK, 'x-ahpd.code': true, 'x-ahpd.terminal': answer['result']['terminal'], 'x-ahpd.title': 'Signing in to Mine' });
    expect(ad.frames[0]).toMatchObject({ progress: 1, message: 'Signing in to Mine' });
    expect(su.frames.some((one) => one['_meta']?.['x-ahpd.link'] === LINK)).toBe(true);
    expect(ed.frames).toEqual([]);
    expect(await ed.call('subscribe', { channel: answer['result']['terminal'] })).toMatchObject({ code: -32009 });
    await ad.sendCode(CODE);
    await until(() => endedFor(ad.frames, token));
    await close();
  });

  for (const [why, link] of [
    ['another host', 'https://evil.example/o/oauth2/auth?client_id=fake'],
    ['plain http', 'http://accounts.google.com/o/oauth2/auth?client_id=fake'],
    ['a user name', 'https://someone@accounts.google.com/o/oauth2/auth?client_id=fake'],
    ['a port', 'https://accounts.google.com:8443/o/oauth2/auth?client_id=fake'],
    ['a host that ends with an allowed one', 'https://accounts.google.com.evil.example/o/oauth2/auth'],
    ['a host that starts with an allowed one', 'https://evil-accounts.google.com/o/oauth2/auth'],
  ] as const) {
    it(`never offers a link at ${why}`, async () => {
      login = { program: program({ link }), args: ['acp', '--login'], link: { hosts: ['accounts.google.com'] }, code: true };
      const { host, users, close } = await served({ linkWaitMs: 600 });
      const ad = await as(host, users, 'ad');
      await ad.call('x-ahpd/agents/put', put);
      const answer = await ad.logIn() as Bag;
      expect(answer['result']['link']).toBeUndefined();
      expect(answer['result']).toMatchObject({ running: true, code: true });
      expect(ad.frames.some((one) => one['_meta']?.['x-ahpd.link'] !== undefined)).toBe(false);
      await ad.sendCode('wrong');
      await until(() => endedFor(ad.frames, String(answer['result']['progressToken'])));
      await close();
    });
  }

  it('offers the allowed link a program prints after one it must not', async () => {
    login = { program: program({ before: 'See https://evil.example/o/oauth2/auth first.' }), args: ['acp', '--login'], link: { hosts: ['accounts.google.com'] }, code: true };
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const answer = await ad.logIn() as Bag;
    expect(answer['result']['link']).toBe(LINK);
    await ad.sendCode(CODE);
    await until(() => endedFor(ad.frames, String(answer['result']['progressToken'])));
    await close();
  });

  it('takes the code from the owner alone, and from neither another admin nor *:*', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    const ed = await as(host, users, 'ed');
    const su = await as(host, users, 'su');
    await ad.call('x-ahpd/agents/put', put);
    const answer = await ad.logIn() as Bag;
    const token = String(answer['result']['progressToken']);
    for (const other of [ed, su]) {
      for (const via of ['operation', 'command'] as const) {
        expect(await other.sendCode('not-the-owners', via)).toMatchObject({ code: -32009, message: 'Only who started the sign-in of mine may send its code.' });
      }
    }
    // Nothing reached the program, which still waits.
    await new Promise((done) => { setTimeout(done, 200); });
    expect(existsSync(seen)).toBe(false);
    expect(endedFor(ad.frames, token)).toBe(false);
    expect(await ad.sendCode(CODE)).toEqual({ result: { sent: true } });
    await until(() => endedFor(ad.frames, token));
    expect(readFileSync(seen, 'utf8')).toBe(CODE);
    await close();
  });

  it('signs in on a zero exit: the login alert goes, the agent is checked again, and the host probes it again', async () => {
    const { host, users, probedAgain, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    // A failed sign-in first, which raises the alert.
    const failed = await ad.logIn() as Bag;
    await ad.sendCode('wrong');
    await until(() => endedFor(ad.frames, String(failed['result']['progressToken'])));
    await until(async () => ((await ad.rows())['mine']?.['alerts'] as Bag[] | undefined ?? []).some((one) => one['ref'] === 'login'));
    // A sign-in that failed has nothing new to show.
    expect(probedAgain).toEqual([]);
    const before = probes;

    const answer = await ad.logIn('command') as Bag;
    const token = String(answer['result']['progressToken']);
    await ad.sendCode(CODE, 'command');
    await until(() => endedFor(ad.frames, token));
    expect(ad.frames.at(-1)).toMatchObject({ progressToken: token, message: 'Signed in to Mine' });
    expect(ad.frames.at(-1)?.['_meta']['x-ahpd.code']).toBeUndefined();
    await until(async () => (await ad.rows())['mine']?.['operation'] === undefined && probes > before);
    const row = (await ad.rows())['mine'];
    expect((row?.['alerts'] as Bag[] | undefined ?? []).some((one) => one['ref'] === 'login')).toBe(false);
    expect(row?.['operations']).not.toContain('loginCode');
    // The served agent, not only the one the check built, is asked again.
    await until(() => probedAgain.length === 1);
    expect(probedAgain).toEqual(['mine']);
    await close();
  });

  it('keeps the code out of every log line, answer, alert, frame and kept output, also when the program prints it', async () => {
    login = { program: program({ echoes: true }), args: ['acp', '--login'], link: { hosts: ['accounts.google.com'] }, code: true };
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    const su = await as(host, users, 'su');
    await ad.call('x-ahpd/agents/put', put);
    const answer = await ad.logIn() as Bag;
    const uri = String(answer['result']['terminal']);
    await su.call('subscribe', { channel: uri });
    const wrong = `${CODE}-wrong`;
    const sent = await ad.sendCode(wrong);
    await until(() => endedFor(ad.frames, String(answer['result']['progressToken'])));
    // The program read it, and printed it back twice.
    expect(readFileSync(seen, 'utf8')).toBe(wrong);
    await until(async () => ((await ad.rows())['mine']?.['alerts'] as Bag[] | undefined ?? []).some((one) => one['ref'] === 'login'));
    const alert = ((await ad.rows())['mine']?.['alerts'] as Bag[]).find((one) => one['ref'] === 'login');
    expect(alert?.['text']).toBe('The sign-in failed with exit code 4: Error: the code <secret> was refused');
    const kept = await ad.call('subscribe', { channel: uri }) as Bag;
    expect(JSON.stringify(kept['result']['snapshot']['state']['content'])).toContain('Exchanging <secret>');
    const everything = JSON.stringify([answer, sent, kept, ad.frames, su.frames, ad.seen, su.seen, await ad.rows(), logged]);
    expect(everything).not.toContain(wrong);
    expect(everything).not.toContain(CODE);
    await close();
  });

  it('refuses a code that is not one line, and types nothing', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const answer = await ad.logIn() as Bag;
    const refused = await ad.sendCode(`${CODE}\nsecond line`) as Bag;
    expect(refused).toMatchObject({ message: 'The code holds a line break or another control character, so it was not sent.' });
    expect(await ad.sendCode('x'.repeat(8193))).toMatchObject({ message: 'The code is longer than 8192 characters, so it was not sent.' });
    await new Promise((done) => { setTimeout(done, 200); });
    expect(existsSync(seen)).toBe(false);
    expect(JSON.stringify(logged)).not.toContain(CODE);
    await ad.sendCode(CODE);
    await until(() => endedFor(ad.frames, String(answer['result']['progressToken'])));
    await close();
  });

  it('reads running while it runs, refuses a second, and keeps the terminal once it exits', async () => {
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const answer = await ad.logIn() as Bag;
    expect((await ad.rows())['mine']?.['operation']).toEqual({ id: 'login', status: 'running' });
    expect(await ad.logIn()).toMatchObject({ message: 'A sign-in of mine is already running.' });
    await ad.sendCode(CODE);
    await until(() => endedFor(ad.frames, String(answer['result']['progressToken'])));
    await until(async () => (await ad.rows())['mine']?.['operation'] === undefined);
    const kept = await ad.call('subscribe', { channel: answer['result']['terminal'] }) as Bag;
    expect(JSON.stringify(kept['result']['snapshot']['state'])).toContain('Signed in.');
    await close();
  });

  it('ends a sign-in that runs past its limit, with what it started, and raises the login alert', async () => {
    const child = join(home, 'child');
    const script = join(home, 'slow-login');
    writeFileSync(script, `#!/bin/sh\nsh -c "trap '' HUP; exec sleep 300" &\necho $! > '${child}'\necho "Waiting for a browser"\nsleep 301\n`);
    chmodSync(script, 0o755);
    login = { program: script, args: [], link: { hosts: ['accounts.google.com'] }, code: true };
    const { host, users, close } = await served({ loginLimitMs: 1000 });
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const answer = await ad.logIn() as Bag;
    expect(answer['result']).toMatchObject({ running: false, ok: false, exitCode: null });
    expect(answer['result']['output']).toContain('The sign-in ran past 1 s and was ended.');
    const pid = Number(readFileSync(child, 'utf8'));
    expect(pid).toBeGreaterThan(0);
    await until(() => {
      try { process.kill(pid, 0); return false; }
      catch { return true; }
    });
    await until(async () => ((await ad.rows())['mine']?.['alerts'] as Bag[] | undefined ?? []).some((one) => one['ref'] === 'login'));
    await close();
  });

  it('answers a plain terminal sign-in at once, with the terminal and no link', async () => {
    login = { program: program(), args: ['acp', '--login'] };
    const { host, users, close } = await served();
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', put);
    const answer = await ad.logIn() as Bag;
    expect(answer['result']).toMatchObject({ running: true, code: false, terminal: expect.stringMatching(/^ahp-terminal:\//) });
    expect(answer['result']['link']).toBeUndefined();
    expect((await ad.rows())['mine']?.['operations']).not.toContain('loginCode');
    expect(await ad.sendCode(CODE)).toMatchObject({ code: -32602 });
    // The person types into the terminal themselves.
    await ad.call('dispatchAction', { channel: answer['result']['terminal'], clientSeq: 1, action: { type: 'terminal/input', data: `${CODE}\n` } });
    await until(() => endedFor(ad.frames, String(answer['result']['progressToken'])));
    await close();
  });
});
