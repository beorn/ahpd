import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentsChannel } from '../src/agents/channel.js';
import { invokeOperation } from '../src/kinds/operations.js';
import { createHost, refusalReason } from '../src/host.js';
import { fileUsers } from '../src/access/users.js';
import { memoryRecords } from '../src/resources/records.js';
import { servedRecords } from '../src/resources/recordschannel.js';
import { notInstalled } from '../src/machines/agents.js';
import { shellTerminals } from '../src/machines/terminals.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, AgentInstall, AgentInstaller } from '../src/types/agent.js';
import type { AgentView, ServedEngine } from '../src/types/agents.js';
import type { Grant, HostOptions, OwnedTerminalOptions, Users } from '../src/types/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * An agent record whose agent names a program this host cannot find.
 *
 * The engine's agent answers `missingProgram` and `installHint` from `program`,
 * which a case moves to stand for a program installed or removed; the row is
 * what the agents channel makes of it. The host is in this process, over a
 * real users file, so the grants are the ones the daemon would check.
 */

const URI = 'x-ahpd-agents://';
const ROOT = 'ahp-root://';

type Bag = Record<string, any>;

const SCHEMA: Record<string, unknown> = { type: 'object', properties: { target: { type: 'string' } } };

/**
 * What the engine's agents say of their program and their install, which a case
 * moves. `foundAt` is a file whose presence says the program is found, for a
 * line that runs in a real terminal and cannot move `missing` itself.
 */
const program: { missing: string | undefined; hint: string | undefined; install: AgentInstaller | undefined; foundAt: string | undefined } = {
  missing: undefined, hint: undefined, install: undefined, foundAt: undefined,
};

let home: string;
let usersFile: string;
beforeEach(() => {
  program.missing = undefined;
  program.hint = undefined;
  program.install = undefined;
  program.foundAt = undefined;
  home = mkdtempSync(join(tmpdir(), 'ahpd-missing-'));
  usersFile = join(home, 'users.json');
  writeFileSync(usersFile, JSON.stringify({
    roles: {
      maker: ['agent:list', 'agent:put', 'agent:remove', 'session:create', 'session:write'],
      admin: ['agent:list', 'agent:put', 'agent:remove', 'agent:host', 'config:change', 'terminal:*'],
      // Every terminal grant and no `config:change`: the owner rule is what keeps an install's terminal from them.
      watcher: ['agent:list', 'terminal:*'],
    },
    users: [{ id: 'cy', roles: ['maker'] }, { id: 'ad', roles: ['admin'] }, { id: 'mo', roles: ['watcher'] }],
  }));
});
afterEach(() => { clearFolder(home); });

/** An engine over the echo backend whose agents answer `program`. */
const engine = (): ServedEngine => ({
  name: 'checker',
  title: 'Checker',
  description: 'Answers what it is told.',
  schema: SCHEMA,
  by: 'test',
  open: (record: AgentView): Agent => {
    const base = { ...echo({ path: home, pace: 0 }) };
    delete base.probe;
    return {
      ...base,
      provider: record.id,
      displayName: record.name,
      missingProgram: () => (program.foundAt !== undefined && existsSync(program.foundAt) ? undefined : program.missing),
      installHint: () => program.hint,
      installer: () => (program.missing === undefined || (program.foundAt !== undefined && existsSync(program.foundAt)) ? undefined : program.install),
    };
  },
});

/**
 * A host serving the agents channel over the one engine, re-checking every
 * `recheckMs`. With `terminal`, the host has a shell on pipes and an install
 * runs in a terminal of its own; each one opened is kept in `opened`.
 */
async function served(recheckMs = 60_000, over: { terminal?: boolean; installLimitMs?: number } = {}) {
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
    ...(over.terminal === true ? { terminals: shellTerminals() } : {}),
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
    recheckMs,
    ...(over.terminal === true ? {
      terminal: (asked: OwnedTerminalOptions) => {
        opened.push(asked);
        return host?.ownedTerminal(asked);
      },
    } : {}),
    progress: (owner, frame) => { host?.progress(owner, frame); },
    ...(over.installLimitMs === undefined ? {} : { installLimitMs: over.installLimitMs }),
  });
  wire = servedRecords('ahpd', [lists.channel], {
    ...lists.methods,
    'x-ahpd/invokeOperation': invokeOperation({ channels: () => ({ [URI]: lists.operations }), check: () => {} }),
  });
  host = createHost(hostOptions([]));
  await lists.openAll();
  return { host, users, lists, opened, probedAgain, close: async () => { await host?.close(); } };
}

/** A client signed in as `id`, whose notifications are kept. */
const as = async (host: ReturnType<typeof createHost>, users: Users, id: string) => {
  const token = await users.mint(id);
  const seen: Bag[] = [];
  const frames: Bag[] = [];
  const client = host.accept({
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: (method, params) => {
      if (method === 'action') seen.push((params as Bag)['action'] as Bag);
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
  /** The operations the channel lists, by id. */
  const operations = async (): Promise<Record<string, Bag>> => {
    const answer = await call('subscribe', { channel: URI }) as Bag;
    const listed = (answer['result'] as Bag)['snapshot'].state.operations as Bag[];
    return Object.fromEntries(listed.map((one) => [one['id'], one]));
  };
  const agents = async (): Promise<string[]> => {
    const answer = await call('subscribe', { channel: ROOT }) as Bag;
    return ((answer['result'] as Bag)['snapshot'].state.agents as { provider: string }[]).map((one) => one.provider);
  };
  return { call, rows, operations, agents, seen, frames };
};

/** Wait by the clock until `check` holds. */
const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((done) => { setTimeout(done, 5); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

const put = { id: 'mine', engine: 'checker', owner: 'user:cy', name: 'Mine', config: { target: 'a' } };

it('says the sentence with the program and its install line', () => {
  expect(notInstalled('agy', 'curl -fsSL https://antigravity.google/cli/install.sh | bash'))
    .toBe('agy is not installed: curl -fsSL https://antigravity.google/cli/install.sh | bash');
  expect(notInstalled('agy', undefined))
    .toBe('agy is not installed; install it, or put its directory on the PATH the daemon runs with');
});

it('reads a record whose program is missing as unavailable, with the sentence as its alert', async () => {
  program.missing = 'agy';
  program.hint = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);

  const row = (await cy.rows())['mine'];
  expect(row?.['state']).toBe('unavailable');
  expect(row?.['alerts']).toEqual([expect.objectContaining({
    level: 'error',
    ref: 'program',
    text: 'agy is not installed: curl -fsSL https://antigravity.google/cli/install.sh | bash',
  })]);
  // It stays in the root list, so a session placed in a machine may still pick it.
  expect(await cy.agents()).toContain('mine');
  await close();
});

it('reads it ready on the next read once the program is found', async () => {
  program.missing = 'agy';
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);
  expect((await cy.rows())['mine']?.['state']).toBe('unavailable');

  program.missing = undefined;
  const row = (await cy.rows())['mine'];
  expect(row?.['state']).toBe('ready');
  expect(row?.['alerts']).toBeUndefined();
  await close();
});

it('sends a reader the ready row once the timer finds the program, with no read of its own', async () => {
  program.missing = 'agy';
  const { host, users, close } = await served(20);
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);
  expect((await cy.rows())['mine']?.['state']).toBe('unavailable');

  program.missing = undefined;
  await until(() => cy.seen.some((one) => one['type'] === 'x-ahpd-agents/changed' && one['id'] === 'mine' && one['record']?.['state'] === 'ready'));
  await close();
});

it('gives a record that is off no program alert', async () => {
  program.missing = 'agy';
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);
  await cy.call('x-ahpd/agents/disable', { id: 'mine' });

  const row = (await cy.rows())['mine'];
  expect(row?.['state']).toBe('disabled');
  expect(row?.['alerts']).toBeUndefined();
  await close();
});

/** An installer whose run is counted, and which finds the program when `works`. */
const installer = (works: boolean, output = 'installed'): { made: AgentInstaller; runs: () => number } => {
  let runs = 0;
  return {
    made: {
      line: 'curl -fsSL https://example.test/install.sh | bash',
      run: async (): Promise<AgentInstall> => {
        runs += 1;
        if (works) program.missing = undefined;
        return { ok: works, exitCode: works ? 0 : 1, output };
      },
    },
    runs: () => runs,
  };
};

/** The host record the admin makes, which the install is run on. */
const hostPut = { ...put, owner: 'host' };

it('lists install with config:change, and says it runs a script from the internet', async () => {
  const { host, users, close } = await served();
  const ad = await as(host, users, 'ad');
  const listed = (await ad.operations())['install'];
  expect(listed).toMatchObject({ grant: 'config:change', scopes: ['agent'] });
  expect(String(listed?.['confirmation'])).toContain('from the internet');
  await close();
});

it('offers install only while the program is missing and the agent ships a line', async () => {
  program.missing = 'agy';
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);
  // No line shipped: the program is installed by hand.
  expect((await cy.rows())['mine']?.['operations']).not.toContain('install');

  program.install = installer(true).made;
  expect((await cy.rows())['mine']?.['operations']).toContain('install');

  program.missing = undefined;
  expect((await cy.rows())['mine']?.['operations']).not.toContain('install');
  await close();
});

it('refuses the install to a caller without config:change, in the host\'s words, and runs nothing', async () => {
  program.missing = 'agy';
  const made = installer(true);
  program.install = made.made;
  const { host, users, close } = await served();
  const cy = await as(host, users, 'cy');
  await cy.call('x-ahpd/agents/put', put);

  const invoked = await cy.call('x-ahpd/invokeOperation', { channel: URI, operationId: 'install', target: { id: 'mine' } });
  // The gate's refusal, as for every operation a caller holds no grant for.
  expect(invoked).toEqual({ code: -32009, message: refusalReason('cy', 'operation:invoke' as Grant) });
  expect(await cy.call('x-ahpd/agents/install', { id: 'mine' })).toEqual({ code: -32009, message: refusalReason('cy', 'config:change' as Grant) });
  expect(made.runs()).toBe(0);
  await close();
});

it('runs the install once for config:change, checks the record again, has the host probe it again and answers its row', async () => {
  program.missing = 'agy';
  const made = installer(true);
  program.install = made.made;
  const { host, users, probedAgain, close } = await served();
  const ad = await as(host, users, 'ad');
  await ad.call('x-ahpd/agents/put', hostPut);
  // Nothing runs by itself: a put, a read and a refresh do not install.
  await ad.rows();
  expect(made.runs()).toBe(0);

  const answer = await ad.call('x-ahpd/invokeOperation', { channel: URI, operationId: 'install', target: { id: 'mine' } }) as Bag;
  expect(made.runs()).toBe(1);
  expect(answer['result']).toMatchObject({ ok: true, exitCode: 0, output: 'installed', line: 'curl -fsSL https://example.test/install.sh | bash' });
  expect(answer['result']['row']).toMatchObject({ id: 'mine', state: 'ready' });
  expect(answer['result']['row']['alerts']).toBeUndefined();
  expect((await ad.rows())['mine']?.['state']).toBe('ready');
  // The served agent is asked what it offers once the program is there.
  expect(probedAgain).toEqual(['mine']);
  await close();
});

it('keeps a failed install as an alert, and the record unavailable', async () => {
  program.missing = 'agy';
  program.install = installer(false, 'downloading\ncurl: (6) Could not resolve host').made;
  const { host, users, probedAgain, close } = await served();
  const ad = await as(host, users, 'ad');
  await ad.call('x-ahpd/agents/put', hostPut);

  const answer = await ad.call('x-ahpd/agents/install', { id: 'mine' }) as Bag;
  expect(answer['result']).toMatchObject({ ok: false, exitCode: 1 });
  const row = (await ad.rows())['mine'];
  expect(row?.['state']).toBe('unavailable');
  expect(row?.['alerts']).toEqual(expect.arrayContaining([
    expect.objectContaining({ ref: 'install', level: 'error', text: 'The install failed with exit code 1: curl: (6) Could not resolve host' }),
    expect.objectContaining({ ref: 'program' }),
  ]));
  expect(probedAgain).toEqual([]);
  await close();
});

it('refuses a second install of one record while one runs', async () => {
  program.missing = 'agy';
  let release: () => void = () => {};
  const held = new Promise<void>((done) => { release = done; });
  let runs = 0;
  program.install = {
    line: 'curl -fsSL https://example.test/install.sh | bash',
    run: async () => { runs += 1; await held; program.missing = undefined; return { ok: true, exitCode: 0, output: '' }; },
  };
  const { host, users, close } = await served();
  const ad = await as(host, users, 'ad');
  await ad.call('x-ahpd/agents/put', hostPut);

  const first = ad.call('x-ahpd/agents/install', { id: 'mine' });
  await until(() => runs === 1);
  expect(await ad.call('x-ahpd/agents/install', { id: 'mine' })).toMatchObject({ message: 'An install of mine is already running.' });
  // A check is not held behind the install.
  expect(await ad.call('x-ahpd/agents/check', { id: 'mine' })).toMatchObject({ result: { id: 'mine' } });
  release();
  expect(await first).toMatchObject({ result: { ok: true } });
  expect(runs).toBe(1);
  await close();
});

it('sends the first and the last progress frame for an install a host with no terminal runs', async () => {
  program.missing = 'agy';
  program.install = installer(true).made;
  const { host, users, close } = await served();
  const ad = await as(host, users, 'ad');
  await ad.call('x-ahpd/agents/put', hostPut);

  const answer = await ad.call('x-ahpd/agents/install', { id: 'mine' }) as Bag;
  expect(answer['result']['terminal']).toBeUndefined();
  const token = answer['result']['progressToken'];
  expect(ad.frames.map((one) => one['message'])).toEqual(['Installing Mine', 'Installed Mine']);
  expect(ad.frames.every((one) => one['progressToken'] === token)).toBe(true);
  expect(ad.frames.at(-1)).toMatchObject({ progress: 2, total: 2 });
  await close();
});

/*
 * An install in a terminal of the host's own: a real shell on pipes, running a
 * line a case writes, never a vendor's script. The line finds the program by
 * writing `foundAt`.
 */
// POSIX only: the lines are `/bin/sh` and the limit case sends signals.
describe.skipIf(!posix)('an install in a terminal', () => {
  /** A line that writes `foundAt`, which is the program found. */
  const installs = (line: string, more: Partial<AgentInstaller> = {}): AgentInstaller => ({
    line,
    run: async () => { throw new Error('a host with a terminal runs no installer of its own'); },
    ...more,
  });

  it('opens no terminal for a caller without config:change', async () => {
    program.missing = 'agy';
    program.foundAt = join(home, 'found');
    program.install = installs(`touch ${program.foundAt}`);
    const { host, users, opened, close } = await served(60_000, { terminal: true });
    const cy = await as(host, users, 'cy');
    await cy.call('x-ahpd/agents/put', put);
    expect(await cy.call('x-ahpd/invokeOperation', { channel: URI, operationId: 'install', target: { id: 'mine' } })).toMatchObject({ code: -32009 });
    expect(await cy.call('x-ahpd/agents/install', { id: 'mine' })).toMatchObject({ code: -32009 });
    expect(opened).toEqual([]);
    expect(existsSync(program.foundAt)).toBe(false);
    await close();
  });

  it('runs the installer\'s line and no other text, in a terminal the caller owns, then reads ready', async () => {
    program.missing = 'agy';
    program.foundAt = join(home, 'found');
    const line = `echo "the shipped line ran" && touch ${program.foundAt}`;
    program.install = installs(line);
    const { host, users, opened, close } = await served(60_000, { terminal: true });
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', { ...hostPut, config: { target: 'a', install: { all: 'echo the record text ran' } } });

    const answer = await ad.call('x-ahpd/invokeOperation', { channel: URI, operationId: 'install', target: { id: 'mine' } }) as Bag;
    expect(opened.map((one) => one.command)).toEqual([line]);
    expect(opened[0]).toMatchObject({ name: 'Install Mine', shell: '/bin/sh', client: 'ad' });
    expect(answer['result']).toMatchObject({ ok: true, exitCode: 0, line });
    expect(answer['result']['output']).toContain('the shipped line ran');
    expect(answer['result']['output']).not.toContain('the record text ran');
    expect(answer['result']['row']).toMatchObject({ id: 'mine', state: 'ready' });
    expect(String(answer['result']['terminal'])).toMatch(/^ahp-terminal:\//);
    await close();
  });

  it('sends one token\'s frames, naming the terminal, and closes them on success and on failure', async () => {
    program.missing = 'agy';
    program.foundAt = join(home, 'found');
    program.install = installs(`echo "fetching"; sleep 0.7; echo "unpacking"; touch ${program.foundAt}`);
    const { host, users, close } = await served(60_000, { terminal: true });
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', hostPut);

    const worked = await ad.call('x-ahpd/agents/install', { id: 'mine' }) as Bag;
    const token = worked['result']['progressToken'];
    const frames = ad.frames.filter((one) => one['progressToken'] === token);
    expect(frames).toHaveLength(ad.frames.length);
    expect(frames[0]).toMatchObject({ channel: ROOT, progress: 1, message: 'Installing Mine' });
    expect(frames[0]?.['total']).toBeUndefined();
    expect(frames.map((one) => one['message'])).toEqual(expect.arrayContaining(['fetching', 'unpacking']));
    for (const one of frames) {
      expect(one['_meta']).toEqual({ 'x-ahpd.agent': 'mine', 'x-ahpd.title': 'Installing Mine', 'x-ahpd.terminal': worked['result']['terminal'] });
    }
    // Each frame one step on, and the last one closes the token.
    expect(frames.map((one) => one['progress'])).toEqual(frames.map((_one, at) => at + 1));
    expect(frames.at(-1)).toMatchObject({ message: 'Installed Mine', total: frames.length, progress: frames.length });

    // A failure closes its own token the same way.
    program.foundAt = join(home, 'never');
    program.install = installs('echo "no network"; exit 6');
    ad.frames.length = 0;
    const failed = await ad.call('x-ahpd/agents/install', { id: 'mine' }) as Bag;
    expect(failed['result']).toMatchObject({ ok: false, exitCode: 6 });
    expect(failed['result']['progressToken']).not.toBe(token);
    expect(ad.frames.at(-1)).toMatchObject({ progressToken: failed['result']['progressToken'], message: 'The install of Mine failed', total: ad.frames.length });
    await close();
  });

  it('runs with the child allowlist, and no variable of the daemon\'s outside it', async () => {
    process.env['AHPD_TEST_OUTSIDE'] = 'outside-value';
    program.missing = 'agy';
    program.install = installs('echo "[$AHPD_TEST_OUTSIDE][$AHPD_TEST_GIVEN]"', { env: { AHPD_TEST_GIVEN: 'given' } });
    const { host, users, close } = await served(60_000, { terminal: true });
    try {
      const ad = await as(host, users, 'ad');
      await ad.call('x-ahpd/agents/put', hostPut);
      const answer = await ad.call('x-ahpd/agents/install', { id: 'mine' }) as Bag;
      expect(answer['result']['output']).toContain('[][given]');
    } finally {
      delete process.env['AHPD_TEST_OUTSIDE'];
      await close();
    }
  });

  it('replaces every secret in its frames, its alert and its answer', async () => {
    program.missing = 'agy';
    program.install = installs('echo "key $AHPD_TEST_API_KEY"; echo "record record-secret-value"; exit 3', {
      env: { AHPD_TEST_API_KEY: 'sk-test-0123456789' },
      secrets: ['record-secret-value'],
    });
    const { host, users, close } = await served(60_000, { terminal: true });
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', hostPut);

    const answer = await ad.call('x-ahpd/agents/install', { id: 'mine' }) as Bag;
    const said = [
      ...ad.frames.map((one) => String(one['message'])),
      String(answer['result']['output']),
      ...((await ad.rows())['mine']?.['alerts'] as Bag[]).map((one) => String(one['text'])),
    ].join('\n');
    expect(said).toContain('key <secret>');
    expect(said).toContain('record <secret>');
    expect(said).not.toContain('sk-test-0123456789');
    expect(said).not.toContain('record-secret-value');
    await close();
  });

  it('reads running while the line runs, refuses a second, and keeps the terminal for its owner alone', async () => {
    program.missing = 'agy';
    program.foundAt = join(home, 'found');
    const go = join(home, 'go');
    program.install = installs(`while [ ! -f ${go} ]; do sleep 0.05; done; echo "done"; touch ${program.foundAt}`);
    const { host, users, close } = await served(60_000, { terminal: true });
    const ad = await as(host, users, 'ad');
    const mo = await as(host, users, 'mo');
    await ad.call('x-ahpd/agents/put', hostPut);

    const first = ad.call('x-ahpd/agents/install', { id: 'mine' });
    await until(() => ad.frames.length > 0);
    expect((await ad.rows())['mine']?.['operation']).toEqual({ id: 'install', status: 'running' });
    expect(await ad.call('x-ahpd/agents/install', { id: 'mine' })).toMatchObject({ message: 'An install of mine is already running.' });
    // Another member is told nothing of the run, and cannot open its terminal.
    expect(mo.frames).toEqual([]);
    const uri = String(ad.frames[0]?.['_meta']['x-ahpd.terminal']);
    expect(await mo.call('subscribe', { channel: uri })).toMatchObject({ code: -32009 });
    writeFileSync(go, '');

    const answer = await first as Bag;
    expect(answer['result']).toMatchObject({ ok: true, terminal: uri });
    expect((await ad.rows())['mine']?.['operation']).toBeUndefined();
    // The terminal stays once the line exits, with what it wrote, for its owner.
    const snapshot = await ad.call('subscribe', { channel: uri }) as Bag;
    expect(JSON.stringify(snapshot['result']['snapshot']['state'])).toContain('done');
    await close();
  });

  it('ends a line that runs past its limit, with what it started, and raises the install alert', async () => {
    program.missing = 'agy';
    program.install = installs(`sh -c "trap '' HUP; exec sleep 300" & echo "child $!"; sleep 301`);
    const { host, users, close } = await served(60_000, { terminal: true, installLimitMs: 1000 });
    const ad = await as(host, users, 'ad');
    await ad.call('x-ahpd/agents/put', hostPut);

    const answer = await ad.call('x-ahpd/agents/install', { id: 'mine' }) as Bag;
    expect(answer['result']).toMatchObject({ ok: false, exitCode: null });
    expect(answer['result']['output']).toContain('The install ran past 1 s and was ended.');
    const child = Number(/child (\d+)/.exec(String(answer['result']['output']))?.[1]);
    expect(child).toBeGreaterThan(0);
    await until(() => {
      try { process.kill(child, 0); return false; }
      catch { return true; }
    });
    expect((await ad.rows())['mine']?.['alerts']).toEqual(expect.arrayContaining([expect.objectContaining({ ref: 'install' })]));
    await close();
  });
});
