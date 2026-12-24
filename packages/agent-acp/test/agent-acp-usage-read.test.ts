import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentView, Bag, Engine, ViewHandle } from '@ahpd/sdk';
import { loadPlugins } from '../../server/src/plugins.js';
import { acpAgent } from '../src/index.js';
import { loginAdapter } from '../src/adapter.js';
import { LOGIN_ADAPTER, OpenLogins } from '../src/logins.js';
import { antigravityUsageIn } from '../src/antigravity.js';
import { factsOf, forgetFacts, watchFacts } from '../src/facts.js';
import { presets } from '../src/presets.js';
import { forgetVerifications, signInStateOf } from '../src/verification.js';
import type { AcpOptions } from '../src/types.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * The usage read a row names, run by the agent's probe as the daemon user.
 *
 * The program is a script each case writes, named `agy`: each call counts
 * itself by its arguments, and `usage --json` writes the reply a case sets,
 * on stdout for an exit 0 and on stderr for any other, as the real one does.
 * No case runs `agy`.
 */

const REPO = join(import.meta.dirname, '../../..');
const LINK = 'https://accounts.google.com/v3/signin/continue?plt=FAKEplt0123456789&continue=https://developers.google.com/gemini-code-assist/auth/auth_success_gemini';
const VERIFY = { args: ['usage', '--json'], link: { hosts: ['accounts.google.com'] }, says: 'verify your account', signedOut: 'please sign in' };

/** `agy usage --json` for a signed-in, verified account, with made-up figures. */
const USAGE = JSON.stringify({
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        { name: 'Gemini Models', buckets: [{ id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.9, reset_time: '2026-12-09T16:58:15Z' }] },
        { name: 'Claude and GPT models', buckets: [{ id: '3p-5h', window: '5h', remaining_fraction: 0.25, reset_time: '2026-12-08T09:00:00Z' }] },
      ],
    },
  },
});
const WINDOWS = {
  'weekly:gemini': { remainingPercentage: 90, resetDate: '2026-12-09T16:58:15.000Z' },
  'session:claude_and_gpt': { remainingPercentage: 25, resetDate: '2026-12-08T09:00:00.000Z' },
};
const VERIFY_SAID = `Error: Eligibility check failed. Verify your account to continue.\n\nPlease verify your account in your browser to continue:\n${LINK}`;

const made: string[] = [];
beforeEach(() => { forgetFacts(); forgetVerifications(); });
afterEach(async () => {
  for (const path of made.splice(0)) await clearFolderSoon(path);
  forgetFacts();
  forgetVerifications();
});

/**
 * A folder holding a fake `agy`: `usage` and `quota` write the reply a case
 * set and exit with its code, `models` lists nothing, and every call appends
 * its first argument to `calls`.
 */
function fakeAgy(said: string, exit = 0): { dir: string; program: string; reply: (said: string, exit?: number) => void; calls: () => string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-usage-'));
  made.push(dir);
  const program = join(dir, 'agy');
  const replyFile = join(dir, 'said');
  const codeFile = join(dir, 'exit');
  const callsFile = join(dir, 'calls');
  const reply = (text: string, code = 0): void => {
    writeFileSync(replyFile, text);
    writeFileSync(codeFile, String(code));
  };
  reply(said, exit);
  writeFileSync(program, [
    '#!/bin/sh',
    // Builtins only: the record's PATH holds this folder alone.
    `printf '%s\\n' "$*" >> '${callsFile}'`,
    `read -r code < '${codeFile}'`,
    `if [ "$code" = 0 ]; then while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${replyFile}'; else while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line" >&2; done < '${replyFile}'; fi`,
    'exit "$code"',
    '',
  ].join('\n'));
  chmodSync(program, 0o755);
  const calls = (): string[] => existsSync(callsFile) ? readFileSync(callsFile, 'utf8').split('\n').filter((one) => one !== '') : [];
  return { dir, program, reply, calls };
}

/** An agent over the fake, with the `antigravity` row's verification and usage read, and what it logged. */
/** Options over the defaults; a key set to `undefined` is left out. */
type Over = { [K in keyof AcpOptions]?: AcpOptions[K] | undefined };

const agentOf = (agy: { dir: string }, over: Over = {}) => {
  const logged: string[] = [];
  const options: AcpOptions = {
    command: 'agy',
    env: { PATH: agy.dir },
    provider: 'antigravity',
    displayName: 'Antigravity',
    verify: structuredClone(VERIFY),
    usage: { args: ['usage', '--json'], parse: antigravityUsageIn },
    log: (line) => { logged.push(line); },
    ...Object.fromEntries(Object.entries(over).filter(([, value]) => value !== undefined)),
  };
  for (const [name, value] of Object.entries(over)) if (value === undefined) Reflect.deleteProperty(options, name);
  const agent = acpAgent(options);
  return { agent, logged };
};

describe.skipIf(!posix)('the usage read', () => {
  it('runs usage --json once at a probe, and the verification and the windows both come from it', async () => {
    const agy = fakeAgy(USAGE);
    const { agent } = agentOf(agy);
    let heard = 0;
    const stop = watchFacts((program) => { if (program === agy.program) heard += 1; });
    try {
      await agent.probe?.();
      expect(agy.calls()).toEqual(['usage --json']);
      expect(factsOf(agy.program)?.usage).toEqual(WINDOWS);
      expect(signInStateOf(agy.program)).toBe('ready');
      expect(heard).toBe(1);
      // The same windows again move nothing.
      await agent.probe?.();
      expect(heard).toBe(1);
    } finally {
      stop();
    }
  });

  it('keeps the windows read before when the account waits on a verification', async () => {
    const agy = fakeAgy(USAGE);
    const { agent } = agentOf(agy);
    await agent.probe?.();
    agy.reply(VERIFY_SAID, 1);
    await agent.probe?.();
    expect(factsOf(agy.program)?.usage).toEqual(WINDOWS);
    expect(signInStateOf(agy.program)).toBe('verify');
  });

  it('keeps the windows read before for output that is not agy\'s JSON', async () => {
    const agy = fakeAgy(USAGE);
    const { agent } = agentOf(agy);
    await agent.probe?.();
    agy.reply('Fetching usage...', 0);
    await agent.probe?.();
    expect(factsOf(agy.program)?.usage).toEqual(WINDOWS);
  });

  it('runs each command once where the usage and the verification name other arguments', async () => {
    const agy = fakeAgy(USAGE);
    const { agent } = agentOf(agy, { usage: { args: ['quota'], parse: antigravityUsageIn } });
    await agent.probe?.();
    expect(agy.calls().sort()).toEqual(['quota', 'usage --json']);
    expect(factsOf(agy.program)?.usage).toEqual(WINDOWS);
  });

  it('keeps no windows for a row with no usage read', async () => {
    const agy = fakeAgy(USAGE);
    const { agent } = agentOf(agy, { usage: undefined });
    await agent.probe?.();
    expect(agy.calls()).toEqual(['usage --json']);
    expect(factsOf(agy.program)).toBeUndefined();
  });

  it('runs the row\'s declaration for an acp-login connector that names the row, with the connector\'s environment', async () => {
    const agy = fakeAgy(USAGE);
    const logins = new OpenLogins(() => Date.parse('2026-12-08T08:00:00.000Z'));
    const shown: unknown[] = [];
    const view: ViewHandle = { showView: () => {}, setViewData: (_path, data) => { shown.push(data); }, clearView: () => {} };
    const adapter = loginAdapter(logins, { childEnv: () => ({ PATH: agy.dir }) });
    const stop = adapter.open({ id: 'agy-1', adapter: LOGIN_ADAPTER, owner: 'host', config: { env: { HOME: agy.dir }, preset: 'antigravity' } }, view);
    try {
      const end = Date.now() + 5_000;
      while (shown.length === 0 && Date.now() < end) await new Promise((resolve) => { setTimeout(resolve, 10); });
      expect(agy.calls()).toEqual(['usage --json']);
      expect(shown.at(-1)).toMatchObject({ windows: [{ name: 'Weekly: gemini', left: 90 }, { name: 'Session: claude and gpt', left: 25 }] });
    } finally {
      stop?.();
    }
  });

  it('says nothing the program wrote in a line it logs', async () => {
    const agy = fakeAgy(USAGE);
    const { agent, logged } = agentOf(agy);
    await agent.probe?.();
    agy.reply(VERIFY_SAID, 1);
    await agent.probe?.();
    const text = logged.join('\n');
    expect(text).not.toContain('gemini');
    expect(text).not.toContain('FAKEplt');
    expect(text).not.toContain('Eligibility');
  });
});

describe('the row that names a usage read', () => {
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

  it('is antigravity\'s alone, with agy usage --json', () => {
    expect(presets['antigravity']?.usage?.args).toEqual(['usage', '--json']);
    expect(presets['antigravity']?.usage?.parse(USAGE)).toEqual(WINDOWS);
    expect(Object.entries(presets).filter(([, row]) => row.usage !== undefined).map(([id]) => id)).toEqual(['antigravity']);
  });

  it.skipIf(!posix)('reaches a record that runs the row\'s own command, and no other', async () => {
    const engine = await engineOf();
    const agy = fakeAgy(USAGE);
    await engine.open(viewOf('antigravity', { env: { PATH: agy.dir } })).probe?.();
    expect(factsOf(agy.program)?.usage).toEqual(WINDOWS);
    forgetFacts();
    // Another program, found on the same PATH, is not the row's, so the row's reads do not run.
    const other = join(agy.dir, 'ahpd-not-agy');
    writeFileSync(other, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${join(agy.dir, 'other-calls')}'\n`);
    chmodSync(other, 0o755);
    await engine.open(viewOf('antigravity', { command: 'ahpd-not-agy', env: { PATH: agy.dir } })).probe?.();
    expect(existsSync(join(agy.dir, 'other-calls'))).toBe(false);
    expect(factsOf(other)).toBeUndefined();
  });
});
