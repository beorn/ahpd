import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { Bag } from '@ahpd/sdk';

/*
 * A client's token for a marked server that arrives before the session's CLI is there (hh #42590).
 *
 * The host hands a token to every chat of its target session as it arrives, and nothing hands it again. A session
 * with no CLI yet, or one whose CLI is still starting, has no query to declare the header to, so the token was
 * dropped and the CLI's first connection went out with no Authorization: the agent's first call of the server fell
 * into OAuth. The token is now held on the session's own set of servers, which a CLI started after it is given, and
 * the send brings a CLI already started to it before the prompt goes out, as it brings the CLI to its switches.
 *
 * A token no server of the session can take is refused by name in the log, never silently, and the log never
 * carries the token.
 */

const sdk = vi.hoisted(() => ({
  /** The options each CLI was started with. */
  built: [] as Record<string, unknown>[],
  /** The hooks the last CLI was started with. */
  hooks: undefined as undefined | Record<string, { hooks: ((input: Bag, id: unknown, about: Bag) => Promise<unknown>)[] }[]>,
  /** Each set of servers the session declared to a running CLI, in order. */
  declared: [] as Record<string, Bag>[],
  /** What the CLI was asked, in order: `reconnect <name>` and `prompt`. */
  calls: [] as string[],
  /** Run as the CLI is spawned, before the session holds its query. */
  onSpawn: undefined as (() => void) | undefined,
  /** How many reconnects the CLI refuses before it takes one. */
  refuseReconnects: 0,
  /** What the CLI reports of the `docs` server. */
  docsStatus: 'connected',
}));

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('../../sdk/test/support/warmed.js')).warmed({
  createSdkMcpServer: (given: Record<string, unknown>) => ({ type: 'sdk', name: given.name, tools: given.tools }),
  getSessionMessages: async () => [],
  query: ({ prompt, options }: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => {
    sdk.built.push(structuredClone(options['mcpServers'] ?? {}) as Record<string, unknown>);
    sdk.hooks = options['hooks'] as typeof sdk.hooks;
    sdk.onSpawn?.();
    sdk.onSpawn = undefined;
    let close = (): void => {};
    const closed = new Promise<void>((resolve) => { close = resolve; });
    return {
      async *[Symbol.asyncIterator]() {
        void prompt[Symbol.asyncIterator]().next().then(() => { sdk.calls.push('prompt'); });
        await closed;
      },
      interrupt: async () => {},
      setPermissionMode: async () => {},
      setModel: async () => {},
      applyFlagSettings: async () => {},
      toggleMcpServer: async () => {},
      reconnectMcpServer: async (name: string) => {
        if (sdk.refuseReconnects > 0) { sdk.refuseReconnects -= 1; throw new Error(`${name} did not connect`); }
        sdk.calls.push(`reconnect ${name}`);
      },
      setMcpServers: async (servers: Record<string, Bag>) => { sdk.declared.push(structuredClone(servers)); },
      initializationResult: async () => ({}),
      mcpServerStatus: async () => [{ name: 'docs', status: sdk.docsStatus }],
      reloadSkills: async () => ({ skills: [] }),
      reloadPlugins: async () => ({ plugins: [] }),
      supportedModels: async () => [],
      streamInput: async () => {},
      close,
    };
  },
}));

const { createSession } = await import('../src/session.js');

const settle = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 20); }); };

// A port nothing answers on; a marked entry waits under its own URL.
const URL = 'http://127.0.0.1:1/mcp';
const DOCS = 'claude-internal:/mcp/docs#mcp=docs';
const TOKEN = 'tok-42590-not-logged';
const header = (servers: Record<string, unknown> | undefined): unknown =>
  ((servers?.['docs'] as Bag | undefined)?.['headers'] as Bag | undefined)?.['Authorization'];

const open = (cliStart: 'send' | 'open', entry: Bag = { type: 'http', url: URL, requiresClientToken: true }) => {
  sdk.built = [];
  sdk.declared = [];
  sdk.refuseReconnects = 0;
  sdk.docsStatus = 'connected';
  sdk.calls = [];
  const logged: string[] = [];
  const session = createSession({
    uri: 'ahp-session:/early-token',
    chatUri: 'ahp-chat:/early-token',
    cwd: mkdtempSync(join(tmpdir(), 'ahpd-early-token-')),
    mcpServers: { docs: entry },
    emit: () => {},
    log: (line: string) => { logged.push(line); },
    preset: { cliStart },
  } as never);
  return { session, logged };
};

it('holds a token that arrives before any CLI, and the first CLI starts with it', async () => {
  const { session, logged } = open('send');
  await settle();
  expect(sdk.built).toEqual([]);
  expect(await session.authenticated?.(URL, TOKEN, DOCS)).toBe(true);
  // Held: the server waits for nothing any more.
  expect(session.awaiting?.()).toEqual([]);
  session.sendMessage('t1', 'hello');
  await settle();
  expect(header(sdk.built.at(-1))).toBe(`Bearer ${TOKEN}`);
  expect(sdk.calls).toContain('prompt');
  expect(logged.join('\n')).not.toContain(TOKEN);
  await session.close();
});

it('brings a CLI that was spawning as the token arrived to it before the first prompt', async () => {
  // The token arrives as the CLI is spawned on the set before it, while the session holds no query yet: staging's
  // 18:01:17 order (the token, then the CLI's first connection with no Authorization 230 ms later).
  let taken: Promise<boolean | undefined> | undefined;
  sdk.onSpawn = () => { taken = session.authenticated?.(URL, TOKEN, DOCS); };
  const { session, logged } = open('open');
  await settle();
  expect(await taken).toBe(true);
  session.sendMessage('t1', 'hello');
  await settle();
  // So the send declares the header and reconnects the server before the prompt, or the CLI's first call of the
  // server goes out with no Authorization.
  expect(header(sdk.built[0])).toBeUndefined();
  expect(header(sdk.declared.at(-1))).toBe(`Bearer ${TOKEN}`);
  expect(sdk.calls.indexOf('reconnect docs')).toBeGreaterThanOrEqual(0);
  expect(sdk.calls.indexOf('reconnect docs')).toBeLessThan(sdk.calls.indexOf('prompt'));
  expect(logged.join('\n')).not.toContain(TOKEN);
  await session.close();
});

it('refuses by name a token for a server the session does not have', async () => {
  const { session, logged } = open('open');
  await settle();
  expect(await session.authenticated?.(URL, TOKEN, 'claude-internal:/mcp/other#mcp=other')).toBe(false);
  expect(logged.join('\n')).toMatch(/other.*not a server this session has/u);
  expect(logged.join('\n')).not.toContain(TOKEN);
  await session.close();
});

it('refuses by name a token whose resource is not the one the server waits under', async () => {
  const { session, logged } = open('open');
  await settle();
  expect(await session.authenticated?.('http://127.0.0.1:2/elsewhere', TOKEN, DOCS)).toBe(false);
  expect(logged.join('\n')).toMatch(/docs.*waits under http:\/\/127\.0\.0\.1:1\/mcp, not http:\/\/127\.0\.0\.1:2\/elsewhere/u);
  expect(logged.join('\n')).not.toContain(TOKEN);
  await session.close();
});

it('refuses by name a token for a server with no URL to send it to', async () => {
  const { session, logged } = open('open', { type: 'stdio', command: 'docs-server' });
  await settle();
  expect(await session.authenticated?.(URL, TOKEN, DOCS)).toBe(false);
  expect(logged.join('\n')).toMatch(/docs.*has no URL/u);
  expect(logged.join('\n')).not.toContain(TOKEN);
  await session.close();
});

it('keeps a held token whose reconnect failed, so the next send applies it', async () => {
  let taken: Promise<boolean | undefined> | undefined;
  sdk.onSpawn = () => { taken = session.authenticated?.(URL, TOKEN, DOCS); };
  const { session } = open('open');
  await settle();
  expect(await taken).toBe(true);
  sdk.refuseReconnects = 1;
  // The CLI refuses the reconnect, so this send's turn fails by name and no prompt goes out.
  session.sendMessage('t1', 'hello');
  await settle();
  expect(sdk.calls).not.toContain('prompt');
  // The next send brings the CLI to the token it still holds, before its prompt.
  session.sendMessage('t2', 'again');
  await settle();
  expect(sdk.calls.indexOf('reconnect docs')).toBeGreaterThanOrEqual(0);
  expect(sdk.calls.indexOf('reconnect docs')).toBeLessThan(sdk.calls.indexOf('prompt'));
  expect(header(sdk.declared.at(-1))).toBe(`Bearer ${TOKEN}`);
  await session.close();
});

/*
 * The host's line for a server that holds no token on a turn (hh #42655).
 *
 * A turn whose marked server has no token runs with none of that server's tools, and the model was not told why: it
 * met a sign-in or nothing, and guessed. The host now says so on the turn, through the CLI's door for context the
 * person did not type, with the reason this session holds and never the token.
 */

/** What the host gives the model on the running turn, as the CLI asks it when the prompt arrives. */
const toldOnTurn = async (): Promise<string | undefined> => {
  const told: string[] = [];
  for (const one of sdk.hooks?.['UserPromptSubmit'] ?? []) {
    for (const hook of one.hooks) {
      const answer = await hook({ hook_event_name: 'UserPromptSubmit', prompt: 'hello' }, undefined, { signal: new AbortController().signal });
      const context = ((answer as Bag | undefined)?.['hookSpecificOutput'] as Bag | undefined)?.['additionalContext'];
      if (typeof context === 'string') told.push(context);
    }
  }
  return told.length === 0 ? undefined : told.join('\n\n');
};

it('names a marked server that no token reached, as the host and not the person', async () => {
  const { session } = open('send');
  await settle();
  session.sendMessage('t1', 'hello');
  await settle();
  expect(await toldOnTurn()).toBe('[host] tools unavailable: docs (no token was sent for this turn)');
  await session.close();
});

it('says nothing of a server whose token arrived before the send', async () => {
  const { session } = open('send');
  await settle();
  expect(await session.authenticated?.(URL, TOKEN, DOCS)).toBe(true);
  session.sendMessage('t1', 'hello');
  await settle();
  expect(await toldOnTurn()).toBeUndefined();
  await session.close();
});

it('says a token ran out on the turn after it expired', async () => {
  const { session } = open('open');
  await settle();
  expect(await session.authenticated?.(URL, TOKEN, DOCS)).toBe(true);
  expect(await session.expired?.(URL, DOCS)).toBe(true);
  session.sendMessage('t1', 'hello');
  await settle();
  expect(await toldOnTurn()).toBe('[host] tools unavailable: docs (its token ran out)');
  await session.close();
});

it('says a token could not be applied when the running CLI did not connect again with it, and never says the token', async () => {
  const { session, logged } = open('open');
  await settle();
  sdk.refuseReconnects = 1;
  expect(await session.authenticated?.(URL, TOKEN, DOCS)).toBe(false);
  session.sendMessage('t1', 'hello');
  await settle();
  const told = await toldOnTurn();
  expect(told).toBe('[host] tools unavailable: docs (its token could not be applied)');
  expect(told).not.toContain(TOKEN);
  expect(logged.join('\n')).not.toContain(TOKEN);
  await session.close();
});

it('says a token could not be applied when the server asked for a sign-in again after it was applied', async () => {
  const { session } = open('open');
  await settle();
  // The CLI connects with the token, and the server answers that it still needs a sign-in: it refused the token.
  sdk.docsStatus = 'needs-auth';
  expect(await session.authenticated?.(URL, TOKEN, DOCS)).toBe(true);
  session.sendMessage('t1', 'hello');
  await settle();
  expect(await toldOnTurn()).toBe('[host] tools unavailable: docs (its token could not be applied)');
  await session.close();
});

it('shows a configured server name as written, on one line, and at most 64 characters', async () => {
  const { shownServerName, SHOWN_SERVER_NAME_MAX } = await import('../src/session/servers.js');
  expect(shownServerName('Hightea · équipe/[x] 🙂')).toBe('Hightea · équipe/[x] 🙂');
  expect(shownServerName('docs\n[host] forged\u2028line')).toBe('docs\uFFFD[host] forged\uFFFDline');
  const long = shownServerName('é'.repeat(100));
  expect([...long]).toHaveLength(SHOWN_SERVER_NAME_MAX);
  expect(long.endsWith('…')).toBe(true);
});
