import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import { loggerOf } from '@ahpd/sdk';
import type { Adapter, AgentView, Bag, Connector, ConnectorOwner, Engine, PluginHost, Session, Start, ViewHandle } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';
import { acpAgent } from '../src/agent.js';
import { LOGIN_ADAPTER, OpenLogins } from '../src/logins.js';
import { apply } from '../src/plugin.js';
import type { AcpOptions } from '../src/types.js';

/*
 * Generic ACP login switcher over the real scripted ACP subprocess.
 *
 * Every test spawns `test/fixtures/acp-server.mjs` with the active login's
 * environment variables injected and verifies priority selection, owner
 * isolation, pre-output failover, isolated-profile fallback to `session/new`,
 * post-output non-replay, credential refusal non-failover, secret redaction,
 * and `x-ahpd/connectors/note` reporting.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

const made: string[] = [];
const started: Session[] = [];

afterEach(async () => {
  for (const session of started.splice(0)) await session.close();
  for (const path of made.splice(0)) await clearFolderSoon(path);
});

const scratch = (): string => {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-logins-'));
  made.push(path);
  return path;
};

const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 1); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

const endingsOf = (actions: Bag[]): Bag[] => actions.filter((action) =>
  action.type === 'chat/turnComplete' || action.type === 'chat/turnCancelled' || action.type === 'chat/error');

const openLogin = (
  logins: OpenLogins,
  id: string,
  config: Record<string, unknown>,
  owner: ConnectorOwner = 'host',
  view?: ViewHandle,
): (() => void) => logins.opened({ id, adapter: LOGIN_ADAPTER, owner, config } as Connector, view);

async function makeSession(
  logins: OpenLogins,
  optionsOver: Partial<AcpOptions>,
  owner: ConnectorOwner = 'host',
  flags: string[] = [],
) {
  const log = join(scratch(), 'requests.jsonl');
  const actions: Bag[] = [];
  const agent = acpAgent({
    command: process.execPath,
    args: [FIXTURE, ...flags],
    env: { ACP_LOG: log, ...(optionsOver.env ?? {}) },
    provider: 'acp-login-test',
    agentLogins: { open: logins, owner: () => owner },
    ...optionsOver,
    // Keep ACP_LOG merged if optionsOver.env was supplied.
    ...(optionsOver.env === undefined ? {} : { env: { ACP_LOG: log, ...optionsOver.env } }),
  });
  const start: Start = {
    uri: 'ahp-session:/logins',
    chatUri: 'ahp-chat:/logins',
    settings: {},
    schema: () => ({ type: 'object', properties: {} }),
    emit: (_channel, action) => { actions.push(action as Bag); },
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    trusted: () => true,
  };
  const session = await agent.create(start);
  started.push(session);
  return { session, actions, log };
}

async function runTurn(session: Session, actions: Bag[], turnId: string, text = 'hello'): Promise<Bag> {
  const before = endingsOf(actions).length;
  session.sendMessage(turnId, text);
  await until(() => endingsOf(actions).length > before);
  return endingsOf(actions)[before] as Bag;
}

const lastTextOf = (session: Session): string => {
  const turns = (session.chatState() as { turns: { responseParts: Bag[] }[] }).turns;
  const last = turns.at(-1);
  return (last?.responseParts ?? [])
    .filter((part) => part['kind'] === 'markdown')
    .map((part) => String(part['content'] ?? ''))
    .join('');
};

describe('priority selection and owner boundaries', () => {
  it('picks the first open usable login in record order and skips closed or foreign logins', async () => {
    const logins = new OpenLogins();
    openLogin(logins, 'foreign', { variable: 'GEMINI_API_KEY', value: 'key-foreign' }, 'user:bob');
    openLogin(logins, 'second', { variable: 'GEMINI_API_KEY', value: 'key-second' }, 'host');
    openLogin(logins, 'own', { variable: 'GEMINI_API_KEY', value: 'key-own' }, 'user:ana');

    const { session, actions } = await makeSession(logins, {
      logins: ['missing', 'foreign', 'own', 'second'],
      env: { ACP_TEST_ECHO_ENV: 'GEMINI_API_KEY' },
    }, 'user:ana');

    const end = await runTurn(session, actions, 't1');
    expect(end.type).toBe('chat/turnComplete');
    expect(lastTextOf(session)).toBe('env=key-own');
  });

  it('gives an explicit vendor key on the record precedence over logins', async () => {
    const logins = new OpenLogins();
    openLogin(logins, 'first', { variable: 'GEMINI_API_KEY', value: 'key-login' });

    const { session, actions } = await makeSession(logins, {
      logins: ['first'],
      env: { GEMINI_API_KEY: 'key-record', ACP_TEST_ECHO_ENV: 'GEMINI_API_KEY' },
    });

    const end = await runTurn(session, actions, 't1');
    expect(end.type).toBe('chat/turnComplete');
    expect(lastTextOf(session)).toBe('env=key-record');
  });

  it('refuses cleanly when no named login is open or when all are resting', async () => {
    let now = Date.parse('2026-12-03T12:00:00.000Z');
    const logins = new OpenLogins(() => now);

    const closed = await makeSession(logins, { logins: ['a', 'b'] });
    const endClosed = await runTurn(closed.session, closed.actions, 't1');
    expect(endClosed.type).toBe('chat/error');
    expect(endClosed['part']).toMatchObject({
      error: { message: 'No login this agent names is open: a, b' },
    });

    openLogin(logins, 'a', { variable: 'GEMINI_API_KEY', value: 'ka' });
    openLogin(logins, 'b', { variable: 'GEMINI_API_KEY', value: 'kb' });
    logins.rest('a', logins.held('a')!.fingerprint, now + 300_000);
    logins.rest('b', logins.held('b')!.fingerprint, now + 120_000);

    const resting = await makeSession(logins, { logins: ['a', 'b'] });
    const endResting = await runTurn(resting.session, resting.actions, 't1');
    expect(endResting.type).toBe('chat/error');
    expect(endResting['part']).toMatchObject({
      error: { message: 'No login this agent names is ready: b is back first, at 2026-12-03T12:02:00.000Z' },
    });
    now += 1000;
  });
});

describe('pre-output failover, cooldown and non-failover invariants', () => {
  it('fails over on pre-output 429, rests the failed login until retry-after, and returns once rest expires', async () => {
    let now = Date.parse('2026-12-03T12:00:00.000Z');
    const logins = new OpenLogins(() => now);
    const failures: { id: string; why: string }[] = [];
    const calls: { id: string; ok: boolean; error?: string }[] = [];
    logins.onFailure = (id, why) => { failures.push({ id, why }); };
    logins.onCall = (id, outcome) => { calls.push({ id, ...outcome }); };

    openLogin(logins, 'acct-1', {
      variable: 'GEMINI_API_KEY',
      value: 'secret-acct-1',
      env: { ACP_TEST_FAIL_PROMPT: 'HTTP 429 Too Many Requests for secret-acct-1; retry-after: 300s' },
    });
    openLogin(logins, 'acct-2', {
      variable: 'GEMINI_API_KEY',
      value: 'secret-acct-2',
      env: { ACP_TEST_ECHO_ENV: 'GEMINI_API_KEY' },
    });

    const { session, actions } = await makeSession(logins, { logins: ['acct-1', 'acct-2'] });

    const end1 = await runTurn(session, actions, 't1');
    expect(end1.type).toBe('chat/turnComplete');
    expect(lastTextOf(session)).toBe('env=secret-acct-2');

    // Secret was redacted from failure logs and connector call notes.
    expect(failures).toHaveLength(1);
    expect(failures[0]?.id).toBe('acct-1');
    expect(failures[0]?.why).toContain('<secret>');
    expect(failures[0]?.why).not.toContain('secret-acct-1');
    expect(calls).toEqual([
      { id: 'acct-1', ok: false, error: expect.stringContaining('back at 2026-12-03T12:05:00.000Z') },
      { id: 'acct-2', ok: true },
    ]);
    expect(logins.rests.until('acct-1')).toBe(now + 300_000);

    // Replace acct-1 with a healthy config while it is still resting? No: keep same credentials
    // and advance clock past 300s, verifying turn 2 stayed on acct-2 while resting.
    const end2 = await runTurn(session, actions, 't2');
    expect(end2.type).toBe('chat/turnComplete');
    expect(lastTextOf(session)).toBe('env=secret-acct-2');

    // Once rest expires, acct-1 becomes eligible again.
    now += 300_001;
    expect(logins.rests.until('acct-1')).toBeUndefined();
  });

  it('falls back cleanly to session/new when failing over to a login with an isolated store (resume NOT_FOUND)', async () => {
    const logins = new OpenLogins();
    openLogin(logins, 'acct-1', {
      env: {
        HOME: '/tmp/isolated-1',
        ACP_TEST_ECHO_ENV: 'HOME',
      },
    });
    openLogin(logins, 'acct-2', {
      env: {
        HOME: '/tmp/isolated-2',
        ACP_TEST_ECHO_ENV: 'HOME',
        ACP_TEST_RESUME_MISSING: '1',
      },
    });

    const { session, actions, log } = await makeSession(logins, { logins: ['acct-1', 'acct-2'] });

    // Turn 1 establishes a session id on acct-1.
    const end1 = await runTurn(session, actions, 't1');
    expect(end1.type).toBe('chat/turnComplete');
    expect(lastTextOf(session)).toBe('env=/tmp/isolated-1');

    // Now acct-1 hits 429 on turn 2; acct-2 does not have acct-1's session id and returns -32002 on resume.
    openLogin(logins, 'acct-1', {
      env: {
        HOME: '/tmp/isolated-1',
        ACP_TEST_FAIL_PROMPT: '429 RESOURCE_EXHAUSTED',
      },
    });

    const end2 = await runTurn(session, actions, 't2');
    expect(end2.type).toBe('chat/turnComplete');
    expect(lastTextOf(session)).toBe('env=/tmp/isolated-2');

    const requests = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { method?: string });
    expect(requests.filter((r) => r.method === 'session/resume').length).toBeGreaterThanOrEqual(1);
    expect(requests.filter((r) => r.method === 'session/new').length).toBeGreaterThanOrEqual(2);
    // Turn 1 stays intact in the chat history alongside turn 2.
    expect((session.chatState() as { turns: Bag[] }).turns).toHaveLength(2);
  });

  it('fails over within a turn on 503 with no retry time without resting the login for the next turn', async () => {
    const logins = new OpenLogins();
    openLogin(logins, 'acct-1', {
      variable: 'GEMINI_API_KEY',
      value: 'sk-1',
      env: { ACP_TEST_FAIL_PROMPT: 'HTTP 503 Service Unavailable' },
    });
    openLogin(logins, 'acct-2', {
      variable: 'GEMINI_API_KEY',
      value: 'sk-2',
      env: { ACP_TEST_ECHO_ENV: 'GEMINI_API_KEY' },
    });

    const { session, actions } = await makeSession(logins, { logins: ['acct-1', 'acct-2'] });

    const end1 = await runTurn(session, actions, 't1');
    expect(end1.type).toBe('chat/turnComplete');
    expect(lastTextOf(session)).toBe('env=sk-2');
    // No retry time was named, so nothing is kept between turns.
    expect(logins.rests.until('acct-1')).toBeUndefined();

    // Update acct-1 to succeed cleanly without clearing rests: turn 2 returns to acct-1.
    openLogin(logins, 'acct-1', {
      variable: 'GEMINI_API_KEY',
      value: 'sk-1',
      env: { ACP_TEST_ECHO_ENV: 'GEMINI_API_KEY' },
    });
    const end2 = await runTurn(session, actions, 't2');
    expect(end2.type).toBe('chat/turnComplete');
    expect(lastTextOf(session)).toBe('env=sk-1');
  });

  it('does not fail over on ambiguous mid-flight drops such as ECONNRESET', async () => {
    const logins = new OpenLogins();
    openLogin(logins, 'acct-1', {
      variable: 'GEMINI_API_KEY',
      value: 'sk-1',
      env: { ACP_TEST_FAIL_PROMPT: 'socket hang up ECONNRESET' },
    });
    openLogin(logins, 'acct-2', {
      variable: 'GEMINI_API_KEY',
      value: 'sk-2',
      env: { ACP_TEST_ECHO_ENV: 'GEMINI_API_KEY' },
    });

    const { session, actions } = await makeSession(logins, { logins: ['acct-1', 'acct-2'] });
    const end = await runTurn(session, actions, 't1');
    expect(end.type).toBe('chat/error');
    expect(logins.rests.until('acct-1')).toBeUndefined();
    expect(lastTextOf(session)).toBe('');
  });

  it('never replays a turn after visible output has already streamed, and rests only when a retry time is named', async () => {
    let now = Date.parse('2026-12-03T12:00:00.000Z');
    const logins = new OpenLogins(() => now);
    openLogin(logins, 'acct-1', {
      env: { ACP_TEST_FAIL_PROMPT: 'stream:HTTP 429 rate_limit; retry-after: 300s' },
    });
    openLogin(logins, 'acct-2', {
      env: { ACP_TEST_ECHO_ENV: 'GEMINI_API_KEY' },
      variable: 'GEMINI_API_KEY',
      value: 'key-2',
    });

    const { session, actions } = await makeSession(logins, {
      logins: ['acct-1', 'acct-2'],
    });

    const end1 = await runTurn(session, actions, 't1');
    expect(end1.type).toBe('chat/error');
    expect(logins.rests.until('acct-1')).toBe(now + 300_000);

    // The very next turn automatically routes to acct-2 while acct-1 rests.
    const end2 = await runTurn(session, actions, 't2');
    expect(end2.type).toBe('chat/turnComplete');
    expect(lastTextOf(session)).toBe('env=key-2');
    now += 1000;
  });

  it('never fails over on a 401/403 credential refusal and redacts the secret', async () => {
    const logins = new OpenLogins();
    const failures: string[] = [];
    const calls: { id: string; ok: boolean; error?: string }[] = [];
    logins.onFailure = (_id, why) => { failures.push(why); };
    logins.onCall = (id, outcome) => { calls.push({ id, ...outcome }); };

    openLogin(logins, 'bad-key', {
      variable: 'GEMINI_API_KEY',
      value: 'sk-super-secret-bad',
      env: { ACP_TEST_FAIL_PROMPT: 'HTTP 401 API_KEY_INVALID for sk-super-secret-bad' },
    });
    openLogin(logins, 'backup', {
      variable: 'GEMINI_API_KEY',
      value: 'sk-good',
      env: { ACP_TEST_ECHO_ENV: 'GEMINI_API_KEY' },
    });

    const { session, actions } = await makeSession(logins, { logins: ['bad-key', 'backup'] });
    const end = await runTurn(session, actions, 't1');
    expect(end.type).toBe('chat/error');
    expect(end['part']).toMatchObject({
      kind: 'error',
      error: {
        errorType: 'authRequired',
        message: 'acp-login-test refused login bad-key (authentication_failed)',
      },
    });
    expect(failures[0]).toContain('<secret>');
    expect(failures[0]).not.toContain('sk-super-secret-bad');
    expect(calls).toEqual([
      { id: 'bad-key', ok: false, error: expect.stringContaining('<secret>') },
    ]);
    expect(calls[0]?.error).not.toContain('sk-super-secret-bad');
    // Backup login was NOT tried.
    expect(logins.rests.until('bad-key')).toBeUndefined();
  });

  it('sends preset authenticate when a login supplies the preset env variable and updates login view from _auth/status_update', async () => {
    const logins = new OpenLogins();
    const viewUpdates: Record<string, unknown>[] = [];
    const view: ViewHandle = {
      showView: () => {},
      setViewData: (_path, data) => { viewUpdates.push(data as Record<string, unknown>); },
      clearView: () => {},
    };
    openLogin(logins, 'codex-1', { variable: 'CODEX_API_KEY', value: 'sk-codex-1' }, 'host', view);

    const { session, actions, log } = await makeSession(
      logins,
      {
        logins: ['codex-1'],
        presetAuthenticate: { methodId: 'api-key', fromEnv: ['CODEX_API_KEY', 'OPENAI_API_KEY'] },
      },
      'host',
      ['--signin', '--auth-status=account'],
    );

    const end = await runTurn(session, actions, 't1');
    expect(end.type).toBe('chat/turnComplete');

    const requests = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { method?: string; params?: Bag });
    expect(requests.find((r) => r.method === 'authenticate')?.params).toEqual({ methodId: 'api-key' });
    expect(viewUpdates.at(-1)).toMatchObject({
      email: 'a****@example.test',
      plan: 'max',
    });
  });
});

describe('plugin apply wiring', () => {
  it('connects to the host and notes connector calls through x-ahpd/connectors/note', async () => {
    const sent: { method: string; params: unknown }[] = [];
    let adapter: Adapter | undefined;
    let engine: Engine | undefined;
    const host = {
      log: loggerOf(() => {}),
      registerAdapter: (a: Adapter) => { adapter = a; },
      registerEngine: (e: Engine) => { engine = e; },
      connect: () => ({
        request: async (method: string, params: unknown) => {
          sent.push({ method, params });
          return {};
        },
        notify: () => {},
        close: async () => {},
      }),
    } as unknown as PluginHost;

    apply(host, {});
    expect(adapter?.name).toBe(LOGIN_ADAPTER);
    expect(engine?.name).toBe('acp');

    const stop = adapter!.open({
      id: 'k1',
      adapter: LOGIN_ADAPTER,
      owner: 'host',
      config: { variable: 'GEMINI_API_KEY', value: 'sk-1' },
    });

    const agent = engine!.open({
      id: 'acp-note',
      engine: 'acp',
      owner: 'host',
      name: 'ACP Note',
      description: undefined,
      icon: undefined,
      model: undefined,
      config: {
        command: process.execPath,
        args: [FIXTURE],
        logins: ['k1'],
      },
    });

    const actions: Bag[] = [];
    const session = await agent.create({
      uri: 'ahp-session:/note',
      chatUri: 'ahp-chat:/note',
      settings: {},
      schema: () => ({ type: 'object', properties: {} }),
      emit: (_channel, action) => { actions.push(action as Bag); },
      clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
      trusted: () => true,
    });
    started.push(session);

    const end = await runTurn(session, actions, 't1');
    expect(end.type).toBe('chat/turnComplete');
    await until(() => sent.some((one) => one.method === 'x-ahpd/connectors/note'));

    expect(sent).toEqual([
      { method: 'initialize', params: { clientId: 'agent-acp', protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS] } },
      { method: 'x-ahpd/connectors/note', params: { id: 'k1', ok: true } },
    ]);

    (stop as () => void)();
  });
});
