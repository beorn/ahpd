import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentView, Bag, Emit, Engine, Session } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { loadPlugins } from '../../server/src/plugins.js';
import { acpAgent } from '../src/index.js';
import { presets } from '../src/presets.js';
import { forgetVerifications, readVerification, verificationSentence } from '../src/verification.js';
import type { AcpOptions } from '../src/types.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * An Antigravity account Google has not verified.
 *
 * The program is a script each case writes, named `agy`: `agy usage --json`
 * prints the shape the real one printed on 2026-12-08, and any other call
 * serves ACP through the scripted fixture, whose `agyverify` prompt answers
 * with the one chunk the real one sent. No case runs `agy`.
 */

const REPO = join(import.meta.dirname, '../../..');
const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));
/** agy's verification link, with made-up values. */
const LINK = 'https://accounts.google.com/v3/signin/continue?plt=FAKEplt0123456789&continue=https://developers.google.com/gemini-code-assist/auth/auth_success_gemini&sarp=1&scc=1&flowName=GlifWebSignIn&authuser=0';
const SHAPE = { args: ['usage', '--json'], link: { hosts: ['accounts.google.com'] }, says: 'verify your account', signedOut: 'please sign in' };

const made: string[] = [];
const started: Session[] = [];
beforeEach(() => { forgetVerifications(); });
afterEach(async () => {
  for (const session of started.splice(0)) await session.close();
  for (const path of made.splice(0)) await clearFolderSoon(path);
  forgetVerifications();
});

const scratch = (): string => {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-verify-'));
  made.push(path);
  return path;
};

/** What `agy usage --json` writes on stderr for an account that waits, around `link`. */
const usageSaid = (link: string, says = 'Verify your account to continue.'): string => [
  `Error: Eligibility check failed: Your current account is not eligible for Antigravity. ${says}`,
  '',
  'Alternatively, try signing in with another personal Google account.',
  '',
  'Please verify your account in your browser to continue:',
  link,
].join('\n');

/**
 * A folder holding a fake `agy`: `usage` prints `said` on stderr and exits
 * `exit`, and anything else is the ACP fixture with Antigravity's extensions.
 * The usage reply is read from a file, so a case can change it.
 */
function fakeAgy(said: string, exit = 1): { dir: string; program: string; reply: (said: string, exit?: number) => void } {
  const dir = scratch();
  const program = join(dir, 'agy');
  const replyFile = join(dir, 'usage-said');
  const codeFile = join(dir, 'usage-exit');
  const reply = (text: string, code = 1): void => {
    writeFileSync(replyFile, text);
    writeFileSync(codeFile, String(code));
  };
  reply(said, exit);
  writeFileSync(program, [
    '#!/bin/sh',
    // Builtins only: the record's PATH holds this folder alone.
    `if [ "$1" = usage ]; then while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line" >&2; done < '${replyFile}'; read -r code < '${codeFile}'; exit "$code"; fi`,
    `exec '${process.execPath}' '${FIXTURE}' --antigravity "$@"`,
    '',
  ].join('\n'));
  chmodSync(program, 0o755);
  return { dir, program, reply };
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

/** An agent over the fake, a session of it, and what both said. */
async function opened(said: string, over: Partial<AcpOptions> = {}, verifies = true) {
  const agy = fakeAgy(said);
  const actions: Bag[] = [];
  const logged: string[] = [];
  const emit: Emit = (_channel, action) => { actions.push(action as Bag); };
  const agent = acpAgent({
    command: 'agy',
    env: { PATH: agy.dir, ACP_LOG: join(agy.dir, 'requests.jsonl') },
    provider: 'antigravity',
    displayName: 'Antigravity',
    ...(verifies ? { verify: structuredClone(SHAPE) } : {}),
    log: (line) => { logged.push(line); },
    ...over,
  });
  let told = 0;
  agent.probeChanged?.(() => { told += 1; });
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
  return { agy, agent, actions, logged, turn, told: () => told };
}

describe.skipIf(!posix)('the verification reader', () => {
  it('reads the link at accounts.google.com after the row\'s words', async () => {
    const { program } = fakeAgy(usageSaid(LINK));
    expect(await readVerification(program, SHAPE, {})).toEqual({ verified: false, link: LINK });
  });

  it('answers verified for an exit 0, with no link', async () => {
    const { program } = fakeAgy('{"status":"SUCCESS"}', 0);
    expect(await readVerification(program, SHAPE, {})).toEqual({ verified: true });
  });

  for (const [why, link] of [
    ['plain http', LINK.replace('https:', 'http:')],
    ['another host', LINK.replace('accounts.google.com', 'evil.example')],
    ['a host that ends with an allowed one', LINK.replace('accounts.google.com', 'accounts.google.com.evil.example')],
    ['a host that starts with an allowed one', LINK.replace('accounts.google.com', 'evil-accounts.google.com')],
    ['a user name', LINK.replace('https://', 'https://someone@')],
    ['a port', LINK.replace('accounts.google.com', 'accounts.google.com:8443')],
  ] as const) {
    it(`never answers a link at ${why}`, async () => {
      const { program } = fakeAgy(usageSaid(link));
      expect(await readVerification(program, SHAPE, {})).toEqual({ verified: false });
    });
  }

  it('answers no link from output that does not say the account waits on a verification', async () => {
    const { program } = fakeAgy(`Error: Authentication required. Open this link in a browser to log in with Google:\n${LINK}`);
    expect(await readVerification(program, SHAPE, {})).toEqual({ verified: false });
  });

  it('answers no link and no verification for a program that does not run', async () => {
    expect(await readVerification(join(scratch(), 'no-such-agy'), SHAPE, {})).toEqual({ verified: false });
  });
});

describe.skipIf(!posix)('a turn that meets a verification', () => {
  it('ends authRequired with the sentence, and the link in _meta and not in the message', async () => {
    const { agent, actions, turn, told } = await opened(usageSaid(LINK));
    const end = await turn('t1', 'agyverify');
    expect(end.type).toBe('chat/error');
    const error = (end['part'] as Bag)['error'] as Bag;
    expect(error).toEqual({
      errorType: 'authRequired',
      message: verificationSentence('Antigravity'),
      _meta: { 'x-ahpd.link': LINK },
    });
    // agy's two words never reach the chat as an answer.
    const streamed = actions.filter((one) => one.type !== 'chat/error').map((one) => JSON.stringify(one)).join('\n');
    expect(streamed).not.toContain('Verification Required');
    // The agent's row says it, and the host was told.
    expect(agent.verifier?.()?.pending).toBe(verificationSentence('Antigravity'));
    expect(told()).toBe(1);
  });

  it('clears it when a later turn completes, and tells the host again', async () => {
    const { agent, turn, told } = await opened(usageSaid(LINK));
    await turn('t1', 'agyverify');
    expect(agent.verifier?.()?.pending).toBeDefined();
    expect((await turn('t2', 'hello')).type).toBe('chat/turnComplete');
    expect(agent.verifier?.()?.pending).toBeUndefined();
    expect(told()).toBe(2);
  });

  it('ends with no link when the page is at a host the row does not name', async () => {
    const { agent, turn } = await opened(usageSaid(LINK.replace('accounts.google.com', 'evil.example')));
    const error = ((await turn('t1', 'agyverify'))['part'] as Bag)['error'] as Bag;
    expect(error).toEqual({ errorType: 'authRequired', message: verificationSentence('Antigravity') });
    // Without a page to open, nothing says the account waits.
    expect(agent.verifier?.()?.pending).toBeUndefined();
  });

  it('writes the link in no line it logs', async () => {
    const { turn, logged, agent } = await opened(usageSaid(LINK));
    await turn('t1', 'agyverify');
    await agent.verifier?.()?.read();
    await agent.probe?.();
    expect(logged.join('\n')).not.toContain('accounts.google.com');
    expect(logged.join('\n')).not.toContain('FAKEplt');
  });

  it('reads the verification at a probe, and a read that exits 0 clears it', async () => {
    const { agent, agy, told } = await opened(usageSaid(LINK));
    expect(await agent.probe?.()).toEqual({ models: [], customizations: [], commands: [] });
    expect(agent.verifier?.()?.pending).toBe(verificationSentence('Antigravity'));
    expect(await agent.verifier?.()?.read()).toEqual({ verified: false, link: LINK });
    agy.reply('{"status":"SUCCESS"}', 0);
    expect(await agent.verifier?.()?.read()).toEqual({ verified: true });
    expect(agent.verifier?.()?.pending).toBeUndefined();
    expect(told()).toBe(2);
  });

  it('reads nothing for a record with no verification', async () => {
    const { agent, turn } = await opened(usageSaid(LINK), {}, false);
    expect(agent.verifier?.()).toBeUndefined();
    const error = ((await turn('t1', 'agyverify'))['part'] as Bag)['error'] as Bag;
    expect(error).toEqual({ errorType: 'authRequired', message: verificationSentence('Antigravity') });
  });
});

describe('the row that names a verification', () => {
  /** The `acp` engine of one load of the plugin. */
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

  it('is antigravity\'s alone, with agy usage --json and accounts.google.com', () => {
    expect(presets['antigravity']?.verify).toEqual(SHAPE);
    expect(Object.entries(presets).filter(([, row]) => row.verify !== undefined).map(([id]) => id)).toEqual(['antigravity']);
  });

  it.skipIf(!posix)('reaches a record that runs the row\'s own command, and no other', async () => {
    const engine = await engineOf();
    const found = fakeAgy(usageSaid(LINK)).dir;
    expect(engine.open(viewOf('antigravity', { env: { PATH: found } })).verifier?.()).toMatchObject({ pending: undefined });
    // Another program, found on the same PATH, is not the row's.
    const other = join(found, 'ahpd-not-agy');
    writeFileSync(other, '#!/bin/sh\n');
    chmodSync(other, 0o755);
    expect(engine.open(viewOf('antigravity', { command: 'ahpd-not-agy', env: { PATH: found } })).verifier?.()).toBeUndefined();
    // A record's own text is never a verification.
    expect(engine.open(viewOf('mine', { command: 'agy', env: { PATH: found }, verify: SHAPE })).verifier?.()).toBeUndefined();
  });
});
