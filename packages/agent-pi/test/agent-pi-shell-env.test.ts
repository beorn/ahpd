import { beforeEach, expect, it, vi } from 'vitest';
import { openPi } from '../src/backend.js';
import { loadPi } from '../src/pi.js';

/*
 * The environment of the commands pi's own shell tool runs.
 *
 * pi runs in this process, so a command would otherwise start from the
 * daemon's whole environment. The tool is rebuilt for every session, with a
 * spawn hook that sets each command's environment to the host's base, pi's own
 * `PATH` entry, and the variables the session names.
 */

const built = vi.hoisted(() => ({
  hooks: [] as ((context: { command: string; cwd: string; env: Record<string, string | undefined> }) => { env: Record<string, string | undefined> })[],
}));

vi.mock('@earendil-works/pi-coding-agent', () => ({
  SessionManager: { inMemory: () => ({}), create: () => ({}), open: () => ({}), listAll: async () => [] },
  parseSessionEntries: () => [],
  SettingsManager: { create: () => ({}) },
  createAgentSessionServices: async () => ({}),
  // The tool is built before the session is, and the session is not what is under test.
  createAgentSessionFromServices: async () => { throw new Error('session not needed'); },
  createBashToolDefinition: (_cwd: string, options: { spawnHook: (typeof built.hooks)[number] }) => {
    built.hooks.push(options.spawnHook);
    return { name: 'bash' };
  },
  createPowerShellToolDefinition: (_cwd: string, options: { spawnHook: (typeof built.hooks)[number] }) => {
    built.hooks.push(options.spawnHook);
    return { name: 'powershell' };
  },
  defineTool: (tool: unknown) => tool,
  ModelRuntime: { create: async () => ({ getAvailable: async () => [] }) },
  ModelRegistry: class { registerProvider(): void {} },
  getAgentDir: () => '/nonexistent/pi-agent',
}));

vi.mock('@earendil-works/pi-ai', () => ({
  getSupportedThinkingLevels: () => ['off'],
  Type: { Unsafe: (schema: unknown) => schema },
}));

beforeEach(async () => {
  built.hooks = [];
  await loadPi();
  process.env.AHPD_TEST_HELD_BACK_TOKEN = 'held-back';
});

/** The environment the hook of the shell tool a session built gives a command pi started with the daemon's own. */
const commandEnv = async (options: { childEnv?: Record<string, string>; env?: Record<string, string> }): Promise<Record<string, string | undefined>> => {
  built.hooks = [];
  await expect(openPi({ cwd: '/tmp', ...options })).rejects.toThrow('session not needed');
  const hook = built.hooks.at(-1);
  if (hook === undefined) throw new Error('no shell tool was built');
  return hook({ command: 'env', cwd: '/tmp', env: { ...process.env, PATH: '/pi/bin:/usr/bin' } }).env;
};

it('gives a command the base and not the daemon\'s own variables, with no record env', async () => {
  const env = await commandEnv({ childEnv: { HOME: '/home/x', PATH: '/usr/bin' } });
  expect(env['AHPD_TEST_HELD_BACK_TOKEN']).toBeUndefined();
  expect(env['HOME']).toBe('/home/x');
});

it('keeps pi\'s PATH entry', async () => {
  expect((await commandEnv({ childEnv: { PATH: '/usr/bin' } }))['PATH']).toBe('/pi/bin:/usr/bin');
});

it('lays the session\'s variables over the base, and still holds back the daemon\'s own', async () => {
  const env = await commandEnv({ childEnv: { HOME: '/home/x' }, env: { OPENROUTER_API_KEY: 'k', HOME: '/home/y' } });
  expect(env['OPENROUTER_API_KEY']).toBe('k');
  expect(env['HOME']).toBe('/home/y');
  expect(env['AHPD_TEST_HELD_BACK_TOKEN']).toBeUndefined();
});

it('builds the allowlist itself when it is handed no base', async () => {
  const env = await commandEnv({});
  expect(env['AHPD_TEST_HELD_BACK_TOKEN']).toBeUndefined();
});
