import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RequestError } from '@agentclientprotocol/sdk';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentView, Connector, ViewHandle } from '@ahpd/sdk';
import { echo } from '../../../examples/echo/agent.js';
import { loadPlugins } from '../../server/src/plugins.js';
import { clearFolder } from '../../../tools/holders.ts';
import { loginAdapter, probePreset } from '../src/adapter.js';
import { classifyLoginFailure, LOGIN_ADAPTER, OpenLogins, parseLoginConfig } from '../src/logins.js';
import { maskedEmail } from '../src/views.js';

const REPO = join(import.meta.dirname, '../../..');
const SOURCE = './packages/agent-acp/src/index.ts';
const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));
const DIR = mkdtempSync(join(tmpdir(), 'ahpd-acp-login-adapter-'));

afterAll(() => {
  clearFolder(DIR);
});

const connectorOf = (
  id: string,
  config: Record<string, unknown>,
  owner: Connector['owner'] = 'host',
): Connector => ({ id, adapter: LOGIN_ADAPTER, owner, config });

it('is registered by a plugin load with vault secret value, view capabilities and connector-marked logins field', async () => {
  const { problems, options } = await loadPlugins([{ name: SOURCE, options: {} }], {
    base: { path: DIR, agents: [echo({ path: DIR })] },
    configDir: REPO,
    cwd: REPO,
    log: () => {},
  });
  expect(problems).toEqual([]);

  const adapter = options.adapters?.[LOGIN_ADAPTER];
  expect(adapter?.title).toBe('ACP login');
  const properties = adapter?.schema['properties'] as Record<string, Record<string, unknown>>;
  expect(properties['value']?.['secret']).toBe(true);
  expect(adapter?.capabilities).toEqual([expect.objectContaining({ type: 'view', name: 'main' })]);

  const engine = options.engines?.['acp'];
  expect(engine?.capabilities).toEqual([expect.objectContaining({ type: 'view', name: 'main' })]);
  const engineProps = engine?.schema['properties'] as Record<string, Record<string, unknown>>;
  expect((engineProps['logins']?.['items'] as Record<string, unknown>)?.['x-ahpd-connector']).toEqual({ adapter: LOGIN_ADAPTER });
});

describe('config validation and owner security boundaries', () => {
  it('accepts a vendor key variable from any owner, and host-only env from host', () => {
    const userKey = parseLoginConfig(connectorOf('k1', { variable: 'GEMINI_API_KEY', value: 'sk-user-1' }, 'user:ana'));
    expect(userKey.env).toEqual({ GEMINI_API_KEY: 'sk-user-1' });
    expect(userKey.secret).toBe('sk-user-1');

    const hostHome = parseLoginConfig(connectorOf('h1', { env: { HOME: '/var/lib/agy/acct-1' }, preset: 'gemini' }, 'host'));
    expect(hostHome.env).toEqual({ HOME: '/var/lib/agy/acct-1' });
    expect(hostHome.secret).toBeUndefined();
    expect(hostHome.preset).toBe('gemini');
  });

  it('refuses non-host connectors setting env or non-key variables', () => {
    expect(() => parseLoginConfig(connectorOf('u-env', { env: { HOME: '/tmp/home' } }, 'user:ana')))
      .toThrow('only host connectors may set env on acp-login');
    expect(() => parseLoginConfig(connectorOf('u-path', { variable: 'PATH', value: '/evil' }, 'team:eng')))
      .toThrow('PATH is host-only on acp-login');
  });

  it('refuses incomplete, empty or unknown-preset configs without leaking secret values', () => {
    expect(() => parseLoginConfig(connectorOf('empty', {}))).toThrow('neither a credential variable nor env');
    expect(() => parseLoginConfig(connectorOf('no-val', { variable: 'GEMINI_API_KEY' }))).toThrow('without a value');
    expect(() => parseLoginConfig(connectorOf('no-var', { value: 'super-secret-value' }))).toThrow(/without naming variable/);
    expect(() => parseLoginConfig(connectorOf('no-var', { value: 'super-secret-value' }))).not.toThrow('super-secret-value');
    expect(() => parseLoginConfig(connectorOf('bad-preset', { variable: 'GEMINI_API_KEY', value: 'k', preset: 'nope' })))
      .toThrow('does not ship');
  });
});

describe('views, quota snapshots and check', () => {
  it('pushes quota usage and masked email to both connector and agent views, ignoring stale fingerprints', async () => {
    let now = Date.parse('2026-11-04T14:00:00.000Z');
    const logins = new OpenLogins(() => now);
    const loginShown: Record<string, unknown>[] = [];
    const agentShown: unknown[] = [];

    const loginView: ViewHandle = {
      showView: () => {},
      setViewData: (_path, data) => { loginShown.push(data as Record<string, unknown>); },
      clearView: () => {},
    };
    const agentView: ViewHandle = {
      showView: () => {},
      setViewData: (_path, data) => { agentShown.push(data); },
      clearView: () => {},
    };

    const adapter = loginAdapter(logins, {
      usage: async () => ({
        session: { remainingPercentage: 75, resetDate: '2026-11-04T15:00:00.000Z' },
        'weekly:gemini': { remainingPercentage: 90 },
      }),
    });

    const record: AgentView = {
      id: 'gemini',
      engine: 'acp',
      owner: 'host',
      name: 'Gemini',
      description: undefined,
      icon: undefined,
      model: undefined,
      config: { logins: ['acct-1'] },
    };
    logins.agentOpened(record, agentView);

    const stop = adapter.open(connectorOf('acct-1', { variable: 'GEMINI_API_KEY', value: 'k1', preset: 'gemini' }), loginView);
    // Let the async usage probe resolve.
    await new Promise((r) => { setTimeout(r, 20); });

    const held = logins.held('acct-1');
    expect(held).toBeDefined();
    logins.noted('acct-1', held!.fingerprint, {
      email: 'alice@example.com',
      account: { subscriptionType: 'Google AI Ultra' },
    });
    // Stale fingerprint is ignored.
    logins.noted('acct-1', 'stale-fingerprint', { account: { subscriptionType: 'wrong' } });

    expect(loginShown.at(-1)).toEqual({
      email: 'ali****@example.com',
      plan: 'Google AI Ultra',
      windows: [
        { name: 'Session', left: 75, used: 25, reset: '2026-11-04T15:00:00.000Z', resetInSeconds: 3600 },
        { name: 'Weekly: gemini', left: 90, used: 10 },
      ],
    });
    expect(agentShown.at(-1)).toEqual([{
      name: 'acct-1',
      plan: 'Google AI Ultra',
      windows: [
        { name: 'Session', left: 75, used: 25, reset: '2026-11-04T15:00:00.000Z', resetInSeconds: 3600 },
        { name: 'Weekly: gemini', left: 90, used: 10 },
      ],
    }]);

    expect(maskedEmail('ab@example.com')).toBe('a****@example.com');
    expect(maskedEmail('not-an-email')).toBeUndefined();

    (stop as () => void)();
    expect(logins.held('acct-1')).toBeUndefined();
    now += 1000;
  });

  it('checks valid generic connectors as ok, invalid configs as failed, and delegates custom checks', async () => {
    const logins = new OpenLogins();
    const adapter = loginAdapter(logins);

    expect(await adapter.check!(connectorOf('k1', { variable: 'GEMINI_API_KEY', value: 'sk-1' })))
      .toEqual({ result: 'ok' });
    expect(await adapter.check!(connectorOf('bad', {})))
      .toEqual({ result: 'failed', message: expect.stringContaining('neither a credential variable nor env') });

    const custom = loginAdapter(logins, {
      check: async () => ({ result: 'denied', message: 'HTTP 401' }),
    });
    expect(await custom.check!(connectorOf('k2', { variable: 'GEMINI_API_KEY', value: 'sk-bad' })))
      .toEqual({ result: 'denied', message: 'HTTP 401' });
  });

  it('probes a real ACP subprocess for ok, denied (with redaction), missing method, and unreachable', async () => {
    const base = { PATH: process.env['PATH'] ?? '' };
    const login = parseLoginConfig(connectorOf('k1', {
      variable: 'CODEX_API_KEY',
      value: 'rejected',
      authenticateMethodId: 'api-key',
    }));

    expect(await probePreset(login, {
      name: 'Fixture',
      command: process.execPath,
      args: [FIXTURE, '--signin'],
    }, base, 5_000)).toEqual({ result: 'ok' });

    const denied = await probePreset(login, {
      name: 'Fixture',
      command: process.execPath,
      args: [FIXTURE, '--signin-fails'],
    }, base, 5_000);
    expect(denied.result).toBe('denied');
    expect(denied.message).toContain('<secret>');
    expect(denied.message).not.toContain('rejected');

    const unsupported = await probePreset(
      parseLoginConfig(connectorOf('k2', { variable: 'CODEX_API_KEY', value: 'sk-1', authenticateMethodId: 'oauth' })),
      {
        name: 'Fixture',
        command: process.execPath,
        args: [FIXTURE, '--signin'],
      },
      base,
      5_000,
    );
    expect(unsupported).toEqual({
      result: 'failed',
      message: 'Fixture offers api-key, not oauth',
    });

    const missing = await probePreset(login, {
      name: 'Missing',
      command: 'ahpd-definitely-not-a-real-binary-xyz',
    }, base, 5_000);
    expect(missing.result).toBe('unreachable');

    const slow = await probePreset(login, {
      name: 'Slow',
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'],
    }, base, 250);
    expect(slow).toEqual({ result: 'unreachable', message: 'check timed out' });
  });
});

describe('failure classification', () => {
  it('distinguishes credential refusals, retryable failover errors, and non-retried mid-flight drops', () => {
    const now = Date.parse('2026-12-03T12:00:00.000Z');
    expect(classifyLoginFailure(RequestError.authRequired(), now)).toEqual({ kind: 'refused', reason: 'auth_required' });
    expect(classifyLoginFailure(new Error('HTTP 401 Unauthorized'), now)).toEqual({ kind: 'refused', reason: 'authentication_failed' });
    expect(classifyLoginFailure(new Error('API_KEY_INVALID: API key not valid'), now)).toEqual({ kind: 'refused', reason: 'authentication_failed' });

    expect(classifyLoginFailure(new Error('HTTP 429 Too Many Requests; retry-after: 120s'), now)).toEqual({
      kind: 'failover',
      reason: 'rate_limit',
      retryAt: now + 120_000,
    });
    expect(classifyLoginFailure(new Error('RESOURCE_EXHAUSTED resets at 2026-12-03T13:00:00.000Z'), now)).toEqual({
      kind: 'failover',
      reason: 'rate_limit',
      retryAt: Date.parse('2026-12-03T13:00:00.000Z'),
    });
    expect(classifyLoginFailure(new Error('503 Service Unavailable'), now)).toEqual({
      kind: 'failover',
      reason: 'server_error',
    });
    // NEVER_ARRIVED connection codes retry; mid-flight ECONNRESET / ETIMEDOUT do not.
    expect(classifyLoginFailure(new Error('connect ECONNREFUSED 127.0.0.1:443'), now)).toEqual({
      kind: 'failover',
      reason: 'server_error',
    });
    expect(classifyLoginFailure(new Error('getaddrinfo ENOTFOUND api.example.test'), now)).toEqual({
      kind: 'failover',
      reason: 'server_error',
    });
    expect(classifyLoginFailure(new Error('UND_ERR_CONNECT_TIMEOUT'), now)).toEqual({
      kind: 'failover',
      reason: 'server_error',
    });
    expect(classifyLoginFailure(new Error('read ECONNRESET'), now)).toBeUndefined();
    expect(classifyLoginFailure(new Error('connect ETIMEDOUT'), now)).toBeUndefined();
    expect(classifyLoginFailure(new Error('unrelated syntax error'), now)).toBeUndefined();
  });
});
