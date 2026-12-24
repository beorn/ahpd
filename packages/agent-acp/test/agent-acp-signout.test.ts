import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Bag } from '@ahpd/sdk';
import { acpAgent } from '../src/index.js';
import { factsOf, forgetFacts } from '../src/facts.js';
import { signOutOf, signOutProgram } from '../src/signout.js';
import { forgetVerifications } from '../src/verification.js';
import type { AcpOptions } from '../src/types.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * The sign-out an agent's row offers and runs.
 *
 * The program is a script each case writes, named `agy`: `agy acp ...` runs a
 * small ACP server that logs its arguments and each method it is asked, and
 * answers `initialize` from a file and `logout` from another. No case runs
 * `agy`, and no case signs a real account out.
 */

const ROW_ARGS = ['acp', '--process-per-session'];

/** An `initialize` answer that advertises ACP `logout`. */
const ANSWER_WITH_LOGOUT = {
  protocolVersion: 1,
  agentCapabilities: { loadSession: true, auth: { logout: {} } },
  agentInfo: { name: 'A Fake', version: '2.0' },
  authMethods: [{ id: 'oauth-personal', name: 'Log in', type: 'agent' }],
};

/** The server `agy acp` runs: it logs, and answers `initialize` and `logout` from files. */
const SERVER = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const [dir] = process.argv.slice(2);
const log = (entry) => appendFileSync(dir + '/log.jsonl', JSON.stringify(entry) + '\\n');
writeFileSync(dir + '/pid-' + process.pid, '');
log({ argv: process.argv.slice(3) });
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
    if (message.method === 'initialize') {
      const answer = existsSync(dir + '/answer.json') ? JSON.parse(readFileSync(dir + '/answer.json', 'utf8')) : null;
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: answer }) + '\\n');
    } else if (message.method === 'logout') {
      const answer = existsSync(dir + '/logout.json') ? JSON.parse(readFileSync(dir + '/logout.json', 'utf8')) : { result: {} };
      if (answer.exit !== undefined) process.exit(answer.exit);
      if (answer.silent === true) continue;
      if (answer.error !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: answer.error }) + '\\n');
      else process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: answer.result }) + '\\n');
    }
  }
});
process.stdin.on('end', () => {
  log({ at: Date.now(), phase: 'end' });
  process.exit(0);
});
`;

const made: string[] = [];
beforeEach(() => { forgetFacts(); forgetVerifications(); });
afterEach(async () => {
  for (const path of made.splice(0)) await clearFolderSoon(path);
  forgetFacts();
  forgetVerifications();
});

/** A folder holding a fake `agy` whose server answers `answer` to `initialize` and `logout` to `logout`. */
function fakeAgy(answer: unknown, logout: unknown = { result: {} }): { dir: string; program: string; log: () => Bag[]; pids: () => number[] } {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-signout-'));
  made.push(dir);
  const program = join(dir, 'agy');
  writeFileSync(join(dir, 'server.mjs'), SERVER);
  writeFileSync(join(dir, 'answer.json'), JSON.stringify(answer));
  writeFileSync(join(dir, 'logout.json'), JSON.stringify(logout));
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
  return { dir, program, log, pids };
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

/** The methods the servers were asked, in order, across every process this folder ran. */
const methods = (agy: { log: () => Bag[] }): unknown[] =>
  agy.log().filter((one) => one['method'] !== undefined).map((one) => one['method']);

/** The arguments each server was started with. */
const argvs = (agy: { log: () => Bag[] }): unknown[] =>
  agy.log().filter((one) => one['argv'] !== undefined).map((one) => one['argv']);

type Over = { [K in keyof AcpOptions]?: AcpOptions[K] | undefined };

/** An agent over the fake, as a record of a row reads it. */
const agentOf = (agy: { dir: string }, over: Over = {}) => {
  const options: AcpOptions = {
    command: 'agy',
    args: ROW_ARGS,
    rowArgs: ROW_ARGS,
    env: { PATH: agy.dir },
    provider: 'antigravity',
    displayName: 'Antigravity',
    log: () => {},
    ...Object.fromEntries(Object.entries(over).filter(([, value]) => value !== undefined)),
  };
  for (const [name, value] of Object.entries(over)) if (value === undefined) Reflect.deleteProperty(options, name);
  return acpAgent(options);
};

/** A folder holding a fake `agy` that is exactly `script`. */
function fakeProgram(script: string): { dir: string; program: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-signout-'));
  made.push(dir);
  const program = join(dir, 'agy');
  writeFileSync(program, script);
  chmodSync(program, 0o755);
  return { dir, program };
}

describe.skipIf(!posix)('the sign-out', () => {
  it('is offered only once a read says the program takes logout', async () => {
    const agy = fakeAgy(ANSWER_WITH_LOGOUT);
    const agent = agentOf(agy);
    expect(agent.signOut?.()).toBeUndefined();
    await agent.probe?.();
    expect(agent.signOut?.()).toBeDefined();
  });

  it('is offered for no answer that omits the capability, or nulls it', async () => {
    const omitted = fakeAgy({ protocolVersion: 1, agentCapabilities: {} });
    await agentOf(omitted).probe?.();
    expect(agentOf(omitted).signOut?.()).toBeUndefined();
    const nulled = fakeAgy({ protocolVersion: 1, agentCapabilities: { auth: { logout: null } } });
    await agentOf(nulled).probe?.();
    expect(agentOf(nulled).signOut?.()).toBeUndefined();
    expect(factsOf(nulled.program)?.about?.capabilities.auth.logout).toBe(false);
  });

  it('runs the row\'s own arguments: initialize, then logout, then the process is gone', async () => {
    const agy = fakeAgy(ANSWER_WITH_LOGOUT);
    const agent = agentOf(agy, { args: ['acp', '--record-own-flag'] });
    await agent.probe?.();
    const run = agent.signOut?.()?.run();
    expect(await run).toEqual({ ok: true });
    expect(argvs(agy)).toEqual([ROW_ARGS, ROW_ARGS]);
    expect(methods(agy)).toEqual(['initialize', 'initialize', 'logout']);
    expect(agy.pids()).toHaveLength(2);
    await until(() => agy.pids().every(gone));
  });

  it('answers refused for a server that refuses, and keeps its words out', async () => {
    const agy = fakeAgy(ANSWER_WITH_LOGOUT, { error: { code: -32000, message: 'TOKEN-SECRET-LOGOUT' } });
    const read = await signOutProgram(agy.program, ROW_ARGS, { PATH: agy.dir });
    expect(read).toEqual({ ok: false, reason: 'refused' });
    expect(JSON.stringify(read)).not.toContain('TOKEN-SECRET-LOGOUT');
    await until(() => agy.pids().every(gone));
  });

  it('answers how a program exited that goes instead of signing out', async () => {
    const agy = fakeAgy(ANSWER_WITH_LOGOUT, { exit: 4 });
    expect(await signOutProgram(agy.program, ROW_ARGS, { PATH: agy.dir })).toEqual({ ok: false, reason: 'exited with code 4' });
    await until(() => agy.pids().every(gone));
  });

  it('answers timed out for a logout that never comes, at the limit', async () => {
    const agy = fakeAgy(ANSWER_WITH_LOGOUT, { silent: true });
    const started = Date.now();
    expect(await signOutProgram(agy.program, ROW_ARGS, { PATH: agy.dir }, 300)).toEqual({ ok: false, reason: 'timed out' });
    expect(Date.now() - started).toBeLessThan(WAIT_MS);
    await until(() => agy.pids().every(gone));
  });

  it('answers could not start for a program the host cannot run', async () => {
    const fake = fakeProgram('#!/nonexistent/interpreter\n');
    expect(await signOutProgram(fake.program, ROW_ARGS, { PATH: fake.dir })).toEqual({ ok: false, reason: 'could not start' });
  });

  it('runs nothing for a record that does not run its row\'s own command', async () => {
    const agy = fakeAgy(ANSWER_WITH_LOGOUT);
    const agent = agentOf(agy, { rowArgs: undefined });
    await agent.probe?.();
    expect(signOutOf({ command: 'agy', args: ROW_ARGS, env: { PATH: agy.dir }, provider: 'antigravity' })).toBeUndefined();
    expect(agy.log()).toEqual([]);
  });
});
