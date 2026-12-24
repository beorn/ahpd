import { loggerOf } from '../src/log.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { ROOT } from '../src/host/channels.js';
import { heldToGrants } from '../src/host/gate.js';
import { foldHostOptions, pluginHost } from '../src/plugins/plugins.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { sdkVersion } from '../src/version.js';
import { echo } from '../../../examples/echo/agent.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { call, can, hello, host as gateHost, peer, watching } from './users-gate-helpers.js';
import type { Bag } from './users-gate-helpers.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { Connection, HostTool } from '../src/types/host.js';
import type { LoaderContext, PluginPeer } from '../src/types/plugin.js';
import type { Session } from '../src/types/session.js';
import type { Grant, Principal } from '../src/types/users.js';

/*
 * A plugin's own connection on a host with no users directory.
 *
 * Such a host trusts every connection, as a one-person host does, except a
 * plugin's own: it may do what its entry's `grants` say and nothing more, at
 * the command gate and at the action gate alike.
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-plugin-grants-no-users-'));

/** The context every plugin in this repository is handed, without a daemon. */
const context = (): LoaderContext => ({
  path: DIR, paths: [DIR], version: sdkVersion(), hostName: 'test', configDir: DIR, log: loggerOf(() => {}), say: () => {},
});

/** A session of the host's own agent, which the plugin did not register. */
const OTHER = 'other:/two';

/** A host with no users, one plugin whose entry grants `session:read`, and a session a person made. */
async function hosting() {
  const { host: plugin, contribution } = pluginHost('reader', context(), { grants: ['session:read'] });
  const { options } = foldHostOptions({
    path: DIR,
    agents: [{ ...echo({ path: DIR, pace: 0 }), provider: 'other', displayName: 'Other' }],
    sessions: memorySessions(),
  }, [contribution]);
  const host = createHost(options);
  for (const one of options.pluginConnects ?? []) one.host = host;
  const person = host.accept(peer());
  await hello(person);
  await call(person, 'createSession', { channel: OTHER, provider: 'other' });
  return { host, plugin, person };
}

/** The plugin's connection, opened, with what the host said on it kept. */
async function connected(plugin: Awaited<ReturnType<typeof hosting>>['plugin']): Promise<{ conn: PluginPeer; heard: Bag[] }> {
  const conn = plugin.connect();
  const heard: Bag[] = [];
  conn.onMessage((message) => { heard.push(message as Bag); });
  await conn.request('initialize', { clientId: 'reader', protocolVersions: ['0.9.0'] });
  return { conn, heard };
}

/** What a request answered, or the message of its refusal. */
const outcome = (asked: Promise<unknown>): Promise<unknown> =>
  asked.then((result) => ({ result }), (error: { message: string }) => ({ refused: error.message }));

/** Wait until `check` holds, for at most two seconds. */
const until = async (check: () => boolean): Promise<void> => {
  const end = Date.now() + 2000;
  while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 10));
};

it('lets a plugin do what its grants say on a host with no users', async () => {
  const { plugin } = await hosting();
  const { conn } = await connected(plugin);

  expect(await outcome(conn.request('subscribe', { channel: OTHER }))).toMatchObject({ result: { snapshot: {} } });
});

it('refuses a plugin a command its grants do not hold, on a host with no users', async () => {
  const { plugin } = await hosting();
  const { conn } = await connected(plugin);

  const terminal = await outcome(conn.request('createTerminal', { channel: 'ahp-terminal:/t', session: OTHER }));
  const session = await outcome(conn.request('createSession', { channel: 'other:/three', provider: 'other' }));

  expect(terminal).toMatchObject({ refused: expect.stringContaining('plugin:reader may not terminal:') });
  expect(session).toMatchObject({ refused: expect.stringContaining('plugin:reader may not session:') });
});

it('refuses a plugin an action its grants do not hold, on a host with no users', async () => {
  const { plugin } = await hosting();
  const { conn, heard } = await connected(plugin);
  await conn.request('subscribe', { channel: 'ahp-root://' });

  conn.notify('dispatchAction', { channel: 'ahp-root://', clientSeq: 1, action: { type: 'root/configChanged', config: { workspaceTrust: 'all' } } });
  const rejected = (): string[] => heard
    .filter((one) => one.method === 'action' && typeof one.params?.rejectionReason === 'string')
    .map((one) => String(one.params.rejectionReason));
  await until(() => rejected().length > 0);

  expect(rejected()).toEqual([expect.stringContaining('plugin:reader may not')]);
});

it('still trusts a person and the root on a host with no users', async () => {
  const { person } = await hosting();

  expect(await outcome(call(person, 'createSession', { channel: 'other:/four', provider: 'other' }))).not.toMatchObject({ refused: expect.anything() });
});

/*
 * Every other grant check a host with no users directory skipped.
 *
 * Each case below is a plugin's own connection on a host with no users
 * directory, refused or shown nothing without the one grant its check asks
 * for and let through with it, and the root connection on the same host,
 * which stays trusted.
 */

/** A plugin's own principal, frozen as `host.connect()` serves it. */
const pluginPrincipal = (grants: Grant[], name = 'pipe'): Principal => Object.freeze({
  id: `plugin:${name}`, plugin: name, roles: Object.freeze([]), grants: Object.freeze([...grants]), can: can(grants),
});

/** Let dispatches and the writes behind them come to. */
const settle = async (times = 8): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((done) => { setTimeout(done, 0); });
};

/** Yield until `ready` says so, failing with `what` when it never does. */
const waitFor = async (ready: () => boolean, what: string): Promise<void> => {
  const end = Date.now() + WAIT_MS;
  while (Date.now() < end) {
    if (ready()) return;
    await new Promise((done) => { setTimeout(done, 5); });
  }
  throw new Error(`${what} never happened in ${WAIT_MS} ms`);
};

type Client = ReturnType<ReturnType<typeof gateHost>['accept']>;

/** The rejection reasons a watching peer was sent. */
const rejections = (seen: ReturnType<typeof watching>): string[] => seen.seen
  .filter((one) => one.method === 'action' && typeof one.params.rejectionReason === 'string')
  .map((one) => String(one.params.rejectionReason));

describe('heldToGrants', () => {
  it('holds a plugin to its grants with or without a directory, and nobody else on a host with none', () => {
    const plugin = { principal: pluginPrincipal([]) } as unknown as Connection;
    const person = { principal: { id: 'ana', roles: [], can: () => false } } as unknown as Connection;
    const rootConnection = { root: true, principal: pluginPrincipal([]) } as unknown as Connection;
    expect(heldToGrants(rootConnection, true)).toBe(false);
    expect(heldToGrants(rootConnection, false)).toBe(false);
    expect(heldToGrants(person, true)).toBe(true);
    expect(heldToGrants(plugin, true)).toBe(true);
    expect(heldToGrants(plugin, false)).toBe(true);
    expect(heldToGrants(person, false)).toBe(false);
    expect(heldToGrants({} as Connection, false)).toBe(false);
    expect(heldToGrants(undefined, false)).toBe(false);
    expect(heldToGrants(undefined, true)).toBe(true);
  });
});

/*
 * Allow All in a permission answer turns on the session's autoApprove, a
 * change of the session's config: `session:configure` (chatactions.ts).
 */
describe('Allow All with no users directory', () => {
  /** The echo backend asking about one bash call per turn, keeping every answer. */
  const asking = (answers: [string, boolean, string | undefined][]): Agent => {
    const base = echo({ path: DIR, pace: 50 });
    return {
      ...base,
      provider: 'asking',
      create: (start: Start): Session => {
        const session = base.create(start) as Session;
        return {
          ...session,
          sendMessage: (...args: Parameters<Session['sendMessage']>) => {
            void session.sendMessage(...args);
            const turnId = args[0];
            start.emit('chat', { type: 'chat/toolCallStart', turnId, toolCallId: `call-${turnId}`, toolName: 'bash', displayName: 'Bash' });
            start.emit('chat', {
              type: 'chat/toolCallReady', turnId, toolCallId: `call-${turnId}`, invocationMessage: 'Run make', toolInput: 'make build', confirmationTitle: 'Run Bash?',
              permissionKind: 'shell', shellCommand: 'make build', shellLanguage: 'bash',
            });
          },
          confirm: (toolCallId: string, approved: boolean, optionId?: string) => { answers.push([toolCallId, approved, optionId]); return true; },
        };
      },
    };
  };

  /** A host with a question pending in a session's chat, and who answers it: the plugin with `grants`, or root; `ownAgent` makes the asking agent the plugin's. */
  const answering = async (who: Grant[] | 'root', ownAgent = false) => {
    const answers: [string, boolean, string | undefined][] = [];
    const made = gateHost({ agents: [asking(answers)], ...(ownAgent ? { agentStarts: { asking: { by: 'pipe' } } } : {}) });
    const owner = watching();
    const rootClient = made.accept(owner, undefined, true);
    await hello(rootClient, 'root');
    expect(await call(rootClient, 'createSession', { channel: 'asking:/one', provider: 'asking' })).toHaveProperty('result');
    const opened = await call(rootClient, 'subscribe', { channel: 'asking:/one' }) as { result: { snapshot: { state: { defaultChat: string } } } };
    const chat = opened.result.snapshot.state.defaultChat;
    await call(rootClient, 'subscribe', { channel: chat });
    await rootClient.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'a turn long enough to be asked about', origin: { kind: 'user' } } } } });
    await waitFor(() => owner.seen.some((one) => one.method === 'action' && one.params.action?.type === 'chat/toolCallReady'), 'the question');
    await settle();
    const seen = watching();
    const answerer = who === 'root' ? rootClient : made.accept(seen, pluginPrincipal(who));
    if (who !== 'root') await hello(answerer, 'pipe');
    await answerer.handle({ method: 'dispatchAction', params: { channel: chat, action: { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-t1', approved: true, confirmed: 'user-action', selectedOptionId: 'allow-all-session' } } });
    await settle();
    const autoApproved = owner.seen.some((one) => one.method === 'action' && one.params.action?.type === 'session/configChanged'
      && (one.params.action.config as Record<string, unknown>)?.autoApprove === 'autoApprove');
    return { answers, refused: rejections(seen), autoApproved };
  };

  it('refuses a plugin without session:configure, and the call keeps asking; takes it from one holding the grant and from root', async () => {
    const got = await answering(['chat:answer']);
    expect(got.refused).toEqual(['plugin:pipe may not session:configure here']);
    expect(got.answers).toEqual([]);
    expect(got.autoApproved).toBe(false);

    for (const who of [['chat:answer', 'session:configure'] as Grant[], 'root' as const]) {
      const got = await answering(who);
      expect(got.refused).toEqual([]);
      expect(got.answers).toEqual([['call-t1', true, 'allow-all-session']]);
      expect(got.autoApproved).toBe(true);
    }
  });

  it('takes it from a plugin with no grants in a session of an agent it registered, as a bot relays a person\'s answer', async () => {
    const got = await answering([], true);
    expect(got.refused).toEqual([]);
    expect(got.answers).toEqual([['call-t1', true, 'allow-all-session']]);
    expect(got.autoApproved).toBe(true);
  });
});

/*
 * A session placed on a computer its agent names as a source is a machine
 * made for whoever asked: `computer:write` (sessionmethods.ts).
 */
describe('a session placed on a computer with no users directory', () => {
  const placing = (): Agent => ({ ...echo({ path: DIR, pace: 0 }), provider: 'placed', placeSession: () => ({ computer: 'disposable:s' }) });

  it('refuses a plugin without computer:write, and lets one holding it and root past that question', async () => {
    const made = gateHost({ agents: [placing()] });
    const without = made.accept(watching(), pluginPrincipal(['session:*']));
    await hello(without, 'pipe');
    expect(await call(without, 'createSession', { channel: 'placed:/one', provider: 'placed' }))
      .toMatchObject({ code: -32009, message: 'plugin:pipe may not computer:write here' });

    // Past the question, what stops the start names the machine, not the grant.
    const holding = made.accept(watching(), pluginPrincipal(['session:*', 'computer:*']));
    await hello(holding, 'pipe');
    const granted = await call(holding, 'createSession', { channel: 'placed:/two', provider: 'placed' }) as { message?: string };
    expect(granted.message).toContain('this host has no computer plugin that makes a machine from it');
    expect(granted.message).not.toContain('computer:write');

    const rootClient = made.accept(watching(), undefined, true);
    await hello(rootClient, 'root');
    const asRoot = await call(rootClient, 'createSession', { channel: 'placed:/three', provider: 'placed' }) as { message?: string };
    expect(asRoot.message).toContain('this host has no computer plugin that makes a machine from it');
  });
});

/*
 * The daemon's own root config keys need `config:settings`, and the account
 * an agent bills to needs `account:status` (gate.ts `seesConfig` and
 * `seesAccount`).
 */
describe('the root config with no users directory', () => {
  const SIGNED_IN = { status: 'signedIn', email: 'ana@example.com', planType: 'max', observedAt: 1_700_000_000_000 } as const;

  const configured = () => gateHost({
    agents: [{ ...echo({ path: DIR, pace: 0 }), provider: 'claude', probe: async () => ({ models: [], commands: [], customizations: [], account: SIGNED_IN }) }],
    rootConfig: {
      schema: () => ({ type: 'object', properties: { 'ahpd.port': { type: 'number', title: 'Port' } } }),
      values: async () => ({ 'ahpd.port': 7600 }),
      write: async () => ({}),
    },
  });

  /** What one connection reads of the root config's values. */
  const valuesFor = async (made: ReturnType<typeof configured>, who: Grant[] | 'root'): Promise<Record<string, unknown>> => {
    const client: Client = who === 'root' ? made.accept(watching(), undefined, true) : made.accept(watching(), pluginPrincipal(who));
    await hello(client, who === 'root' ? 'root' : 'pipe');
    await settle();
    const opened = await call(client, 'subscribe', { channel: ROOT }) as { result?: { snapshot: { state: { config: { values: Record<string, unknown> } } } } };
    expect(opened).toHaveProperty('result');
    return opened.result!.snapshot.state.config.values;
  };

  it('shows a plugin neither the daemon\'s keys nor the account without the grants, and each with its own', async () => {
    const made = configured();
    const none = await valuesFor(made, []);
    expect(none).not.toHaveProperty('ahpd.port');
    expect(none).not.toHaveProperty('ahpd.claudeAccount');

    const settings = await valuesFor(made, ['config:settings']);
    expect(settings['ahpd.port']).toBe(7600);
    expect(settings).not.toHaveProperty('ahpd.claudeAccount');

    const account = await valuesFor(made, ['account:status']);
    expect(account['ahpd.claudeAccount']).toEqual(SIGNED_IN);
    expect(account).not.toHaveProperty('ahpd.port');

    const asRoot = await valuesFor(made, 'root');
    expect(asRoot['ahpd.port']).toBe(7600);
    expect(asRoot['ahpd.claudeAccount']).toEqual(SIGNED_IN);
  });
});

/*
 * A chat attached to a message hands the model an excerpt of its transcript,
 * which needs `session:read` (lifecycle.ts `mayRead`).
 */
describe('a chat attached to a message with no users directory', () => {
  /** The echo backend, keeping what every message it was sent attached. */
  const recording = (sent: unknown[][]): Agent => {
    const base = echo({ path: DIR, pace: 0 });
    return {
      ...base,
      provider: 'base',
      create: (start: Start): Session => {
        const session = base.create(start) as Session;
        return {
          ...session,
          sendMessage: (...args: Parameters<Session['sendMessage']>) => {
            sent.push([...(args[3] ?? [])]);
            return session.sendMessage(...args);
          },
        };
      },
    };
  };

  /** A finished turn in one session's chat, and a message in another's attaching it, sent by `who`. */
  const attaching = async (who: Grant[] | 'root'): Promise<string> => {
    const sent: unknown[][] = [];
    const made = gateHost({ agents: [recording(sent)] });
    const owner = watching();
    const rootClient = made.accept(owner, undefined, true);
    await hello(rootClient, 'root');
    const chatOf = async (uri: string): Promise<string> => {
      expect(await call(rootClient, 'createSession', { channel: uri, provider: 'base' })).toHaveProperty('result');
      const opened = await call(rootClient, 'subscribe', { channel: uri }) as { result: { snapshot: { state: { defaultChat: string } } } };
      await call(rootClient, 'subscribe', { channel: opened.result.snapshot.state.defaultChat });
      return opened.result.snapshot.state.defaultChat;
    };
    const review = await chatOf('base:/review');
    const live = await chatOf('base:/live');
    await rootClient.handle({ method: 'dispatchAction', params: { channel: review, action: { type: 'chat/turnStarted', turnId: 'r1', startedAt: new Date().toISOString(), message: { text: 'a secret only a reader may see', origin: { kind: 'user' } } } } });
    await waitFor(() => owner.seen.some((one) => one.method === 'action' && one.params.channel === review && one.params.action?.type === 'chat/turnComplete'), 'the reviewed turn');
    const before = sent.length;
    const seen = watching();
    const sender = who === 'root' ? rootClient : made.accept(seen, pluginPrincipal(who));
    if (who !== 'root') await hello(sender, 'pipe');
    await sender.handle({ method: 'dispatchAction', params: { channel: live, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'see this', origin: { kind: 'user' }, attachments: [{ type: 'chat', resource: review, label: 'Review' }] } } } });
    await waitFor(() => sent.length > before, 'the message reaching the backend');
    expect(rejections(seen)).toEqual([]);
    return JSON.stringify(sent.at(-1));
  };

  it('leaves the excerpt off for a plugin without session:read, and hands it over with the grant and to root', async () => {
    const without = await attaching(['chat:send', 'chat:turns']);
    expect(without).toContain('The user referenced another chat');
    expect(without).not.toContain('a secret only a reader may see');

    expect(await attaching(['chat:send', 'chat:turns', 'session:read'])).toContain('a secret only a reader may see');
    expect(await attaching('root')).toContain('a secret only a reader may see');
  });
});

/*
 * A host tool called with no session is offered by its `grant` (tooling.ts
 * `callerMay`). The server's `/mcp` door names root or a signed-in person, but
 * `Host.sessionlessTools` takes any caller, and a caller whose principal is a
 * plugin's is held to its grants as its connection is.
 */
describe('a sessionless tool with no users directory', () => {
  const reading: HostTool = {
    definition: { name: 'read_probe', title: 'Read probe', description: 'Needs session:read.', inputSchema: { type: 'object', properties: {} } },
    sessionless: true,
    grant: 'session:read',
    run: () => 'read',
  };

  it('is not offered to a plugin without its grant, and is to one holding it, to root and to a caller with no principal', () => {
    const made = gateHost({ tools: [reading] });
    const names = (caller: Parameters<typeof made.sessionlessTools>[0]): string[] => made.sessionlessTools(caller).map((one) => one.definition.name);
    expect(names({ principal: pluginPrincipal([]) })).not.toContain('read_probe');
    expect(names({ principal: pluginPrincipal(['session:read']) })).toContain('read_probe');
    expect(names({ root: true })).toContain('read_probe');
    expect(names({})).toContain('read_probe');
  });
});

/*
 * A session on a host agent needs `session:write` of whoever starts it
 * (agents/usable.ts `mayUseAgent`).
 */
describe('a host agent with no users directory', () => {
  it('is refused to a plugin without session:write, as an agent the host does not serve, and is a plugin\'s holding it and root\'s', async () => {
    const made = gateHost();
    const without = made.accept(watching(), pluginPrincipal(['session:create']));
    await hello(without, 'pipe');
    expect(await call(without, 'createSession', { channel: 'base:/one', provider: 'base' }))
      .toMatchObject({ code: -32002, message: 'No agent provider registered for: base' });

    const holding = made.accept(watching(), pluginPrincipal(['session:create', 'session:write']));
    await hello(holding, 'pipe');
    expect(await call(holding, 'createSession', { channel: 'base:/two', provider: 'base' })).toHaveProperty('result');

    const rootClient = made.accept(watching(), undefined, true);
    await hello(rootClient, 'root');
    expect(await call(rootClient, 'createSession', { channel: 'base:/three', provider: 'base' })).toHaveProperty('result');
  });
});
