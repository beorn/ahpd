import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentView, Bag, Engine } from '@ahpd/sdk';
import { loadPlugins } from '../../server/src/plugins.js';
import { acpAgent } from '../src/index.js';
import { factsOf, forgetFacts, readAndKeepAbout } from '../src/facts.js';
import { DESCRIPTION_CHARS, NAME_CHARS, readInitialize } from '../src/initialize.js';
import { forgetVerifications } from '../src/verification.js';
import type { AcpOptions } from '../src/types.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

// The slow-answer case waits about 8.5 s, which a loaded runner can stretch
// past the suite's 20 s.
vi.setConfig({ testTimeout: 30_000 });

/*
 * The initialize read an agent's probe runs.
 *
 * The program is a script each case writes, named `agy`: `agy acp ...` runs a
 * small ACP server that logs its arguments and each method it is asked,
 * writes a line on stderr, and answers `initialize` with the answer the case
 * wrote, or never; any other call exits 1, as a usage or model read that
 * finds nothing. No case runs `agy`.
 */

const REPO = join(import.meta.dirname, '../../..');
const ROW_ARGS = ['acp', '--process-per-session'];

/** agy's own answer, read on 2026-12-08, with its snake-case repeats and its `_meta`. */
const AGY_ANSWER = {
  protocolVersion: 1,
  agentCapabilities: {
    loadSession: true,
    load_session: true,
    promptCapabilities: { image: true, audio: false, embeddedContext: true },
    sessionCapabilities: { resume: {}, close: {}, load: {}, list: {}, additionalDirectories: {}, fork: {} },
    mcpCapabilities: { http: true },
    auth: { logout: {} },
    _meta: { antigravity: { tier: true, systemPrompt: { append: true }, autoReview: true } },
  },
  agentInfo: { name: 'Antigravity ACP Server', version: '1.5.25' },
  authMethods: [
    { id: 'oauth-personal', name: 'Log in with Google', description: 'Log in with your Google account' },
    { id: 'gemini-api-key', name: 'Gemini API key', description: 'Use an API key with Gemini Developer API' },
  ],
};

/** What the read keeps of agy's answer. */
const AGY_ABOUT = {
  protocolVersion: 1,
  agent: { name: 'Antigravity ACP Server', version: '1.5.25' },
  capabilities: {
    loadSession: true,
    prompt: { image: true, audio: false, embeddedContext: true },
    mcp: { http: true, sse: false },
    sessions: { list: true, resume: true, fork: true, close: true, delete: false, additionalDirectories: true },
    auth: { logout: true },
  },
  authMethods: [
    { id: 'oauth-personal', name: 'Log in with Google', type: 'agent', description: 'Log in with your Google account' },
    { id: 'gemini-api-key', name: 'Gemini API key', type: 'agent', description: 'Use an API key with Gemini Developer API' },
  ],
};

/** The server `agy acp` runs: it logs, says a line on stderr, and answers `initialize` from a file. */
const SERVER = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const [dir] = process.argv.slice(2);
const log = (entry) => appendFileSync(dir + '/log.jsonl', JSON.stringify(entry) + '\\n');
writeFileSync(dir + '/pid-' + process.pid, '');
log({ argv: process.argv.slice(3) });
log({ at: Date.now(), phase: 'start' });
process.stderr.write('stderr-from-the-server SECRETLINE\\n');
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let at;
  while ((at = buffer.indexOf('\\n')) !== -1) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (line.trim() === '') continue;
    const message = JSON.parse(line);
    log({ method: message.method });
    if (message.method !== 'initialize' || !existsSync(dir + '/answer.json')) continue;
    const delay = existsSync(dir + '/delay.json') ? Number(readFileSync(dir + '/delay.json', 'utf8')) : 0;
    setTimeout(() => {
      log({ at: Date.now(), phase: 'answered' });
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: JSON.parse(readFileSync(dir + '/answer.json', 'utf8')) }) + '\\n');
    }, delay);
  }
});
let done = false;
const finish = () => {
  if (done) return;
  done = true;
  log({ at: Date.now(), phase: 'end' });
};
process.stdin.on('end', () => { finish(); process.exit(0); });
process.on('exit', finish);
process.on('SIGTERM', () => { finish(); process.exit(0); });
`;

const made: string[] = [];
beforeEach(() => { forgetFacts(); forgetVerifications(); });
afterEach(async () => {
  for (const path of made.splice(0)) await clearFolderSoon(path);
  forgetFacts();
  forgetVerifications();
});

/** A folder holding a fake `agy` whose ACP server answers `answer` after `delayMs`, or never when it is undefined. */
function fakeAgy(answer: unknown, delayMs = 0): { dir: string; program: string; answer: (next: unknown) => void; log: () => Bag[]; pids: () => number[] } {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-init-'));
  made.push(dir);
  const program = join(dir, 'agy');
  writeFileSync(join(dir, 'server.mjs'), SERVER);
  writeFileSync(join(dir, 'delay.json'), String(delayMs));
  const set = (next: unknown): void => {
    if (next === undefined) {
      if (existsSync(join(dir, 'answer.json'))) unlinkSync(join(dir, 'answer.json'));
    }
    else writeFileSync(join(dir, 'answer.json'), JSON.stringify(next));
  };
  set(answer);
  writeFileSync(program, [
    '#!/bin/sh',
    `if [ "$1" = acp ]; then exec '${process.execPath}' '${join(dir, 'server.mjs')}' '${dir}' "$@"; fi`,
    'exit 1',
    '',
  ].join('\n'));
  chmodSync(program, 0o755);
  const log = (): Bag[] => existsSync(join(dir, 'log.jsonl'))
    ? readFileSync(join(dir, 'log.jsonl'), 'utf8').split('\n').filter((one) => one !== '').map((one) => JSON.parse(one) as Bag)
    : [];
  const pids = (): number[] => readdirSync(dir).filter((one) => one.startsWith('pid-')).map((one) => Number(one.slice(4)));
  return { dir, program, answer: set, log, pids };
}

/** Whether a process is gone. */
const gone = (pid: number): boolean => {
  try { process.kill(pid, 0); return false; }
  catch { return true; }
};

const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

/** An agent over the fake, as a record of the `antigravity` row reads it, and what it logged. */
/** Options over the defaults; a key set to `undefined` is left out. */
type Over = { [K in keyof AcpOptions]?: AcpOptions[K] | undefined };

const agentOf = (agy: { dir: string }, over: Over = {}) => {
  const logged: string[] = [];
  const options: AcpOptions = {
    command: 'agy',
    args: ROW_ARGS,
    rowArgs: ROW_ARGS,
    env: { PATH: agy.dir },
    provider: 'antigravity',
    displayName: 'Antigravity',
    log: (line) => { logged.push(line); },
    ...Object.fromEntries(Object.entries(over).filter(([, value]) => value !== undefined)),
  };
  for (const [name, value] of Object.entries(over)) if (value === undefined) Reflect.deleteProperty(options, name);
  const agent = acpAgent(options);
  return { agent, logged };
};

/** A folder holding a fake `agy` that is exactly `script`. */
function fakeProgram(script: string): { dir: string; program: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-init-'));
  made.push(dir);
  const program = join(dir, 'agy');
  writeFileSync(program, script);
  chmodSync(program, 0o755);
  return { dir, program };
}

/** A record's options over a `PATH` where `agy` is the only one, and the lines it logs. */
function optionsOver(path: string, over: Over = {}): { options: AcpOptions; logged: string[] } {
  const logged: string[] = [];
  const options: AcpOptions = {
    command: 'agy',
    args: ROW_ARGS,
    rowArgs: ROW_ARGS,
    env: { PATH: path },
    provider: 'antigravity',
    displayName: 'Antigravity',
    log: (line) => { logged.push(line); },
    ...Object.fromEntries(Object.entries(over).filter(([, value]) => value !== undefined)),
  };
  for (const [name, value] of Object.entries(over)) if (value === undefined) Reflect.deleteProperty(options, name);
  return { options, logged };
}

describe.skipIf(!posix)('the initialize read', () => {
  it('spawns the program once with the row\'s arguments, asks initialize alone, and leaves no process', async () => {
    const agy = fakeAgy(AGY_ANSWER);
    const { agent } = agentOf(agy);
    await agent.probe?.();
    const log = agy.log();
    expect(log.filter((one) => one['argv'] !== undefined)).toEqual([{ argv: ROW_ARGS }]);
    expect(log.filter((one) => one['method'] !== undefined)).toEqual([{ method: 'initialize' }]);
    expect(agy.pids()).toHaveLength(1);
    await until(() => agy.pids().every(gone));
  });

  it('keeps what agy answered and nothing else, its _meta and snake-case repeats left out', async () => {
    const agy = fakeAgy(AGY_ANSWER);
    const { agent } = agentOf(agy);
    await agent.probe?.();
    expect(factsOf(agy.program)?.about).toEqual(AGY_ABOUT);
  });

  it('runs the row\'s arguments whatever a record\'s own arguments say', async () => {
    const agy = fakeAgy(AGY_ANSWER);
    const { agent } = agentOf(agy, { args: ['acp', '--record-own-flag'] });
    await agent.probe?.();
    expect(agy.log().filter((one) => one['argv'] !== undefined)).toEqual([{ argv: ROW_ARGS }]);
  });

  it('reads nothing for a record that does not run its row\'s own command', async () => {
    const agy = fakeAgy(AGY_ANSWER);
    const { agent } = agentOf(agy, { rowArgs: undefined });
    await agent.probe?.();
    expect(agy.log()).toEqual([]);
    expect(factsOf(agy.program)).toBeUndefined();
  });

  it('spawns a program once for two probes at once', async () => {
    const agy = fakeAgy(AGY_ANSWER);
    const one = agentOf(agy).agent;
    const two = agentOf(agy, { provider: 'antigravity-two' }).agent;
    await Promise.all([one.probe?.(), two.probe?.()]);
    expect(agy.log().filter((entry) => entry['method'] === 'initialize')).toHaveLength(1);
  });

  it('closes a server that never answers at the limit, and keeps the answer read before', async () => {
    const agy = fakeAgy(AGY_ANSWER);
    const { agent } = agentOf(agy);
    await agent.probe?.();
    agy.answer(undefined);
    const started = Date.now();
    expect(await readInitialize(agy.program, ROW_ARGS, { PATH: agy.dir }, 300)).toEqual({ missed: 'timed out' });
    expect(Date.now() - started).toBeLessThan(WAIT_MS);
    await until(() => agy.pids().every(gone));
    expect(factsOf(agy.program)?.about).toEqual(AGY_ABOUT);
  });

  it('says in one line why a program exited, and nothing it printed', async () => {
    const fake = fakeProgram('#!/bin/sh\necho SECRETLINE >&2\nexit 3\n');
    const { options, logged } = optionsOver(fake.dir);
    await readAndKeepAbout(options);
    expect(logged).toEqual(['Antigravity: the initialize read missed: exited with code 3']);
    expect(logged.join('\n')).not.toContain('SECRETLINE');
  });

  it('says in one line that a read timed out', async () => {
    const agy = fakeAgy(undefined);
    const { options, logged } = optionsOver(agy.dir);
    await readAndKeepAbout(options, 300);
    expect(logged).toEqual(['Antigravity: the initialize read missed: timed out']);
  });

  it('says in one line that a program could not start', async () => {
    const fake = fakeProgram('#!/nonexistent/interpreter\n');
    const { options, logged } = optionsOver(fake.dir);
    await readAndKeepAbout(options);
    expect(logged).toEqual(['Antigravity: the initialize read missed: could not start']);
  });

  it('writes one line for two records on one program, naming the record that started it', async () => {
    const agy = fakeAgy(undefined);
    const one = optionsOver(agy.dir, { displayName: 'One' });
    const two = optionsOver(agy.dir, { displayName: 'Two' });
    await Promise.all([readAndKeepAbout(one.options, 300), readAndKeepAbout(two.options, 300)]);
    expect(one.logged).toEqual(['One: the initialize read missed: timed out']);
    expect(two.logged).toEqual([]);
  });

  it('spawns two programs at once and no more, and every one of three still fills its facts', async () => {
    const fakes = [fakeAgy(AGY_ANSWER, 300), fakeAgy(AGY_ANSWER, 300), fakeAgy(AGY_ANSWER, 300)];
    await Promise.all(fakes.map((agy) => agentOf(agy).agent.probe?.()));
    const events = fakes
      .flatMap((agy) => agy.log().filter((one) => one['phase'] === 'start' || one['phase'] === 'end'))
      .map((one) => ({ at: Number(one['at']), delta: one['phase'] === 'start' ? 1 : -1 }))
      .sort((a, b) => a.at - b.at || a.delta - b.delta);
    let open = 0;
    let most = 0;
    for (const event of events) {
      open += event.delta;
      most = Math.max(most, open);
    }
    expect(most).toBe(2);
    for (const agy of fakes) expect(factsOf(agy.program)?.about).toEqual(AGY_ABOUT);
  });

  it('waits past 8 s for a cold program to answer', async () => {
    const agy = fakeAgy(AGY_ANSWER, 8500);
    const { agent } = agentOf(agy);
    await agent.probe?.();
    expect(factsOf(agy.program)?.about).toEqual(AGY_ABOUT);
  });

  it('keeps no arguments or environment of a terminal method', async () => {
    const agy = fakeAgy({
      ...AGY_ANSWER,
      authMethods: [{ id: 'tui', name: 'Sign in in a terminal', type: 'terminal', args: ['--token', 'ARGSECRET'], env: { TOKEN: 'ENVSECRET' } }],
    });
    const { agent } = agentOf(agy);
    await agent.probe?.();
    expect(factsOf(agy.program)?.about?.authMethods).toEqual([{ id: 'tui', name: 'Sign in in a terminal', type: 'terminal' }]);
    const kept = JSON.stringify(factsOf(agy.program));
    expect(kept).not.toContain('ARGSECRET');
    expect(kept).not.toContain('ENVSECRET');
  });

  it('keeps markup as the same text, with no control character, cut to its limit', async () => {
    const agy = fakeAgy({
      ...AGY_ANSWER,
      agentInfo: { name: '<img src=x onerror=alert(1)>\u001b[31m**Agy**\u202e', title: 'x'.repeat(NAME_CHARS + 50), version: '1.0\n2.0' },
      authMethods: [{ id: 'm', name: '[click](https://evil.example)', description: `<b>${'d'.repeat(DESCRIPTION_CHARS)}</b>` }],
    });
    const { agent } = agentOf(agy);
    await agent.probe?.();
    const about = factsOf(agy.program)?.about;
    expect(about?.agent?.name).toBe('<img src=x onerror=alert(1)> [31m**Agy**');
    expect(about?.agent?.title).toHaveLength(NAME_CHARS);
    expect(about?.agent?.version).toBe('1.0 2.0');
    expect(about?.authMethods[0]?.name).toBe('[click](https://evil.example)');
    expect(about?.authMethods[0]?.description).toHaveLength(DESCRIPTION_CHARS);
    expect(about?.authMethods[0]?.description?.startsWith('<b>ddd')).toBe(true);
  });

  it('says nothing the server wrote in a line it logs', async () => {
    const agy = fakeAgy(AGY_ANSWER);
    const { agent, logged } = agentOf(agy);
    await agent.probe?.();
    expect(logged.join('\n')).not.toContain('SECRETLINE');
  });
});

describe('the row\'s own arguments', () => {
  const engineOf = async (): Promise<Engine> => {
    const { options } = await loadPlugins([{ name: './packages/agent-acp/src/index.ts', options: {} }], {
      base: { path: REPO, agents: [] },
      configDir: REPO,
      cwd: REPO,
      log: () => {},
    });
    const engine = options.engines?.['acp'];
    if (engine === undefined) throw new Error('no acp engine was registered');
    return engine;
  };
  const viewOf = (id: string, config: Bag): AgentView => ({
    id, engine: 'acp', owner: 'host', name: id, description: undefined, icon: undefined, model: undefined, config,
  });

  it.skipIf(!posix)('reach a record that runs the row\'s own command, and no other', async () => {
    const engine = await engineOf();
    const agy = fakeAgy(AGY_ANSWER);
    await engine.open(viewOf('antigravity', { env: { PATH: agy.dir }, args: ['acp', '--record-own-flag'] })).probe?.();
    expect(agy.log().filter((one) => one['argv'] !== undefined)).toEqual([{ argv: ROW_ARGS }]);
    expect(factsOf(agy.program)?.about).toEqual(AGY_ABOUT);
    // A record's own command, even one on the same PATH, is never spawned for it.
    const other = join(agy.dir, 'ahpd-not-agy');
    writeFileSync(other, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${join(agy.dir, 'other-calls')}'\n`);
    chmodSync(other, 0o755);
    await engine.open(viewOf('antigravity', { command: 'ahpd-not-agy', env: { PATH: agy.dir } })).probe?.();
    await engine.open(viewOf('mine', { command: 'agy', env: { PATH: agy.dir } })).probe?.();
    expect(existsSync(join(agy.dir, 'other-calls'))).toBe(false);
    expect(agy.log().filter((one) => one['argv'] !== undefined)).toHaveLength(1);
  });
});
