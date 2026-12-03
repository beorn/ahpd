import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { usageOf, type UsageQuery } from '../src/usage.js';

/*
 * The environment a Claude CLI starts with.
 *
 * The Agent SDK's `env` replaces the CLI's environment, and a query with none
 * gives the CLI the daemon's whole `process.env`. So every query carries an
 * `env`, built from the allowlisted base the host hands the session, with the
 * record's `env` over it. A key the daemon holds reaches the CLI only when the
 * record names it with `{ fromEnv }`.
 */

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  getSessionInfo: async (id: string) => ({ sessionId: id }),
  query: ({ options }: { options: Record<string, unknown> }) => {
    cli.options.push(options);
    return {
      async *[Symbol.asyncIterator]() { /* nothing streamed */ },
      interrupt: async () => {},
      setPermissionMode: async () => {},
      setModel: async () => {},
      applyFlagSettings: async () => {},
      toggleMcpServer: async () => {},
      reconnectMcpServer: async () => {},
      setMcpServers: async () => {},
      initializationResult: async () => ({}),
      mcpServerStatus: async () => [],
      reloadSkills: async () => ({ skills: [] }),
      reloadPlugins: async () => ({ plugins: [] }),
      supportedModels: async () => [],
      streamInput: async () => {},
      close: () => {},
    };
  },
}));

const cli = vi.hoisted(() => ({ options: [] as Record<string, unknown>[] }));

const { createSession } = await import('../src/session.js');

const settle = async (times = 8): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((done) => { setImmediate(done); });
};

/** The `env` of the CLI one session's first send started, given these start fields. */
const envOf = async (start: Record<string, unknown>): Promise<Record<string, string | undefined> | undefined> => {
  cli.options = [];
  createSession({
    uri: 'ahp-session:/childenv',
    chatUri: 'ahp-chat:/childenv',
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-childenv-')),
    emit: () => {},
    ...start,
  }).sendMessage('t1', 'hello');
  await settle();
  const one = cli.options.at(0);
  if (one === undefined) throw new Error('no query was built');
  return one['env'] as Record<string, string | undefined> | undefined;
};

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = 'sk-from-the-daemon';
  process.env.AHPD_TEST_HELD_BACK_TOKEN = 'held-back';
});
afterEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.AHPD_TEST_HELD_BACK_TOKEN;
});

it('starts the CLI with an env that holds no key the daemon has, with no record env', async () => {
  const env = await envOf({});
  expect(env).toBeDefined();
  expect(env?.ANTHROPIC_API_KEY).toBeUndefined();
  expect(env?.AHPD_TEST_HELD_BACK_TOKEN).toBeUndefined();
  expect(env?.PATH).toBe(process.env.PATH);
});

it('puts the key back when the record names it with fromEnv', async () => {
  const env = await envOf({ preset: { env: { ANTHROPIC_API_KEY: { fromEnv: 'ANTHROPIC_API_KEY' } } } });
  expect(env?.ANTHROPIC_API_KEY).toBe('sk-from-the-daemon');
  expect(env?.AHPD_TEST_HELD_BACK_TOKEN).toBeUndefined();
});

it('builds the CLI env from the base the host handed the session, not process.env', async () => {
  const env = await envOf({ childEnv: { PATH: '/only/this', HOME: '/home/x' } });
  expect(env?.PATH).toBe('/only/this');
  expect(env?.HOME).toBe('/home/x');
  expect(env?.ANTHROPIC_API_KEY).toBeUndefined();
});

it('gives the usage read the token and none of the held-back names', async () => {
  let seen: Record<string, string | undefined> | undefined;
  const run: UsageQuery = ({ options }) => {
    seen = (options as { env?: Record<string, string | undefined> }).env;
    return (async function* () { /* nothing */ })() as unknown as ReturnType<UsageQuery>;
  };
  await usageOf('tok', 'user:profile', run);
  expect(seen?.CLAUDE_CODE_OAUTH_TOKEN).toBe('tok');
  expect(seen?.ANTHROPIC_API_KEY).toBeUndefined();
  expect(seen?.AHPD_TEST_HELD_BACK_TOKEN).toBeUndefined();
});
