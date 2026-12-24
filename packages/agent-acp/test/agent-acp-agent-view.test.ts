import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentView, Bag, Connector, Engine, PluginView, Session, ViewHandle } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { loadPlugins } from '../../server/src/plugins.js';
import { acpAgent } from '../src/index.js';
import { factsOf, forgetFacts } from '../src/facts.js';
import { LOGIN_ADAPTER, OpenLogins } from '../src/logins.js';
import { forgetVerifications, noteSignIn } from '../src/verification.js';
import { AGENT_VIEW } from '../src/views.js';
import type { AcpOptions } from '../src/types.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * An ACP agent's `main` view: what its program is, its sign-in, its account
 * and usage, above its logins.
 *
 * The program is a script each case writes, named `agy`: `agy acp ...` is a
 * small ACP server that answers `initialize` with the answer a case wrote,
 * `agy usage --json` writes agy's usage JSON, `agy models` lists two models,
 * and each call appends its first argument to `calls`. No case runs `agy`.
 */

const REPO = join(import.meta.dirname, '../../..');
const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

/** The kinds ahpw draws, as `VIEW_KINDS` in its `src/resources/plugins/view.ts` lists them at `c634fc8`. */
const AHPW_KINDS = new Set(['Text', 'Link', 'Button', 'Card', 'Row', 'Column', 'List', 'Divider', 'Icon', 'Progress', 'DateTime', 'KeyValue']);

/** agy's own `initialize` answer, read on 2026-12-08. */
const AGY_ANSWER = {
  protocolVersion: 1,
  agentCapabilities: {
    loadSession: true,
    promptCapabilities: { image: true, audio: false, embeddedContext: true },
    sessionCapabilities: { resume: {}, close: {}, load: {}, list: {}, additionalDirectories: {}, fork: {} },
    mcpCapabilities: { http: true },
    auth: { logout: {} },
  },
  agentInfo: { name: 'Antigravity ACP Server', version: '1.5.25' },
  authMethods: [
    { id: 'oauth-personal', name: 'Log in with Google', description: 'Log in with your Google account' },
    { id: 'gemini-api-key', name: 'Gemini API key', description: 'Use an API key with Gemini Developer API' },
  ],
};

/** `agy usage --json` for a signed-in, verified account, with made-up figures. */
const USAGE = JSON.stringify({
  status: 'SUCCESS',
  command: { name: 'usage', data: { groups: [{ name: 'Gemini Models', buckets: [{ id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.9, reset_time: '2026-12-09T16:58:15Z' }] }] } },
});

/** The server `agy acp` runs: it answers `initialize` from a file, and nothing else. */
const SERVER = `
import { readFileSync } from 'node:fs';
const [dir] = process.argv.slice(2);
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
    if (message.method !== 'initialize') continue;
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: JSON.parse(readFileSync(dir + '/answer.json', 'utf8')) }) + '\\n');
  }
});
process.stdin.on('end', () => process.exit(0));
`;

const made: string[] = [];
const started: Session[] = [];
beforeEach(() => { forgetFacts(); forgetVerifications(); });
afterEach(async () => {
  for (const session of started.splice(0)) await session.close();
  for (const path of made.splice(0)) await clearFolderSoon(path);
  forgetFacts();
  forgetVerifications();
});

const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-view-'));
  made.push(dir);
  return dir;
};

/** A folder holding a fake program named `name`, as the module's comment says. */
function fakeAgy(answer: unknown = AGY_ANSWER, name = 'agy'): { dir: string; program: string; calls: () => string[] } {
  const dir = scratch();
  const program = join(dir, name);
  writeFileSync(join(dir, 'server.mjs'), SERVER);
  writeFileSync(join(dir, 'answer.json'), JSON.stringify(answer));
  writeFileSync(join(dir, 'usage.json'), USAGE);
  const callsFile = join(dir, 'calls');
  writeFileSync(program, [
    '#!/bin/sh',
    `printf '%s\\n' "$1" >> '${callsFile}'`,
    `if [ "$1" = acp ]; then exec '${process.execPath}' '${join(dir, 'server.mjs')}' '${dir}'; fi`,
    `if [ "$1" = usage ]; then while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${join(dir, 'usage.json')}'; exit 0; fi`,
    `if [ "$1" = models ]; then printf 'gemini-4-neon-high\\tGemini 4 Neon (High)\\n'; exit 0; fi`,
    'exit 1',
    '',
  ].join('\n'));
  chmodSync(program, 0o755);
  const calls = (): string[] => existsSync(callsFile) ? readFileSync(callsFile, 'utf8').split('\n').filter((one) => one !== '') : [];
  return { dir, program, calls };
}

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

/** A view handle that keeps what was shown and every data it was set to. */
const handle = (): { view: ViewHandle; shown: () => PluginView | undefined; sets: { path: string; value: unknown }[]; data: () => Bag } => {
  let shown: PluginView | undefined;
  let data: Bag = {};
  const sets: { path: string; value: unknown }[] = [];
  return {
    view: {
      showView: (view) => { shown = view; data = (view.dataModel ?? {}) as Bag; },
      setViewData: (path, value) => {
        sets.push({ path, value });
        if (path === '/') data = value as Bag;
        else data = { ...data, [path.slice(1)]: value };
      },
      clearView: () => {},
    },
    shown: () => shown,
    sets,
    data: () => data,
  };
};

const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

/** The lines an agent's data draws, as `label: value`. */
const linesOf = (data: Bag): string[] => (data['about'] as { label: string; value: string }[]).map((one) => `${one.label}: ${one.value}`);

describe.skipIf(!posix)('an ACP agent\'s view', () => {
  it('shows the program\'s lines, its sign-in methods and its usage windows from agy\'s answers', async () => {
    const engine = await engineOf();
    const agy = fakeAgy();
    const shown = handle();
    const agent = engine.open(viewOf('antigravity', { env: { PATH: agy.dir } }), shown.view);
    await agent.probe?.();
    await until(() => linesOf(shown.data()).some((one) => one.startsWith('Program')) && (shown.data()['windows'] as unknown[]).length > 0);
    expect(linesOf(shown.data())).toEqual([
      'Program: Antigravity ACP Server',
      'Version: 1.5.25',
      'Protocol: ACP 1',
      'Sessions: Load, list, resume, fork and close; extra folders',
      'Prompts: Text, images and embedded files',
      'MCP servers: stdio and HTTP',
      'Sign-out: Offered',
      'Sign-in: Signed in',
      'Usage: Read with agy usage --json',
      'Models: Read with agy models',
    ]);
    expect(shown.data()['methodsTitle']).toBe('Sign-in methods');
    expect(shown.data()['methods']).toEqual([
      { label: 'Log in with Google', value: 'Log in with your Google account' },
      { label: 'Gemini API key', value: 'Use an API key with Gemini Developer API' },
    ]);
    expect(shown.data()['usageTitle']).toBe('Usage');
    expect(shown.data()['windows']).toMatchObject([{ name: 'Weekly: gemini', left: 90, used: 10, reset: '2026-12-09T16:58:15.000Z' }]);
    expect(shown.data()['program']).toMatchObject({
      about: { protocolVersion: 1, agent: { name: 'Antigravity ACP Server', version: '1.5.25' } },
      signIn: 'ready',
      usage: { 'weekly:gemini': { remainingPercentage: 90 } },
      reads: { usage: { how: 'command', command: 'agy usage --json' }, models: { how: 'command', command: 'agy models' } },
    });
    expect(shown.data()['logins']).toEqual([]);
  });

  it('shows only how the row reads before any read, and opening the view runs nothing', async () => {
    const engine = await engineOf();
    const agy = fakeAgy();
    const shown = handle();
    engine.open(viewOf('antigravity', { env: { PATH: agy.dir } }), shown.view);
    expect(linesOf(shown.data())).toEqual(['Usage: Read with agy usage --json', 'Models: Read with agy models']);
    expect(shown.data()['methods']).toEqual([]);
    expect(shown.data()['windows']).toEqual([]);
    expect(shown.data()['methodsTitle']).toBeUndefined();
    expect(shown.data()['usageTitle']).toBeUndefined();
    expect(agy.calls()).toEqual([]);
  });

  it('says a row with no reader reads no usage and takes its models from a session', async () => {
    const engine = await engineOf();
    // The gemini row names no usage or model reader; its fake answers nothing.
    const gemini = fakeAgy({ protocolVersion: 'not a number' }, 'gemini');
    const shown = handle();
    await engine.open(viewOf('gemini', { env: { PATH: gemini.dir } }), shown.view).probe?.();
    expect(linesOf(shown.data())).toEqual(['Usage: Not read', 'Models: From a session']);
    expect((shown.data()['program'] as Bag)['reads']).toEqual({ usage: { how: 'none' }, models: { how: 'session' } });
  });

  it('shows no line of a row for a record on its own command', async () => {
    const engine = await engineOf();
    const agy = fakeAgy();
    const shown = handle();
    await engine.open(viewOf('mine', { command: 'agy', env: { PATH: agy.dir } }), shown.view).probe?.();
    expect(shown.data()['about']).toEqual([]);
    expect(shown.data()['program']).toBeUndefined();
    expect(agy.calls()).toEqual([]);
  });

  it('sets the data again when a read or the sign-in moves, and only then', async () => {
    const engine = await engineOf();
    const agy = fakeAgy();
    const shown = handle();
    const agent = engine.open(viewOf('antigravity', { env: { PATH: agy.dir } }), shown.view);
    expect(shown.sets).toEqual([]);
    await agent.probe?.();
    await until(() => shown.sets.length > 0);
    const after = shown.sets.length;
    expect(shown.sets.every((one) => one.path === '/')).toBe(true);
    // The same answers again move nothing.
    await agent.probe?.();
    expect(shown.sets.length).toBe(after);
    noteSignIn(agy.program, 'required');
    expect(shown.sets.length).toBe(after + 1);
    expect(linesOf(shown.data())).toContain('Sign-in: Sign-in required');
  });

  it('keeps a program\'s markup as the same text, bound only to a Text or a KeyValue', async () => {
    const engine = await engineOf();
    const name = '<script>alert(1)</script>';
    const description = '[Open](javascript:alert(1)) <b>bold</b>';
    const agy = fakeAgy({ ...AGY_ANSWER, agentInfo: { name, version: '1' }, authMethods: [{ id: 'x', name: '**x**', description }] });
    const shown = handle();
    await engine.open(viewOf('antigravity', { env: { PATH: agy.dir } }), shown.view).probe?.();
    await until(() => linesOf(shown.data()).includes(`Program: ${name}`));
    expect(shown.data()['methods']).toEqual([{ label: '**x**', value: description }]);
    const view = shown.shown() as PluginView;
    for (const one of Object.values(view.components)) {
      const bound = Object.values(one).some((prop) => typeof prop === 'object' && prop !== null && 'path' in prop
        && ['label', 'value', '/methodsTitle', '/usageTitle'].includes(String((prop as { path: unknown }).path)));
      if (bound) expect(['Text', 'KeyValue']).toContain(one.component);
      expect(one.component).not.toBe('Link');
    }
  });

  it('holds no value of the record\'s environment', async () => {
    const engine = await engineOf();
    const agy = fakeAgy();
    const shown = handle();
    await engine.open(viewOf('antigravity', { env: { PATH: agy.dir, GEMINI_API_KEY: 'ENVSECRET-4242' } }), shown.view).probe?.();
    await until(() => linesOf(shown.data()).some((one) => one.startsWith('Program')));
    const text = JSON.stringify([shown.shown(), shown.sets]);
    expect(text).not.toContain('ENVSECRET-4242');
    expect(text).not.toContain(agy.dir);
  });

  it('uses only kinds ahpw draws, within the view limits', async () => {
    const engine = await engineOf();
    const agy = fakeAgy();
    const shown = handle();
    await engine.open(viewOf('antigravity', { env: { PATH: agy.dir } }), shown.view).probe?.();
    for (const one of Object.values(AGENT_VIEW.components)) expect(AHPW_KINDS.has(one.component)).toBe(true);
    expect(Object.keys(AGENT_VIEW.components).length).toBeLessThanOrEqual(200);
    expect(JSON.stringify({ ...AGENT_VIEW, dataModel: shown.data() }).length).toBeLessThan(64 * 1024);
  });
});

describe.skipIf(!posix)('the account an agent\'s view shows', () => {
  /** A fake `agy` whose ACP server is the scripted fixture reporting an account. */
  const fixtureAgy = (): { dir: string; program: string } => {
    const dir = scratch();
    const program = join(dir, 'agy');
    writeFileSync(program, `#!/bin/sh\nexec '${process.execPath}' '${FIXTURE}' --auth-status=account "$@"\n`);
    chmodSync(program, 0o755);
    return { dir, program };
  };

  /** A session of an agent over the fake, run through one turn. */
  const ranTurn = async (options: AcpOptions): Promise<void> => {
    const actions: Bag[] = [];
    const session = await acpAgent(options).create({
      uri: 'ahp-session:/view',
      chatUri: 'ahp-chat:/view',
      settings: {},
      schema: () => ({ type: 'object', properties: {} }),
      emit: (_channel, action) => { actions.push(action as Bag); },
      clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
      trusted: () => true,
      onAccount: () => {},
    });
    started.push(session);
    session.sendMessage('t1', 'hi');
    await until(() => actions.some((action) => action.type === 'chat/turnComplete' || action.type === 'chat/error'));
  };

  it('keeps the plan and the masked email a session on the daemon user\'s sign-in reports', async () => {
    const agy = fixtureAgy();
    await ranTurn({ command: 'agy', rowArgs: [], env: { PATH: agy.dir }, provider: 'antigravity' });
    expect(factsOf(agy.program)?.account).toEqual({ email: 'a****@example.test', plan: 'max' });
  });

  it('keeps no account from a session of a record on its own command', async () => {
    const agy = fixtureAgy();
    await ranTurn({ command: 'agy', env: { PATH: agy.dir }, provider: 'antigravity' });
    expect(factsOf(agy.program)).toBeUndefined();
  });

  it('keeps no account from a session on an acp-login connector', async () => {
    const agy = fixtureAgy();
    const logins = new OpenLogins();
    const connector: Connector = { id: 'agy-1', adapter: LOGIN_ADAPTER, owner: 'host', config: { env: { HOME: agy.dir } } };
    logins.opened(connector);
    await ranTurn({
      command: 'agy',
      rowArgs: [],
      env: { PATH: agy.dir },
      provider: 'antigravity',
      logins: ['agy-1'],
      agentLogins: { open: logins, owner: () => 'host' },
    });
    expect(factsOf(agy.program)).toBeUndefined();
  });
});
