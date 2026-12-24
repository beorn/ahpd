import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Bag, Connector, Emit, Session } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { acpAgent } from '../src/index.js';
import { LOGIN_ADAPTER, OpenLogins } from '../src/logins.js';
import { presets } from '../src/presets.js';
import { forgetVerifications } from '../src/verification.js';
import type { AcpOptions } from '../src/types.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * Where an Antigravity agent's sign-in stands, as its row says it.
 *
 * The program is a script each case writes, named `agy`: `agy usage --json`
 * prints what a case sets, in the shapes the real one printed on 2026-12-08
 * signed in, signed out and waiting on a verification, and any other call
 * serves ACP through the scripted fixture. No case runs `agy`.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));
/** agy's verification link, with made-up values. */
const LINK = 'https://accounts.google.com/v3/signin/continue?plt=FAKEplt0123456789&continue=https://developers.google.com/gemini-code-assist/auth/auth_success_gemini&flowName=GlifWebSignIn&authuser=0';
/** What `agy usage --json` writes for an account that waits on a verification. */
const WAITS = `Error: Eligibility check failed: Your current account is not eligible for Antigravity. Verify your account to continue.\n\nPlease verify your account in your browser to continue:\n${LINK}`;
/** What it writes signed out, read with an empty HOME on 2026-12-08. */
const SIGNED_OUT = 'Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.';
const LOGIN = { args: ['acp', '--login'], link: { hosts: ['accounts.google.com'] }, code: true };
const VERIFY = { args: ['usage', '--json'], link: { hosts: ['accounts.google.com'] }, says: 'verify your account', signedOut: 'please sign in' };

const made: string[] = [];
const started: Session[] = [];
beforeEach(() => { forgetVerifications(); });
afterEach(async () => {
  for (const session of started.splice(0)) await session.close();
  for (const path of made.splice(0)) await clearFolderSoon(path);
  forgetVerifications();
});

const scratch = (): string => {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-sign-in-'));
  made.push(path);
  return path;
};

/**
 * A folder holding a fake `agy`: `usage` prints what `reply` last set on
 * stderr and exits with its code, or kills itself while a `usage-kill` file
 * is there, and anything else is the ACP fixture with Antigravity's
 * extensions and the arguments a record names.
 */
function fakeAgy(): { dir: string; reply: (said: string, exit?: number) => void; killed: (on: boolean) => void } {
  const dir = scratch();
  const program = join(dir, 'agy');
  const replyFile = join(dir, 'usage-said');
  const codeFile = join(dir, 'usage-exit');
  const killFile = join(dir, 'usage-kill');
  const reply = (text: string, code = 1): void => {
    writeFileSync(replyFile, text);
    writeFileSync(codeFile, String(code));
  };
  const killed = (on: boolean): void => {
    if (on) writeFileSync(killFile, '');
    else if (existsSync(killFile)) rmSync(killFile);
  };
  reply('{"status":"SUCCESS"}', 0);
  writeFileSync(program, [
    '#!/bin/sh',
    // Builtins only: the record's PATH holds this folder alone.
    `if [ "$1" = usage ]; then [ -f '${killFile}' ] && kill -9 $$; while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line" >&2; done < '${replyFile}'; read -r code < '${codeFile}'; exit "$code"; fi`,
    `exec '${process.execPath}' '${FIXTURE}' --antigravity "$@"`,
    '',
  ].join('\n'));
  chmodSync(program, 0o755);
  return { dir, reply, killed };
}

const endingsOf = (actions: Bag[]): Bag[] => actions.filter((action) =>
  action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled' || action.type === 'chat/error');

const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

/** An agent over the fake whose row names a login and a verification, and what it told the host. */
function agentOver(over: Partial<AcpOptions> = {}, withLogin = true) {
  const agy = fakeAgy();
  const agent = acpAgent({
    command: 'agy',
    env: { PATH: agy.dir, ACP_LOG: join(agy.dir, 'requests.jsonl') },
    provider: 'antigravity',
    displayName: 'Antigravity',
    ...(withLogin ? { login: structuredClone(LOGIN) } : {}),
    verify: structuredClone(VERIFY),
    ...over,
  });
  let told = 0;
  agent.probeChanged?.(() => { told += 1; });
  const state = () => agent.signIn?.()?.state;
  return { agy, agent, state, told: () => told };
}

/** A session of an agent, and a way to run one turn on it. */
async function sessionOf(agent: ReturnType<typeof acpAgent>) {
  const actions: Bag[] = [];
  const emit: Emit = (_channel, action) => { actions.push(action as Bag); };
  const session = await agent.create({
    uri: 'ahp-session:/agy',
    chatUri: 'ahp-chat:/agy',
    settings: {},
    schema: () => ({ type: 'object', properties: {} }),
    emit,
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    trusted: () => true,
  });
  started.push(session);
  const turn = async (turnId: string, text: string): Promise<Bag> => {
    const before = endingsOf(actions).length;
    session.sendMessage(turnId, text);
    await until(() => endingsOf(actions).length > before);
    return endingsOf(actions)[before] as Bag;
  };
  return { turn };
}

describe.skipIf(!posix)('where an agent\'s sign-in stands', () => {
  it('says nothing before anything has been read, and nothing for a row with no login', () => {
    const { agent, state } = agentOver();
    expect(agent.signIn?.()).toMatchObject({ state: undefined });
    expect(state()).toBeUndefined();
    const { agent: plain } = agentOver({}, false);
    expect(plain.signIn?.()).toBeUndefined();
  });

  it('says verify when a read finds the verification page, and the verifier says it waits', async () => {
    const { agy, agent, state, told } = agentOver();
    agy.reply(WAITS);
    await agent.probe?.();
    expect(state()).toBe('verify');
    expect(agent.verifier?.()?.pending).toBeDefined();
    expect(told()).toBe(1);
  });

  it('says ready when a verify read exits 0, and the verification is gone', async () => {
    const { agy, agent, state, told } = agentOver();
    agy.reply(WAITS);
    await agent.probe?.();
    agy.reply('{"status":"SUCCESS"}', 0);
    expect(await agent.verifier?.()?.read()).toEqual({ verified: true });
    expect(state()).toBe('ready');
    expect(agent.verifier?.()?.pending).toBeUndefined();
    expect(told()).toBe(2);
  });

  it('says ready when a check finds no failure, and required when the read says to sign in', async () => {
    const { agy, agent, state } = agentOver();
    await agent.probe?.();
    expect(state()).toBe('ready');
    agy.reply(SIGNED_OUT);
    await agent.probe?.();
    expect(state()).toBe('required');
    // A read that exits 1 with neither the sign-in words nor a verification found no failure of the sign-in.
    agy.reply('Error: fetch failed');
    await agent.probe?.();
    expect(state()).toBe('ready');
  });

  it('moves nothing for a read that could not end, or says the verification words with no page', async () => {
    const { agy, agent, state } = agentOver();
    agy.reply(SIGNED_OUT);
    await agent.probe?.();
    expect(state()).toBe('required');
    agy.killed(true);
    await agent.probe?.();
    expect(state()).toBe('required');
    agy.killed(false);
    agy.reply('Error: Verify your account to continue.');
    await agent.probe?.();
    expect(state()).toBe('required');
  });

  it('says required when a turn meets ACP auth_required, and ready once a turn completes', async () => {
    const { agent, state, told } = agentOver();
    const { turn } = await sessionOf(agent);
    const end = await turn('t1', 'reauth');
    expect(end.type).toBe('chat/error');
    expect(((end['part'] as Bag)['error'] as Bag)['errorType']).toBe('authRequired');
    expect(state()).toBe('required');
    expect((await turn('t2', 'hello')).type).toBe('chat/turnComplete');
    expect(state()).toBe('ready');
    expect(told()).toBe(2);
  });

  it('says required when the server refuses the sign-in a turn sends, and keeps the turn\'s error', async () => {
    const { agent, state } = agentOver({ args: ['--signin-fails'], authenticate: { methodId: 'api-key' } });
    const { turn } = await sessionOf(agent);
    const end = await turn('t1', 'hello');
    expect(end.type).toBe('chat/error');
    expect(((end['part'] as Bag)['error'] as Bag)).toMatchObject({ errorType: 'sendFailed', message: expect.stringContaining('sign-in with api-key failed') });
    expect(state()).toBe('required');
  });

  it('says verify, not required, when a turn meets the verification', async () => {
    const { agy, agent, state } = agentOver();
    agy.reply(WAITS);
    const { turn } = await sessionOf(agent);
    const end = await turn('t1', 'agyverify');
    expect(((end['part'] as Bag)['error'] as Bag)['errorType']).toBe('authRequired');
    expect(state()).toBe('verify');
  });

  it('notes what a sign-in found, and tells the host', () => {
    const { agent, state, told } = agentOver();
    agent.signIn?.()?.note('required');
    expect(state()).toBe('required');
    agent.signIn?.()?.note('ready');
    expect(state()).toBe('ready');
    // A note that moves nothing tells nobody.
    agent.signIn?.()?.note('ready');
    expect(told()).toBe(2);
  });

  it('is shared by every record that runs the same program', async () => {
    const { agy, agent } = agentOver();
    const other = acpAgent({
      command: 'agy', env: { PATH: agy.dir }, provider: 'antigravity-2', login: structuredClone(LOGIN), verify: structuredClone(VERIFY),
    });
    agy.reply(SIGNED_OUT);
    await agent.probe?.();
    expect(other.signIn?.()?.state).toBe('required');
  });

  it('moves nothing for a turn that runs on an acp-login connector', async () => {
    const logins = new OpenLogins();
    logins.opened({
      id: 'bad-agy',
      adapter: LOGIN_ADAPTER,
      owner: 'host',
      config: {
        variable: 'GEMINI_API_KEY',
        value: 'AIzaSyFakeKey',
        env: { ACP_TEST_FAIL_PROMPT: 'inline:generating and executing: Error 400, Message: API key not valid, Reason: API_KEY_INVALID' },
      },
    } as Connector);
    const { agent, state } = agentOver({ logins: ['bad-agy'], agentLogins: { open: logins, owner: () => 'host' } });
    const { turn } = await sessionOf(agent);
    const end = await turn('t1', 'hello');
    expect(((end['part'] as Bag)['error'] as Bag)['errorType']).toBe('authRequired');
    expect(state()).toBeUndefined();
  });
});

describe('the antigravity row', () => {
  it('names the words agy says signed out', () => {
    expect(presets['antigravity']?.verify?.signedOut).toBe('please sign in');
    expect(SIGNED_OUT.toLowerCase()).toContain('please sign in');
    // The words of a verification are not the words of a sign-in.
    expect(WAITS.toLowerCase()).not.toContain('please sign in');
  });
});
