import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { Bag, Connector, ConnectorOwner, Session, Start, ViewHandle } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';
import { acpAgent } from '../src/agent.js';
import { antigravitySnapshotsOf } from '../src/antigravity.js';
import { LOGIN_ADAPTER, OpenLogins } from '../src/logins.js';
import { presets } from '../src/presets.js';
import type { AcpOptions } from '../src/types.js';

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

const made: string[] = [];
const started: Session[] = [];

afterEach(async () => {
  for (const session of started.splice(0)) await session.close();
  for (const path of made.splice(0)) await clearFolderSoon(path);
});

const scratch = (): string => {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-agy-logins-'));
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

async function makeAntigravitySession(
  logins: OpenLogins,
  optionsOver: Partial<AcpOptions>,
  flags: string[] = ['--antigravity'],
) {
  const log = join(scratch(), 'requests.jsonl');
  const actions: Bag[] = [];
  const agent = acpAgent({
    command: process.execPath,
    args: [FIXTURE, ...flags],
    env: { ACP_LOG: log, ...(optionsOver.env ?? {}) },
    provider: 'antigravity',
    agentLogins: { open: logins, owner: () => 'host' },
    ...optionsOver,
    ...(optionsOver.env === undefined ? {} : { env: { ACP_LOG: log, ...optionsOver.env } }),
  });
  const start: Start = {
    uri: 'ahp-session:/agy-logins',
    chatUri: 'ahp-chat:/agy-logins',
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

describe('Antigravity usage snapshots', () => {
  it('parses agy usage --json buckets and omits epoch-zero reset times on untouched buckets', () => {
    const snapshots = antigravitySnapshotsOf({
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                {
                  id: 'gemini-weekly',
                  window: 'weekly',
                  remaining_fraction: 0.901841938495636,
                  reset_time: '2026-12-09T16:58:15Z',
                },
                {
                  id: 'gemini-5h',
                  window: '5h',
                  remaining_fraction: 0.9645382165908813,
                  reset_time: '2026-12-04T03:09:26Z',
                },
              ],
            },
            {
              name: 'Claude and GPT models',
              buckets: [
                {
                  id: '3p-weekly',
                  window: 'weekly',
                  remaining_fraction: 1,
                  reset_time: '1970-01-01T00:00:00Z',
                },
                {
                  id: '3p-5h',
                  window: '5h',
                  remaining_fraction: 1,
                  reset_time: '1970-01-01T00:00:00Z',
                },
              ],
            },
          ],
        },
      },
    });

    expect(snapshots).toEqual({
      'weekly:gemini': { remainingPercentage: 90, resetDate: '2026-12-09T16:58:15.000Z' },
      'session:gemini': { remainingPercentage: 96, resetDate: '2026-12-04T03:09:26.000Z' },
      'weekly:claude_and_gpt': { remainingPercentage: 100 },
      'session:claude_and_gpt': { remainingPercentage: 100 },
    });

    expect(antigravitySnapshotsOf({ status: 'ERROR' })).toBeUndefined();
    expect(antigravitySnapshotsOf(null)).toBeUndefined();
    expect(presets['antigravity']?.usage?.args).toEqual(['usage', '--json']);
    expect(presets['antigravity']?.usage?.parse('not json')).toBeUndefined();
  });
});

describe('Antigravity inline executor error failover and tier view wiring', () => {
  it('fails over to the next login on inline 429 executor error without leaking error prose, and notes tier on the login view', async () => {
    let now = Date.parse('2026-12-03T12:00:00.000Z');
    const logins = new OpenLogins(() => now);
    const failures: { id: string; why: string }[] = [];
    const calls: { id: string; ok: boolean; error?: string }[] = [];
    const view2Updates: Record<string, unknown>[] = [];
    logins.onFailure = (id, why) => { failures.push({ id, why }); };
    logins.onCall = (id, outcome) => { calls.push({ id, ...outcome }); };

    const view2: ViewHandle = {
      showView: () => {},
      setViewData: (_path, data) => { view2Updates.push(data as Record<string, unknown>); },
      clearView: () => {},
    };

    openLogin(logins, 'agy-1', {
      env: {
        HOME: '/tmp/agy-acct-1',
        ACP_TEST_FAIL_PROMPT: 'inline:generating and executing: Error 429 RESOURCE_EXHAUSTED; retry-after: 300s',
      },
    });
    openLogin(logins, 'agy-2', {
      env: {
        HOME: '/tmp/agy-acct-2',
        ACP_TEST_ECHO_ENV: 'HOME',
      },
    }, 'host', view2);

    const { session, actions } = await makeAntigravitySession(logins, {
      logins: ['agy-1', 'agy-2'],
    });

    const end = await runTurn(session, actions, 't1');
    expect(end.type).toBe('chat/turnComplete');
    expect(lastTextOf(session)).toBe('env=/tmp/agy-acct-2');

    // Zero inline error prose reached live clients before failover.
    const streamed = actions
      .filter((a) => a.type === 'chat/delta' || a.type === 'chat/responsePart')
      .map((a) => JSON.stringify(a))
      .join('\n');
    expect(streamed).not.toContain('agent executor error');

    expect(failures).toHaveLength(1);
    expect(failures[0]?.id).toBe('agy-1');
    expect(logins.rests.until('agy-1')).toBe(now + 300_000);
    expect(calls).toEqual([
      { id: 'agy-1', ok: false, error: expect.stringContaining('back at 2026-12-03T12:05:00.000Z') },
      { id: 'agy-2', ok: true },
    ]);
    // `_meta.antigravity.tier` populated the active login connector's plan view.
    expect(view2Updates.at(-1)).toMatchObject({ plan: 'Google AI Ultra' });
    now += 1000;
  });

  it('refuses inline 400 API_KEY_INVALID executor errors without failing over and redacts the secret', async () => {
    const logins = new OpenLogins();
    const failures: string[] = [];
    logins.onFailure = (_id, why) => { failures.push(why); };

    openLogin(logins, 'bad-agy', {
      variable: 'GEMINI_API_KEY',
      value: 'AIzaSySecretKey123',
      env: {
        ACP_TEST_FAIL_PROMPT: 'inline:generating and executing: Error 400, Message: API key not valid (AIzaSySecretKey123), Reason: API_KEY_INVALID',
      },
    });
    openLogin(logins, 'backup-agy', {
      variable: 'GEMINI_API_KEY',
      value: 'AIzaSyBackup',
      env: { ACP_TEST_ECHO_ENV: 'GEMINI_API_KEY' },
    });

    const { session, actions } = await makeAntigravitySession(logins, {
      logins: ['bad-agy', 'backup-agy'],
    });

    const end = await runTurn(session, actions, 't1');
    expect(end.type).toBe('chat/error');
    expect(end['part']).toMatchObject({
      kind: 'error',
      error: {
        errorType: 'authRequired',
        message: 'antigravity refused login bad-agy (authentication_failed)',
      },
    });
    expect(failures[0]).toContain('<secret>');
    expect(failures[0]).not.toContain('AIzaSySecretKey123');
    expect(logins.rests.until('bad-agy')).toBeUndefined();
    expect(actions.filter((a) => a.type === 'chat/responsePart' || a.type === 'chat/delta')).toEqual([]);
  });
});
