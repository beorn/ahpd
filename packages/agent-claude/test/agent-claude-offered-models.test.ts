import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import type { Bag } from '@ahpd/sdk';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * The models a Claude agent offers, only where a credential is set up.
 *
 * VS Code's Claude agent publishes no models where the account the SDK
 * reports is set up for nothing: the CLI lists the models it knows whatever
 * signs it in. A session here signs in with a login the record names, a key
 * of the variant's own, or the CLI's own account, so the models are offered
 * where any of them is set up, and none where none is.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgent.ts#L1002-L1021
 */

const sdk = vi.hoisted(() => ({ account: {} as Record<string, unknown>, env: [] as (Record<string, string> | undefined)[] }));

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  query: (params: { options?: { env?: Record<string, string> } }) => (sdk.env.push(params.options?.env), {
    initializationResult: async () => ({ account: sdk.account, models: [{ value: 'sonnet', displayName: 'Sonnet' }] }),
    mcpServerStatus: async () => [],
    reloadSkills: async () => ({ skills: [] }),
    reloadPlugins: async () => ({ plugins: [] }),
    close: () => {},
  }),
}));

// The personal folder a probe reads and its watch watches, one of the case's own.
const home = mkdtempSync(join(tmpdir(), 'ahpd-offered-'));
const before = process.env.CLAUDE_CONFIG_DIR;
process.env.CLAUDE_CONFIG_DIR = join(home, 'config');
afterAll(() => {
  if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = before;
  clearFolder(home);
});

const { claude } = await import('../src/claude.js');
const { OpenLogins } = await import('../src/logins.js');
type Logins = InstanceType<typeof OpenLogins>;

/** No sign-in at all, as the CLI reports one: no token, no key, Anthropic's own API. */
const NOBODY = { tokenSource: 'none', apiProvider: 'firstParty' };

/** The agent of a record with these values, over these open logins. */
const agentOf = (values: Bag, logins?: Logins) => claude({
  paths: [home],
  presetOf: () => values,
  ...(logins === undefined ? {} : { logins: { open: logins, owner: () => 'host' as const } }),
});

/** The model ids a record with these values offers, the CLI reporting `account`. */
const offered = async (account: Record<string, unknown>, values: Bag = {}, logins?: Logins): Promise<string[]> => {
  sdk.account = account;
  return ((await agentOf(values, logins).probe?.())?.models ?? []).map((one) => one.id);
};

it('offers the CLI\'s models where its own account is set up, and none where it is not', async () => {
  // A claude.ai sign-in, a token, a key and a provider of its own.
  expect(await offered({ email: 'softov@brbyte.com', subscriptionType: 'Claude Max', apiProvider: 'firstParty' })).toEqual(['sonnet']);
  expect(await offered({ tokenSource: 'CLAUDE_CODE_OAUTH_TOKEN', apiProvider: 'firstParty' })).toEqual(['sonnet']);
  expect(await offered({ apiKeySource: 'ANTHROPIC_API_KEY', apiProvider: 'firstParty' })).toEqual(['sonnet']);
  expect(await offered({ apiProvider: 'bedrock' })).toEqual(['sonnet']);
  expect(await offered(NOBODY)).toEqual([]);
});

it('offers a record\'s models where its own environment holds a key, the CLI holding no account', async () => {
  expect(await offered(NOBODY, { env: { ANTHROPIC_AUTH_TOKEN: 'sk-router' } })).toEqual(['sonnet']);
  expect(await offered(NOBODY, { env: { CLAUDE_CODE_USE_BEDROCK: '1' } })).toEqual(['sonnet']);
  // Its own model list, with nothing to sign in with, is offered no more than the CLI's.
  expect(await offered(NOBODY, { models: [{ id: 'claude-sonnet-5' }] })).toEqual([]);
});

it('offers a record\'s models while a login it names is open, and asks for a probe as one opens and stops', async () => {
  const logins = new OpenLogins();
  const values = { logins: ['work'] };
  expect(await offered(NOBODY, values, logins)).toEqual([]);
  let asked = 0;
  const stop = agentOf(values, logins).probeChanged?.(() => { asked += 1; });
  try {
    const close = logins.opened({ id: 'work', adapter: 'claude-login', owner: 'host', config: { token: 'token-work' } });
    expect(asked).toBe(1);
    expect(await offered(NOBODY, values, logins)).toEqual(['sonnet']);
    // A login the record does not name moves nothing.
    logins.opened({ id: 'personal', adapter: 'claude-login', owner: 'host', config: { token: 'token-personal' } });
    expect(asked).toBe(1);
    close();
    expect(asked).toBe(2);
    expect(await offered(NOBODY, values, logins)).toEqual([]);
  }
  finally { stop?.(); }
});

it('probes on the first open login the record names, so the models are the ones its sessions are told', async () => {
  const logins = new OpenLogins();
  const values = { logins: ['gone', 'work', 'personal'] };
  logins.opened({ id: 'work', adapter: 'claude-login', owner: 'host', config: { token: 'token-work' } });
  logins.opened({ id: 'personal', adapter: 'claude-login', owner: 'host', config: { token: 'token-personal' } });
  const key = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sk-daemon';
  try {
    sdk.env = [];
    await offered(NOBODY, values, logins);
    expect(sdk.env[0]?.CLAUDE_CODE_OAUTH_TOKEN).toBe('token-work');
    // A key the CLI would sign in with before the token is not handed over.
    expect(sdk.env[0]?.ANTHROPIC_API_KEY).toBeUndefined();
    expect(sdk.env[0]?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false');
    // A record that names no login probes the CLI's own account in the daemon's environment, without the account's connectors.
    sdk.env = [];
    await offered(NOBODY);
    expect(sdk.env[0]?.ANTHROPIC_API_KEY).toBe('sk-daemon');
    expect(sdk.env[0]?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false');
  }
  finally {
    if (key === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = key;
  }
});

it('reads a model source with the record\'s own key on its endpoint, the token before the API key', async () => {
  const seen: (string | undefined)[] = [];
  vi.stubGlobal('fetch', async (_url: string, init?: { headers?: Record<string, string> }) => {
    seen.push(init?.headers?.authorization);
    return new Response(JSON.stringify({ data: [{ id: 'deepseek-flash' }] }));
  });
  sdk.account = NOBODY;
  const listed = async (env: Bag): Promise<string[]> => ((await claude({
    paths: [home],
    modelSources: [{ fetch: 'https://api.deepseek.com/models' }],
    presetOf: () => ({ env }),
  }).probe?.())?.models ?? []).map((one) => one.id);
  try {
    expect(await listed({ ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic', ANTHROPIC_API_KEY: 'sk-api' })).toEqual(['deepseek-flash']);
    await listed({ ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic', ANTHROPIC_API_KEY: 'sk-api', ANTHROPIC_AUTH_TOKEN: 'sk-token' });
    // A record on another endpoint keeps its key there.
    await listed({ ANTHROPIC_BASE_URL: 'https://openrouter.ai/api', ANTHROPIC_AUTH_TOKEN: 'sk-token' });
  }
  finally {
    vi.unstubAllGlobals();
  }
  expect(seen).toEqual(['Bearer sk-api', 'Bearer sk-token', undefined]);
});
