import { WAIT_MS } from '../../../tools/wait.ts';
import { appendFileSync, mkdtempSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionUpdate } from '@agentclientprotocol/sdk';
import { MCP_SERVER_LOGS_META_KEY, mcpServerLogsTemplate, uriOf } from '@ahpd/sdk';
import type { Agent, Bag, ComputerPort, Emit, McpServer, MessageAttachment, Session, SessionMachine, Start } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { loadPlugins } from '../../server/src/plugins.js';
import { echo } from '../../../examples/echo/agent.js';
import { acpAgent, watchedRows, watchSession } from '../src/index.js';
import * as connectionPort from '../src/connection.js';
import { mapUpdate } from '../src/mapping.js';
import { MACHINE_KEYS } from '../src/plugin.js';
import { watchedSession } from '../src/catalog.js';
import { toolsReachable } from '../src/session/opening.js';
import { replayedTurns, turnsOf } from '../src/transcript.js';
import type { AcpOptions, AcpTurn, WatchedSession } from '../src/types.js';
import { clearFolderSoon } from '../../../tools/holders.ts';

/*
 * The catalogue, the config schema and a resumed session.
 *
 * The server behind every case is the real scripted subprocess in
 * `test/fixtures/acp-server.mjs`, so what is checked is a genuine handshake:
 * the modes and config options `session/new` names, the commands a prompt
 * advertises, the rows `session/list` returns and the requests `session/load`,
 * `session/set_mode` and `session/set_config_option` actually reach. The
 * fixture records every request in a file when `ACP_LOG` names one, which is
 * how a test proves what the bridge asked for rather than reading state it
 * could have invented.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

/**
 * How long a test that waits on a server's close may take. Windows has no
 * SIGTERM, so a server still running after its stdin closes is ended only
 * once the connection's five-second grace is over.
 */
const CLOSES_MS = 15_000;

/** Everything this file made, so each case leaves nothing behind. */
const made: string[] = [];
const started: Session[] = [];

// A server that has just closed may still hold its folder, which Windows will not remove until it exits.
afterEach(async () => {
  for (const session of started.splice(0)) session.close();
  for (const path of made.splice(0)) await clearFolderSoon(path);
});

/** A fresh directory under the system temp root, kept for cleanup. */
const scratch = (): string => {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-catalog-'));
  made.push(path);
  return path;
};

/**
 * The backend under test, with its own request log.
 *
 * The provider is named for the case that needs one of its own: the sessions
 * this process watched are held by provider, and a case that watches a session
 * would otherwise be watched by every later case on the same name.
 */
function backend(flags: string[] = [], provider = 'acp'): { agent: Agent; log: string } {
  const log = join(scratch(), 'requests.jsonl');
  return {
    agent: acpAgent({
      command: process.execPath,
      args: [FIXTURE, ...flags],
      env: { ACP_LOG: log },
      provider,
    }),
    log,
  };
}

type Watcher = {
  emit: Emit;
  actions: { channel: string; action: Bag }[];
  types(): string[];
  endings(): string[];
};

/** A session's emitted actions, which is how a test knows a turn has settled. */
function watcher(): Watcher {
  const actions: { channel: string; action: Bag }[] = [];
  const types = (): string[] => actions.map((one) => String(one.action.type));
  return {
    actions,
    emit: (channel, action) => { actions.push({ channel, action }); },
    types,
    endings: () => types().filter((type) => type === 'chat/turnComplete' || type === 'chat/turnCancelled' || type === 'chat/error'),
  };
}

/** The start a session is handed, without the host that would normally build it. */
const opening = (id: string, over: Partial<Start> = {}): Start => ({
  uri: `ahp-session:/${id}`,
  chatUri: `ahp-chat:/${id}`,
  settings: {},
  schema: () => ({ type: 'object', properties: {} }),
  emit: () => {},
  // The host always resolves this, and its own answer when the deployment said
  // nothing is ten minutes.
  clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
  // This case is not about trust, and an absent answer is untrusted - so the folder is
  // one the host vouched for, as a session a window opened for itself is.
  trusted: () => true,
  ...over,
});

/** One session of a backend, answered once its server has opened, watched and remembered for cleanup. */
async function start(agent: Agent, id: string, over: Partial<Start> = {}): Promise<{ session: Session; watch: Watcher }> {
  const watch = watcher();
  const session = await agent.create(opening(id, { ...over, emit: watch.emit }));
  started.push(session);
  return { session, watch };
}

/**
 * The subprocess's work finishing, up to a point; the fixture never sleeps.
 *
 * By the clock rather than by the count: a 1 ms timer is about 15 ms on
 * Windows, so a count ran out before the server's five-second grace there.
 */
const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 1); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

/** Run one turn and wait for the action that ends it. */
const runTurn = async (session: Session, watch: Watcher, turnId: string, text: string): Promise<void> => {
  const before = watch.endings().length;
  session.sendMessage(turnId, text);
  await until(() => watch.endings().length > before);
};

/** Every request the fixture was sent, in order, and which server took it. */
const requests = (log: string): { pid?: number; method?: string; params?: Record<string, unknown> }[] => {
  try {
    return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
      .map((line) => JSON.parse(line) as { pid?: number; method?: string; params?: Record<string, unknown> });
  }
  catch {
    // No file yet is no requests yet.
    return [];
  }
};

/** The session's config state, which is where the learned schema lives. */
const configOf = (session: Session): { schema: Bag; values: Record<string, unknown> } => {
  const state = session.sessionState() as { config: { schema: Bag; values: Record<string, unknown> } };
  return state.config;
};

const propertiesOf = (session: Session): Record<string, Record<string, unknown>> =>
  configOf(session).schema.properties as Record<string, Record<string, unknown>>;

/** The config the session announced to its clients, in order. */
const changed = (watch: Watcher): Record<string, unknown>[] =>
  watch.actions.filter((one) => one.action.type === 'session/configChanged')
    .map((one) => (one.action.config ?? {}) as Record<string, unknown>);

/**
 * A model's thinking levels as a client is offered them: VS Code's Codex
 * property for a model's effort, its labels from VS Code's shared helpers and
 * a description per level, and the default VS Code's resolver picks.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L1924-L1951
 */
const levelsSchema = (enumLabels: string[], enumDescriptions: string[], efforts = ['off', 'deep']): Bag => ({
  type: 'object',
  properties: {
    thinkingLevel: {
      type: 'string',
      title: 'Effort Level',
      description: 'Controls how much reasoning effort ACP uses.',
      default: 'off',
      enum: efforts,
      enumLabels,
      enumDescriptions,
    },
  },
});

/** The fixture's two levels, which it describes only under `--described`. */
const FAST_LEVELS = levelsSchema(['Off', 'Deep'], ['', '']);

it('offers no models before a session, because ACP has no pre-session catalogue', async () => {
  const { agent } = backend();
  const offered = await agent.probe?.();
  // ACP names models and commands on `session/new` and in `session/update`,
  // never on `initialize`, so an empty offer is the honest answer rather than
  // a missing one. Nothing is spawned to answer it.
  expect(offered).toEqual({ models: [], customizations: [], commands: [] });
});

it('carries an approvals control on the session, with no enum before a server is asked', () => {
  const agent = acpAgent({ command: 'node', model: 'gpt-5' });
  const properties = agent.schema().properties as Record<string, Record<string, unknown>>;
  expect(Object.keys(properties)).toEqual(['permissionMode', 'availableApprovalModes', 'sandboxEnabled']);
  // Each chat keeps its own mode, as VS Code's Claude marks its mode.
  expect(properties.permissionMode).toMatchObject({ type: 'string', sessionMutable: true, chatMutable: true });
  expect(properties.permissionMode?.enum).toBeUndefined();
  // A model is the turn's rather than a config property, but the configured id
  // is still the default a client is offered.
  expect(agent.defaults()).toEqual({ model: 'gpt-5' });
});

it('keeps no per-session state file of its own', () => {
  // The ACP server owns the conversation, so undefined is the real answer
  // rather than a path to something this bridge never writes.
  expect(acpAgent({ command: 'node' }).stateFile?.('acp-session-1', '/tmp')).toBeUndefined();
});

/*
 * What the server offers is in the session it answers, before any turn: the
 * open runs before the session is answered, so the first state a client is
 * served carries the server's models, modes and options, as VS Code seeds a
 * session's config and schema before its first snapshot.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L2476-L2493
 */
it('answers the session with the server\'s models, modes and options in its state', async () => {
  const { agent } = backend();
  const { session } = await start(agent, 'models');

  // The model the server runs on carries the levels it gave it.
  expect(session.models()).toEqual([
    { id: 'fast', name: 'Fast', configSchema: FAST_LEVELS },
    { id: 'thorough', name: 'Thorough' },
  ]);
  const properties = propertiesOf(session);
  expect(Object.keys(properties).sort()).toEqual(['acp.telemetry', 'acp.thinking', 'permissionMode']);
  expect(properties.permissionMode?.enum).toEqual(['ask', 'code']);
  expect(configOf(session).values).toMatchObject({ permissionMode: 'ask', model: 'fast', 'acp.thinking': 'off', 'acp.telemetry': false });
});

// #37272: a backend that says on opening that it resumed a kept transcript is
// the only proof a moved conversation carried, so its `_meta` reaches clients
// untouched on the session's state, whichever of new, load or resume opened it.
it('passes the _meta the server answered opening the conversation through on the session state', async () => {
  const { agent } = backend(['--says-meta']);
  const opened = await start(agent, 'meta-new');
  expect(opened.session.sessionState()._meta).toEqual({
    fixture: { answered: 'session/new' },
    'ahpd/unshownUpdateCount': 0,
    'ahpd.model': 'fast',
  });

  const loaded = await start(agent, 'meta-load', { resume: 'kept-conversation' });
  expect(loaded.session.sessionState()._meta).toEqual({
    fixture: { answered: 'session/load' },
    'ahpd/unshownUpdateCount': 0,
    'ahpd.model': 'fast',
  });

  const { agent: silent } = backend();
  expect((await start(silent, 'meta-none')).session.sessionState()._meta).toEqual({ 'ahpd/unshownUpdateCount': 0, 'ahpd.model': 'fast' });
});

// #38499: whether the session was offered the host's tools sits beside the server's own word, which stays untouched.
it('puts the host-tools answer beside the server\'s own opening _meta, never into it', async () => {
  const { agent } = backend(['--says-meta']);
  const tools = { url: 'http://127.0.0.1:4242/ahp-mcp/one', token: 't-kn', setTools: () => {}, close: () => {} };
  const opened = await start(agent, 'meta-tools', { toolsServer: () => tools });
  expect(opened.session.sessionState()._meta).toEqual({
    fixture: { answered: 'session/new' },
    'ahpd.hostTools': { available: true },
    'ahpd/hostTools': { available: true },
    'ahpd/unshownUpdateCount': 0,
    'ahpd.model': 'fast',
  });
});

it('tells the host once the server has named its models', async () => {
  const { agent } = backend();
  let told = 0;
  const { session, watch } = await start(agent, 'handshake', { onHandshake: () => { told++; } });
  // Once, as the session was opened, which is before it was answered.
  expect(told).toBe(1);
  await runTurn(session, watch, 't1', 'hi');
  await runTurn(session, watch, 't2', 'again');
  expect(told).toBe(1);
});

it('sets the model a turn chose on the server before prompting', async () => {
  const { agent, log } = backend();
  const { session, watch } = await start(agent, 'chosen');
  const before = watch.endings().length;
  session.changeModel({ id: 'thorough' });
  session.sendMessage('t1', 'hi');
  await until(() => watch.endings().length > before);

  expect(requests(log).find((one) => one.method === 'session/set_config_option')?.params)
    .toMatchObject({ configId: 'model', value: 'thorough' });
  // The answer to the set named the levels of the model it moved to.
  expect(session.models()).toEqual([
    { id: 'fast', name: 'Fast', configSchema: FAST_LEVELS },
    { id: 'thorough', name: 'Thorough', configSchema: FAST_LEVELS },
  ]);
});

it('runs a turn naming a model the server does not offer on the model in force', async () => {
  for (const flags of [[], ['--legacy']]) {
    const { agent, log } = backend(flags);
    const { session, watch } = await start(agent, `unoffered${flags.join('')}`);
    const before = watch.endings().length;
    session.changeModel({ id: 'no-such-model' });
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    // The session keeps its model and the turn runs, as VS Code's host keeps a
    // chat's model when its agent does not offer the turn's.
    expect(watch.endings()).toEqual(['chat/turnComplete']);
    expect(requests(log).some((one) => one.method === 'session/set_config_option' || one.method === 'session/set_model')).toBe(false);
  }
});

it('reads the legacy models list, and sets a chosen model the old way', async () => {
  const { agent, log } = backend(['--legacy']);
  const { session, watch } = await start(agent, 'legacy');
  // The list comes with the answer that opens the session, which is opened
  // before the session is answered.
  expect(session.models()).toEqual([
    { id: 'fast', name: 'Fast' },
    { id: 'thorough', name: 'Thorough' },
  ]);
  const before = watch.endings().length;
  session.changeModel({ id: 'thorough' });
  session.sendMessage('t1', 'hi');
  await until(() => watch.endings().length > before);

  expect(session.models()).toEqual([
    { id: 'fast', name: 'Fast' },
    { id: 'thorough', name: 'Thorough' },
  ]);
  // No option to set it through, so the call this server knew instead is the
  // one that goes out - and the turn runs rather than failing for want of a
  // model it could have been given.
  expect(requests(log).find((one) => one.method === 'session/set_model')?.params)
    .toMatchObject({ modelId: 'thorough' });
  expect(watch.endings()).toEqual(['chat/turnComplete']);
});

describe('the MCP servers a session is opened with', () => {
  /** The host's own tools server, as `Start.toolsServer` opens one. */
  const hostTools = { url: 'http://127.0.0.1:4242/ahp-mcp/one', token: 't-kn', setTools: () => {}, close: () => {} };

  const servers: Record<string, McpServer> = {
    files: { type: 'stdio', command: 'mcp-files', args: ['--root', '/tmp'], env: { KEY: 'k-1' } },
    api: { type: 'http', url: 'https://example.test/mcp', headers: { authorization: 'Bearer k-2' } },
  };

  /** What `session/new` was sent, with the servers it carried. */
  const opened = (log: string): unknown => requests(log).find((one) => one.method === 'session/new')?.params?.['mcpServers'];

  /** A backend over the fixture, with a log of its own for the lines it leaves. */
  const withLog = (over: Partial<AcpOptions> = {}, flags: string[] = []) => {
    const log = join(scratch(), 'requests.jsonl');
    const said: string[] = [];
    return {
      said,
      log,
      agent: acpAgent({
        command: process.execPath,
        args: [FIXTURE, ...flags],
        env: { ACP_LOG: log },
        provider: 'acp',
        log: (line) => { said.push(line); },
        ...over,
      }),
    };
  };

  it('carries a stdio server whatever the server says it can take', async () => {
    const { agent, log } = withLog();
    const { session, watch } = await start(agent, 'stdio', { mcpServers: servers });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    expect(opened(log)).toEqual([
      {
        name: 'files',
        command: 'mcp-files',
        args: ['--root', '/tmp'],
        env: [{ name: 'KEY', value: 'k-1' }],
      },
      {
        type: 'http',
        name: 'api',
        url: 'https://example.test/mcp',
        headers: [{ name: 'authorization', value: 'Bearer k-2' }],
      },
    ]);
  });

  /*
   * #39059 (@cto 90847897): a record's `mcpServers` entry may name its
   * credential as `{ "$secret": "host:x" }`, the way its `env` may, and nothing
   * resolved one there — so the reference reached the agent as an object, which
   * an http server testing its authorization header for a bearer refuses and
   * codex-acp cannot type. Read at the session's open, through the reader `env`
   * uses, and never said in a line.
   */
  it('reads a $secret in a server\'s header out of the vault at the open, and never says its value', async () => {
    const asked: string[] = [];
    const { agent, log, said } = withLog({
      secret: async (name) => {
        asked.push(name);
        return 'Bearer t-held';
      },
    });
    const { session, watch } = await start(agent, 'stdio', {
      mcpServers: {
        api: {
          type: 'http',
          url: 'https://example.test/mcp',
          headers: { authorization: { $secret: 'host:hightea' }, 'X-Row': 'row-1' },
        },
      },
    });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    expect(asked).toEqual(['host:hightea']);
    expect(opened(log)).toEqual([{
      type: 'http',
      name: 'api',
      url: 'https://example.test/mcp',
      headers: [{ name: 'authorization', value: 'Bearer t-held' }, { name: 'X-Row', value: 'row-1' }],
    }]);
    // The host's own lines carry the name and never the value.
    expect(said.join('\n')).not.toContain('t-held');
  });

  it('refuses the session by name when the secret cannot be read, and never sends the reference', async () => {
    const { agent, log } = withLog({
      secret: async (name) => {
        throw new Error(`the vault holds no ${name}`);
      },
    });
    await expect(start(agent, 'stdio', {
      mcpServers: { api: { type: 'http', url: 'https://example.test/mcp', headers: { authorization: { $secret: 'host:missing' } } } },
    })).rejects.toThrow('MCP_SERVER_SECRET_UNREADABLE: api header authorization names host:missing');
    // Nothing was opened with the reference still in it.
    expect(opened(log)).toBeUndefined();
  });

  it('carries a literal header unchanged beside a reference', async () => {
    const { agent, log } = withLog({ secret: async () => 'Bearer t-two' });
    const { session, watch } = await start(agent, 'stdio', {
      mcpServers: {
        api: {
          type: 'http',
          url: 'https://example.test/mcp',
          headers: { authorization: 'Bearer literal', 'X-Row': { $secret: 'host:row' } },
        },
      },
    });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);
    expect(opened(log)).toEqual([{
      type: 'http',
      name: 'api',
      url: 'https://example.test/mcp',
      headers: [{ name: 'authorization', value: 'Bearer literal' }, { name: 'X-Row', value: 'Bearer t-two' }],
    }]);
  });

  it('leaves an http server out of a server that takes none, and says which', async () => {
    const { agent, log, said } = withLog({}, ['--no-http-mcp']);
    const { session, watch } = await start(agent, 'nohttp', { mcpServers: servers });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    // The stdio one is untouched: only what the handshake refuses is left out.
    expect(opened(log)).toEqual([
      { name: 'files', command: 'mcp-files', args: ['--root', '/tmp'], env: [{ name: 'KEY', value: 'k-1' }] },
    ]);
    expect(said).toEqual(['api: this ACP server takes no MCP server over HTTP, so it was left out']);
  });

  it('offers the host\'s own tools as one server with its token, on by default', async () => {
    const { agent, log } = withLog();
    const { session, watch } = await start(agent, 'tools', { toolsServer: () => hostTools });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    expect(opened(log)).toEqual([{
      type: 'http',
      name: 'host',
      url: 'http://127.0.0.1:4242/ahp-mcp/one',
      headers: [{ name: 'authorization', value: 'Bearer t-kn' }],
    }]);
    // The session says so itself, for a client deciding whether to count on them (#38499).
    expect((session.sessionState()._meta as Bag | undefined)?.['ahpd/hostTools']).toEqual({ available: true });
  });

  it('leaves the host\'s tools out where the deployment said hostTools: false', async () => {
    const { agent, log } = withLog({ hostTools: false });
    const { session, watch } = await start(agent, 'notools', { toolsServer: () => hostTools });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    expect(opened(log)).toEqual([]);
    expect((session.sessionState()._meta as Bag | undefined)?.['ahpd/hostTools'])
      .toEqual({ available: false, reason: 'Host tools are turned off for this agent.' });
  });

  it('says nothing about host tools where the session declared none to lose', async () => {
    const { agent, log, said } = withLog({ hostTools: false });
    const { session, watch } = await start(agent, 'notoolsnone', { toolsServer: () => hostTools });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    expect(opened(log)).toEqual([]);
    expect(said).toEqual([]);
  });

  it('leaves the host\'s own tools out of a server that takes none over HTTP, and says which', async () => {
    const { agent, log, said } = withLog({}, ['--no-http-mcp']);
    const { session, watch } = await start(agent, 'notoolshttp', { toolsServer: () => hostTools });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    // The host's tools are an HTTP server like any other, so the handshake that
    // refuses the others refuses this one, and says so the same way.
    expect(opened(log)).toEqual([]);
    expect(said).toEqual(['host: this ACP server takes no MCP server over HTTP, so it was left out']);
    expect((session.sessionState()._meta as Bag | undefined)?.['ahpd/hostTools'])
      .toEqual({ available: false, reason: 'This ACP server takes no MCP server over HTTP.' });
  });

  it('keeps one endpoint of the host\'s own across a server that died', async () => {
    const { agent, log } = withLog();
    let asked = 0;
    const { session, watch } = await start(agent, 'respawn', {
      toolsServer: () => {
        asked += 1;
        return hostTools;
      },
    });
    await runTurn(session, watch, 't1', 'die now');
    await runTurn(session, watch, 't2', 'hi again');

    // A second endpoint is a second process answering with a token of its own,
    // for a session nothing is listening to. What continues the conversation -
    // the resume, on a server that takes one - is told the same list the new
    // session was given, because there is only one.
    expect(asked).toBe(1);
    const openedOnNew = requests(log).find((one) => one.method === 'session/new')?.params?.['mcpServers'];
    const openedAgain = requests(log).find((one) => one.method === 'session/resume')?.params?.['mcpServers'];
    expect(openedAgain).toEqual(openedOnNew);
  });

  it('carries the same list on a load, which is the session that continues', async () => {
    const { agent, log } = withLog();
    const { session, watch } = await start(agent, 'loaded', { mcpServers: servers, resume: 'old-one' });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    expect(requests(log).find((one) => one.method === 'session/load')?.params?.['mcpServers']).toEqual([
      { name: 'files', command: 'mcp-files', args: ['--root', '/tmp'], env: [{ name: 'KEY', value: 'k-1' }] },
      { type: 'http', name: 'api', url: 'https://example.test/mcp', headers: [{ name: 'authorization', value: 'Bearer k-2' }] },
    ]);
  });

  /** The MCP servers a session publishes, by name, with their state. */
  it('opens a session with only the servers its record declares (#39079)', async () => {
    const { agent, log } = withLog({ mcpServers: ['files'] });
    const { session, watch } = await start(agent, 'stdio', { mcpServers: servers });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    expect(opened(log)).toEqual([
      { name: 'files', command: 'mcp-files', args: ['--root', '/tmp'], env: [{ name: 'KEY', value: 'k-1' }] },
    ]);
  });

  it('opens a session with none when its record declares an empty list (#39079)', async () => {
    // The Claude board record's case: a bridge that accepts one authenticated host HTTP server is handed none of the
    // host's, so the handshake it refuses on never happens.
    const { agent, log } = withLog({ mcpServers: [] });
    const { session, watch } = await start(agent, 'stdio', { mcpServers: servers });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    expect(opened(log)).toEqual([]);
  });

  it('carries the record\'s list on a load too, not the host\'s whole map (#39079)', async () => {
    const { agent, log } = withLog({ mcpServers: ['files'] });
    const { session, watch } = await start(agent, 'loaded', { mcpServers: servers, resume: 'old-one' });
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    expect(requests(log).find((one) => one.method === 'session/load')?.params?.['mcpServers']).toEqual([
      { name: 'files', command: 'mcp-files', args: ['--root', '/tmp'], env: [{ name: 'KEY', value: 'k-1' }] },
    ]);
  });

  it('fails a record that names a server the host does not offer, and says both (#39079)', async () => {
    const { agent } = withLog({ mcpServers: ['files', 'not-configured'] });
    await expect(start(agent, 'stdio', { mcpServers: servers })).rejects.toThrow(/MCP_SERVER_UNKNOWN: acp names not-configured/u);
  });

  const published = (session: Session): Record<string, Bag> => Object.fromEntries(session.customizations()
    .filter((one) => one.type === 'mcpServer')
    .map((one) => [String(one.name), one]));

  /** The states each `customizationsChanged` said a server was in, in order. */
  const statesSaid = (watch: Watcher, name: string): string[] => watch.actions
    .filter((one) => one.action.type === 'session/customizationsChanged')
    .map((one) => (one.action.customizations as Bag[]).find((c) => c.type === 'mcpServer' && c.name === name))
    .filter((one): one is Bag => one !== undefined)
    .map((one) => String((one.state as Bag).kind));

  it('publishes each configured server as a customization, starting until the open answers and ready after', async () => {
    const { agent } = withLog();
    const { session, watch } = await start(agent, 'published', { mcpServers: servers, toolsServer: () => hostTools });
    await runTurn(session, watch, 't1', 'hi');

    // What a targeted token names: the id the host looks a target up by.
    const offered = published(session);
    expect(Object.keys(offered)).toEqual(['files', 'api', 'host']);
    for (const name of ['files', 'api', 'host']) {
      expect(offered[name]).toEqual({
        type: 'mcpServer', id: `acp-internal:/mcp/${name}#mcp=${name}`, name, uri: `acp-internal:/mcp/${name}`,
        state: { kind: 'ready' }, _meta: { [MCP_SERVER_LOGS_META_KEY]: mcpServerLogsTemplate(session.uri, name) },
      });
    }
    // Collapsed, because a commands update says the whole list again unchanged.
    expect(statesSaid(watch, 'api').filter((kind, at, all) => all[at - 1] !== kind)).toEqual(['starting', 'ready']);
  });

  it('publishes a server this ACP server could not take as an error that says why', async () => {
    const { agent } = withLog({}, ['--no-http-mcp']);
    const { session, watch } = await start(agent, 'published-nohttp', { mcpServers: servers });
    await runTurn(session, watch, 't1', 'hi');

    expect(published(session)['api']?.state).toEqual({
      kind: 'error',
      error: { errorType: 'mcpServerFailed', message: 'This ACP server takes no MCP server over HTTP.' },
    });
    expect(published(session)['files']?.state).toEqual({ kind: 'ready' });
  });

  it('keeps each server\'s id across a server that died and a load, so a targeted token stays aimed', async () => {
    const { agent } = withLog();
    const first = await start(agent, 'stable', { mcpServers: servers });
    await runTurn(first.session, first.watch, 't1', 'hi');
    const ids = Object.values(published(first.session)).map((one) => one.id);
    await runTurn(first.session, first.watch, 't2', 'die now');
    await runTurn(first.session, first.watch, 't3', 'hi again');
    expect(Object.values(published(first.session)).map((one) => one.id)).toEqual(ids);
    expect(Object.values(published(first.session)).map((one) => (one.state as Bag).kind)).toEqual(['ready', 'ready']);

    const loaded = await start(agent, 'stable-loaded', { mcpServers: servers, resume: 'old-one' });
    await runTurn(loaded.session, loaded.watch, 't1', 'hi');
    expect(Object.values(published(loaded.session)).map((one) => one.id)).toEqual(ids);
  });

  /*
   * A session in a machine, through a port that spawns on this host as a
   * machine's `docker exec` would, so the handshake is the fixture's own and
   * only where the session says it runs differs.
   */
  const inBox = (url: string, reach?: (id: string, url: string) => Promise<string | undefined>): Partial<Start> => ({
    settings: { computer: 'computer://box' },
    computers: {
      how: async (_id, spawn) => ({
        command: spawn.command,
        args: spawn.args ?? [],
        ...(spawn.env === undefined ? {} : { env: spawn.env }),
      }),
      ...(reach === undefined ? {} : { reach }),
    },
    toolsServer: () => ({ url, token: 't-kn', setTools: () => {}, close: () => {} }),
  });

  for (const [url, at] of [
    ['http://127.0.0.1:4242/ahp-mcp/one', '127.0.0.1:4242'],
    ['http://localhost:4242/ahp-mcp/one', 'localhost:4242'],
    ['http://[::1]:4242/ahp-mcp/one', '[::1]:4242'],
    ['http://0.0.0.0:4242/ahp-mcp/one', '0.0.0.0:4242'],
    ['http://[::]:4242/ahp-mcp/one', '[::]:4242'],
  ] as const) {
    it(`leaves the host's tools out of a session in a machine when the daemon is at ${at}, and says why`, async () => {
      const { agent, log, said } = withLog();
      const { session, watch } = await start(agent, `boxed-${at}`, inBox(url));
      const before = watch.endings().length;
      session.sendMessage('t1', 'hi');
      await until(() => watch.endings().length > before);

      expect(watch.endings()).toEqual(['chat/turnComplete']);
      expect(opened(log)).toEqual([]);
      expect(said).toEqual([`host tools: computer://box cannot reach the daemon at ${at}, so they were left out`]);
      // The line names where, never the token that opens it.
      expect(said.join('\n')).not.toContain('t-kn');
    });
  }

  it('offers the host\'s tools to a session in a machine where the daemon is on an address it can reach', async () => {
    const { agent, log, said } = withLog();
    const { session, watch } = await start(agent, 'boxed-reach', inBox('http://10.0.0.5:4242/ahp-mcp/one'));
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    expect(opened(log)).toEqual([{
      type: 'http',
      name: 'host',
      url: 'http://10.0.0.5:4242/ahp-mcp/one',
      headers: [{ name: 'authorization', value: 'Bearer t-kn' }],
    }]);
    expect(said).toEqual([]);
  });

  it('uses the address a machine\'s port answers for the host\'s tools', async () => {
    const asked: [string, string][] = [];
    const mapped = 'http://host.docker.internal:4242/ahp-mcp/one';
    const { agent, log, said } = withLog();
    const { session, watch } = await start(agent, 'boxed-mapped', inBox('http://127.0.0.1:4242/ahp-mcp/one', async (id, url) => {
      asked.push([id, url]);
      return mapped;
    }));
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    // The port is asked with the machine and the daemon's own address, and
    // its answer is the URL the agent is given.
    expect(asked).toEqual([['box', 'http://127.0.0.1:4242/ahp-mcp/one']]);
    expect(opened(log)).toEqual([{
      type: 'http',
      name: 'host',
      url: mapped,
      headers: [{ name: 'authorization', value: 'Bearer t-kn' }],
    }]);
    expect(said).toEqual([]);
  });

  it('keeps its own reading when the machine\'s port has no address for the daemon', async () => {
    const { agent, log, said } = withLog();
    const { session, watch } = await start(agent, 'boxed-unmapped', inBox(
      'http://127.0.0.1:4242/ahp-mcp/one',
      async () => undefined,
    ));
    const before = watch.endings().length;
    session.sendMessage('t1', 'hi');
    await until(() => watch.endings().length > before);

    expect(opened(log)).toEqual([]);
    expect(said).toEqual(['host tools: computer://box cannot reach the daemon at 127.0.0.1:4242, so they were left out']);
  });
});

describe('toolsReachable', () => {
  it('answers true on this host, whatever the address', () => {
    for (const url of ['http://127.0.0.1:1/x', 'http://0.0.0.0:1/x', 'http://[::]:1/x', 'http://10.0.0.5:1/x']) {
      expect(toolsReachable(url, undefined)).toBe(true);
    }
  });

  it('answers false in a machine for a loopback or wildcard address, and true for any other', () => {
    for (const url of ['http://127.0.0.1:1/x', 'http://127.1.2.3:1/x', 'http://localhost:1/x', 'http://[::1]:1/x', 'http://0.0.0.0:1/x', 'http://[::]:1/x']) {
      expect(toolsReachable(url, 'computer://box')).toBe(false);
    }
    for (const url of ['http://10.0.0.5:1/x', 'http://host.docker.internal:1/x', 'http://[fd00::1]:1/x']) {
      expect(toolsReachable(url, 'computer://box')).toBe(true);
    }
  });
});

it('learns the server modes and reports where the session sits after a change', async () => {
  const { agent, log } = backend();
  const { session, watch } = await start(agent, 'modes');
  await runTurn(session, watch, 't1', 'hi');

  expect(propertiesOf(session).permissionMode).toMatchObject({
    enum: ['ask', 'code'],
    enumLabels: ['Ask', 'Code'],
  });
  expect(configOf(session).values.permissionMode).toBe('ask');

  expect(await session.setConfig?.('permissionMode', 'code')).toBe(true);
  await until(() => configOf(session).values.permissionMode === 'code');
  expect(configOf(session).values.permissionMode).toBe('code');
  expect(session.settings().permissionMode).toBe('code');
  expect(requests(log).find((one) => one.method === 'session/set_mode')?.params).toMatchObject({ modeId: 'code' });
});

it('announces a mode the agent moved itself, once', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'announced');
  await runTurn(session, watch, 't1', 'hi');
  // What the server opened with is said once, in one action, because the
  // session held none of it; after that nothing is said until the server
  // moves something.
  expect(changed(watch)).toEqual([{
    permissionMode: 'ask', availableApprovalModes: ['ask', 'code'], model: 'fast', 'acp.thinking': 'off', 'acp.telemetry': false,
  }]);

  await runTurn(session, watch, 't2', 'shift');
  // Said again at the same turn, which is the point: the second `shift` moves
  // nothing, and a client told the same value twice would have to work out
  // whether anything changed.
  await runTurn(session, watch, 't3', 'shift');

  expect(changed(watch).slice(1)).toEqual([{ permissionMode: 'code' }, { model: 'thorough' }]);
  expect(configOf(session).values).toMatchObject({ permissionMode: 'code' });
  expect(session.settings().model).toBe('thorough');
});

it('says nothing for a mode the client set itself', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'announced-by-us');
  await runTurn(session, watch, 't1', 'hi');

  expect(await session.setConfig?.('permissionMode', 'code')).toBe(true);
  // The update that follows the request carries back what the client already
  // knows, so the announcement is the one thing a client is not sent twice:
  // what is said is the open's, once.
  await runTurn(session, watch, 't2', 'hi');

  expect(changed(watch)).toEqual([{
    permissionMode: 'ask', availableApprovalModes: ['ask', 'code'], model: 'fast', 'acp.thinking': 'off', 'acp.telemetry': false,
  }]);
  expect(session.settings().permissionMode).toBe('code');
});

it('opens a session in the mode it was started with', async () => {
  const { agent, log } = backend();
  // The fixture starts in `ask` and offers `ask` and `code`, so a session asked
  // for `code` is one the server has to be moved into.
  const { session, watch } = await start(agent, 'asked', { settings: { permissionMode: 'code' } });
  await runTurn(session, watch, 't1', 'hi');

  expect(requests(log).find((one) => one.method === 'session/set_mode')?.params)
    .toMatchObject({ sessionId: session.agentId(), modeId: 'code' });
  expect(session.settings().permissionMode).toBe('code');
  expect(configOf(session).values.permissionMode).toBe('code');
  // The mode in force is the one that was asked for, so the update the server
  // answers the request with is not a change a client is told about.
  expect(changed(watch).filter((one) => 'permissionMode' in one)).toEqual([]);
});

it('opens a session in its asked mode through the server mode option', async () => {
  const { agent, log } = backend(['--modes']);
  const { session, watch } = await start(agent, 'asked-option', { settings: { permissionMode: 'code' } });
  await runTurn(session, watch, 't1', 'hi');

  // A server naming the mode as an option of its own is moved through that
  // option, which is the newer account of what the legacy modes carry.
  expect(requests(log).find((one) => one.method === 'session/set_config_option')?.params)
    .toMatchObject({ configId: 'mode', value: 'code' });
  expect(requests(log).some((one) => one.method === 'session/set_mode')).toBe(false);
  expect(configOf(session).values.permissionMode).toBe('code');
  expect(changed(watch).filter((one) => 'permissionMode' in one)).toEqual([]);
});

it('sends nothing for a session that asks for the mode the server is already in', async () => {
  const { agent, log } = backend();
  const { session, watch } = await start(agent, 'asked-same', { settings: { permissionMode: 'ask' } });
  await runTurn(session, watch, 't1', 'hi');

  expect(requests(log).some((one) => one.method === 'session/set_mode')).toBe(false);
  expect(requests(log).some((one) => one.method === 'session/set_config_option')).toBe(false);
  expect(configOf(session).values.permissionMode).toBe('ask');
});

it('leaves a session in the server mode when the one it asked for is not offered', async () => {
  const { agent, log } = backend();
  const { session, watch } = await start(agent, 'asked-unknown', { settings: { permissionMode: 'plan' } });
  await runTurn(session, watch, 't1', 'hi');

  // The server serves the modes, and one it did not name is a request it would
  // refuse, so the session opens in the mode the server is in, and every
  // client that held the asked one is told so.
  expect(requests(log).some((one) => one.method === 'session/set_mode')).toBe(false);
  expect(session.settings().permissionMode).toBe('ask');
  expect(configOf(session).values.permissionMode).toBe('ask');
  expect(changed(watch)).toEqual([{
    permissionMode: 'ask', availableApprovalModes: ['ask', 'code'], model: 'fast', 'acp.thinking': 'off', 'acp.telemetry': false,
  }]);
});

it('says the mode the server stays in when it refuses the one the session asked for', async () => {
  const { agent, log } = backend(['--refuse-mode']);
  const { session, watch } = await start(agent, 'asked-refused', {
    settings: { permissionMode: 'code', availableApprovalModes: ['ask', 'code'], model: 'fast', 'acp.thinking': 'off', 'acp.telemetry': false },
  });
  await runTurn(session, watch, 't1', 'hi');

  // The mode was asked for and refused, so the session runs in the server's,
  // and a client holding the asked one is told the one in force.
  expect(requests(log).find((one) => one.method === 'session/set_mode')?.params).toMatchObject({ modeId: 'code' });
  expect(session.settings().permissionMode).toBe('ask');
  expect(changed(watch)).toEqual([{ permissionMode: 'ask' }]);
});

it('says an option the server moved with a value a client set', async () => {
  const { agent } = backend(['--model-thinks']);
  const { session, watch } = await start(agent, 'moved-with', {
    settings: { permissionMode: 'ask', availableApprovalModes: ['ask', 'code'], model: 'fast', 'acp.thinking': 'off', 'acp.telemetry': false },
  });
  await runTurn(session, watch, 't1', 'hi');

  expect(await session.setConfig?.('model', 'thorough')).toBe(true);
  // The model is the client's own, which the host said; the thinking the
  // server moved with it is news, said once.
  await runTurn(session, watch, 't2', 'hi');
  expect(changed(watch)).toEqual([{ 'acp.thinking': 'deep' }]);
  expect(session.settings()['acp.thinking']).toBe('deep');
});

it('says the model a turn chose and an option the server moved with it', async () => {
  const { agent } = backend(['--model-thinks']);
  const { session, watch } = await start(agent, 'chosen-with', {
    settings: { permissionMode: 'ask', availableApprovalModes: ['ask', 'code'], model: 'fast', 'acp.thinking': 'off', 'acp.telemetry': false },
  });
  await runTurn(session, watch, 't1', 'hi');

  session.changeModel({ id: 'thorough' });
  await runTurn(session, watch, 't2', 'hi');
  expect(changed(watch)).toEqual([{ model: 'thorough' }, { 'acp.thinking': 'deep' }]);
});

/*
 * A server's `thought_level` option holds the reasoning level of the model it
 * runs on, so each model is listed with the levels its server gave it, as VS
 * Code's Codex agent lists a model with its efforts, and the agent keeps them
 * for every later session. The session's own control is the one it was served
 * as it opened, whatever the server offers afterwards.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L1924-L1951
 */
it('lists each model with the levels its server gives it, said again as they move and kept for the agent\'s later sessions', async () => {
  const { agent } = backend(['--model-levels', '--described']);
  let told = 0;
  const { session } = await start(agent, 'levels', { onHandshake: () => { told++; } });
  expect(session.models()).toEqual([
    { id: 'fast', name: 'Fast', configSchema: levelsSchema(['Off', 'Deep'], ['Answers at once', 'Thinks before it answers']) },
    { id: 'thorough', name: 'Thorough' },
  ]);
  expect(told).toBe(1);

  expect(await session.setConfig?.('model', 'thorough')).toBe(true);
  // A level the server named in its own words carries VS Code's label for it,
  // and one it described not at all VS Code's description.
  expect(session.models()[1]).toEqual({
    id: 'thorough',
    name: 'Thorough',
    configSchema: levelsSchema(
      ['Off', 'Deep', 'Max'],
      ['Answers at once', 'Thinks before it answers', 'Absolute maximum capability with no constraints'],
      ['off', 'deep', 'max'],
    ),
  });
  expect(told).toBe(2);
  // The control the session was served keeps the choices of its opening.
  expect(propertiesOf(session)['acp.thinking']?.enum).toEqual(['off', 'deep']);

  // A session that opens later lists both models' levels before its server
  // has run on the second.
  const { session: later } = await start(agent, 'levels-later');
  expect(later.models().map((one) => [one.id, (one.configSchema?.properties as Bag | undefined)?.thinkingLevel !== undefined]))
    .toEqual([['fast', true], ['thorough', true]]);
});

it('says the agent\'s models again when its server offers another mid-session', async () => {
  const { agent } = backend();
  let told = 0;
  const { session, watch } = await start(agent, 'widened', { onHandshake: () => { told++; } });
  await runTurn(session, watch, 't1', 'widen');

  expect(session.models().map((one) => one.id)).toEqual(['fast', 'thorough', 'careful']);
  expect(told).toBe(2);
});

/*
 * The level a turn runs at is its model selection's where the server gives
 * it, and the session's own value otherwise, as VS Code's Codex agent takes a
 * turn's effort; the session's control keeps its value through both.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L1953-L1960
 */
it('runs a turn at the level its model selection names, and one that names none at the session\'s', async () => {
  const log = join(scratch(), 'requests.jsonl');
  const lines: string[] = [];
  const agent = acpAgent({ command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log }, log: (line) => { lines.push(line); } });
  const { session, watch } = await start(agent, 'turn-level');

  session.changeModel({ id: 'fast', config: { thinkingLevel: 'deep' } });
  await runTurn(session, watch, 't1', 'hi');
  session.changeModel({ id: 'fast' });
  await runTurn(session, watch, 't2', 'hi');
  session.changeModel({ id: 'fast', config: { thinkingLevel: 'max' } });
  await runTurn(session, watch, 't3', 'hi');

  expect(requests(log).filter((one) => one.method === 'session/set_config_option').map((one) => [one.params?.configId, one.params?.value]))
    .toEqual([['thinking', 'deep'], ['thinking', 'off']]);
  // A level the server does not give the model is a line in the log, and the
  // turn runs at the session's.
  expect(lines).toContain('acp: the turn runs at the session\'s thinking level: the server does not offer max');
  // What was said is the open's, once: a turn's level is the turn's.
  expect(changed(watch)).toEqual([{
    permissionMode: 'ask', availableApprovalModes: ['ask', 'code'], model: 'fast', 'acp.thinking': 'off', 'acp.telemetry': false,
  }]);
  expect(session.settings()['acp.thinking']).toBe('off');
  // The turn and its watched transcript keep the model selection (including effort).
  expect((session.allTurns()[0]?.message as Bag | undefined)?.model).toEqual({ id: 'fast', config: { thinkingLevel: 'deep' } });
  const rebuilt = await agent.transcript?.(session.agentId() as string);
  expect(rebuilt?.[0]?.message.model).toEqual({ id: 'fast', config: { thinkingLevel: 'deep' } });
});

it('applies model before thought_level and maps thinkingLevel/effortLevel at session creation', async () => {
  // Raw `<provider>.<id>` passed BEFORE `model`: `model` goes first so `thorough`'s wider levels (`max`) are offered.
  const first = backend(['--model-levels']);
  const opened = await start(first.agent, 'ordered-create', { settings: { 'acp.thinking': 'max', model: 'thorough' } });
  expect(requests(first.log).filter((one) => one.method === 'session/set_config_option').map((one) => [one.params?.configId, one.params?.value]))
    .toEqual([['model', 'thorough'], ['thinking', 'max']]);
  expect(opened.session.settings()['acp.thinking']).toBe('max');

  // Generic `thinkingLevel` at session creation maps onto the server's `thought_level` option after switching model.
  const second = backend(['--model-levels']);
  const withThinking = await start(second.agent, 'thinking-create', { settings: { thinkingLevel: 'max', model: 'thorough' } });
  expect(requests(second.log).filter((one) => one.method === 'session/set_config_option').map((one) => [one.params?.configId, one.params?.value]))
    .toEqual([['model', 'thorough'], ['thinking', 'max']]);
  expect(withThinking.session.settings()['acp.thinking']).toBe('max');
  expect(changed(withThinking.watch)).toEqual([{
    permissionMode: 'ask', availableApprovalModes: ['ask', 'code'], 'acp.thinking': 'max', 'acp.telemetry': false,
  }]);

  // Generic `effortLevel` also maps onto `thought_level` at creation and via `setConfig`,
  // and `setConfig` notifies clients of the server control's new value.
  const third = backend();
  const withEffort = await start(third.agent, 'effort-create', { settings: { effortLevel: 'deep' } });
  expect(withEffort.session.settings()['acp.thinking']).toBe('deep');
  expect(await withEffort.session.setConfig?.('thinkingLevel', 'off')).toBe(true);
  expect(withEffort.session.settings()['acp.thinking']).toBe('off');
  expect(changed(withEffort.watch).at(-1)).toEqual({ 'acp.thinking': 'off' });
});

it('sends the mode again when the server is opened after a death', async () => {
  const { agent, log } = backend();
  const { session, watch } = await start(agent, 'died-mode');
  await runTurn(session, watch, 't1', 'hi');
  // A mode a person set after the open, which a server that starts fresh has
  // no memory of.
  expect(await session.setConfig?.('permissionMode', 'code')).toBe(true);
  await runTurn(session, watch, 't2', 'die now');
  await runTurn(session, watch, 't3', 'hi again');

  const sets = requests(log).filter((one) => one.method === 'session/set_mode');
  expect(sets).toHaveLength(2);
  expect(sets.at(-1)?.params).toMatchObject({ modeId: 'code' });
  expect(configOf(session).values.permissionMode).toBe('code');
});

it('holds the chat\'s modified time where the reducer moves it, at a turn\'s end and nowhere else', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'stamped');
  await runTurn(session, watch, 't1', 'hi');
  const ended = session.allTurns().at(-1) as Bag;
  const at = new Date(Date.parse(String(ended.startedAt)) + Number(ended.duration)).toISOString();
  expect(session.modifiedAt()).toBe(at);

  // A rename and a value set are no turn's start or end, so the time stays.
  await new Promise((r) => { setTimeout(r, 5); });
  session.setTitle?.('Named by a person');
  expect(await session.setConfig?.('permissionMode', 'code')).toBe(true);
  expect(session.modifiedAt()).toBe(at);
});

it('holds a turn a call outlived as the reducer ends it, the call cancelled', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'outlived');
  await runTurn(session, watch, 't1', 'client cstatus=pending ctitle=Lookup');

  // The server ended the turn with its call never started: the chat a client
  // opens now holds that call as one that watched the turn end holds it,
  // cancelled as skipped, with no input for a call still being written.
  const held = (session.allTurns()[0]?.responseParts as Bag[]).find((part) => part.kind === 'toolCall')?.toolCall as Bag | undefined;
  expect(held).toMatchObject({ toolCallId: 'call-client-1', status: 'cancelled', reason: 'skipped' });
  expect(held?.toolInput).toBeUndefined();
});

it('reports a command the server advertises as a built-in skill', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'commands');
  await runTurn(session, watch, 't1', 'hi');

  // A skill in the one read-only built-in container, as VS Code's Claude
  // agent publishes its runtime's commands, with the input hint as the
  // argument hint a composer draws.
  const builtin = session.customizations().find((one) => one.id === 'agent-builtin:/skills');
  expect(builtin).toMatchObject({
    type: 'directory', uri: 'agent-builtin:/skills', name: 'builtin', contents: 'skill',
    enabled: true, writable: false, load: { kind: 'loaded' },
  });
  expect(builtin?.children).toEqual([{
    type: 'skill',
    id: 'agent-builtin:/skill/plan',
    uri: 'agent-builtin:/skill/plan',
    name: 'plan',
    description: 'Draft a plan',
    _meta: { 'vscode.skill.argumentHint': 'What to plan' },
  }]);
  expect(watch.actions.some((one) => one.channel === 'session'
    && one.action.type === 'session/customizationsChanged')).toBe(true);
});

it("takes the agent's name for the session over the one the first prompt gave it", async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'title');
  await runTurn(session, watch, 't1', 'name it please');
  expect(session.title()).toBe('Naming the work');
  // The prompt's own words first, which is all a client had until the agent
  // said better, and the agent's name after it.
  expect(watch.actions.filter((one) => one.action.type === 'session/titleChanged'))
    .toMatchObject([
      { channel: 'session', action: { title: 'name it please' } },
      { channel: 'session', action: { title: 'Naming the work' } },
    ]);
});

it('keeps the name a person gave the session, whatever the agent calls it', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'renamed');
  session.setTitle?.('The name I want');
  await runTurn(session, watch, 't1', 'name it anyway');

  expect(session.title()).toBe('The name I want');
  // Said once and once only: the person renaming is the host's own action.
  expect(watch.actions.some((one) => one.action.type === 'session/titleChanged')).toBe(false);
});

it.each(['host', 'machine'])('lists sessions on the %s without forwarding managed session authority', async (where) => {
  const log = join(scratch(), 'requests.jsonl');
  const sessionAuthority = {
    HAB_ACP_PID_PREFIX: join(scratch(), 'managed-session'),
    HAB_ACP_SESSION_ID: 'managed-fixture',
    HAB_ACP_SESSION_URI: 'ahp-session:/managed-fixture',
    HAB_ACP_CHAT_URI: 'ahp-chat:/managed-fixture',
    HAB_ACP_SPAWN_GUARD: 'fixture-process-guard',
    HAB_SESSION_LAUNCH_ID: 'catalogue-test-launch',
    HAB_ID_TOKEN: 'fixture-identity',
    HAB_ID_TOKEN_FILE: join(scratch(), 'unused-fixture-identity'),
    AHPD_SERVICE_TOKEN_FILE: join(scratch(), 'unused-fixture-service-identity'),
    TRIBE_NAME: '@catalogue/fixture',
    FIXTURE_NATIVE_SESSION_ID: 'fixture-conversation',
  };
  const agent = acpAgent({
    command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log, ...sessionAuthority },
    provider: 'catalogue-authority', sessionIdEnv: 'FIXTURE_NATIVE_SESSION_ID',
  });
  const how = vi.fn<SessionMachine['computers']['how']>(async (_id, spawn) => ({
    command: spawn.command,
    args: spawn.args ?? [],
    env: { ...spawn.env, ...sessionAuthority },
  }));
  const connect = vi.spyOn(connectionPort, 'connectAcp');
  try {
    const rows = where === 'host'
      ? await agent.list?.()
      : await agent.list?.([{ id: 'box', computers: { how } }], false);
    expect(rows?.map((row) => row.id)).toEqual(['listed-1', 'listed-2']);
    if (where === 'machine') {
      expect(how).toHaveBeenCalledExactlyOnceWith('box', { command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log } });
    }
    expect(connect).toHaveBeenCalledOnce();
    expect(connect.mock.calls[0]?.[0].env).toEqual({ ACP_LOG: log });
  } finally {
    connect.mockRestore();
  }
});

it('lists the sessions the server lists, mapping the fields the contract wants', async () => {
  const { agent } = backend();
  const rows = await agent.list?.();
  expect(rows?.map((one) => one.id)).toEqual(['listed-1', 'listed-2']);
  expect(rows?.[0]).toEqual({
    id: 'listed-1',
    title: 'One',
    createdAt: '2026-01-01T00:00:00.000Z',
    modifiedAt: '2026-01-01T00:00:00.000Z',
    workingDirectories: [uriOf('/tmp/one')],
  });
  // A row with no title is listed untitled, for a client to draw as one, and
  // one with no timestamp is dated at the epoch, as VS Code's Codex dates a
  // thread with none, so it sorts as the oldest.
  expect(rows?.[1]?.title).toBe('');
  expect(rows?.[1]?.workingDirectories).toEqual([uriOf('/tmp/two'), uriOf('/tmp/two-b')]);
  expect(rows?.[1]).toMatchObject({ createdAt: new Date(0).toISOString(), modifiedAt: new Date(0).toISOString() });
});

/*
 * A watch moves no time of the record, as VS Code's Codex keeps a resume from
 * moving its thread's time; a conversation the host held is dated by its
 * turns, as the reducer dates a chat.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L8202-L8204
 */
it('dates a watched session by its turns, and moves no time when it is opened again', async () => {
  const seed = [
    { id: 't1', startedAt: '2026-01-02T00:00:00.000Z', duration: 1000, state: 'complete', message: { text: 'a' }, responseParts: [] },
    { id: 't2', startedAt: '2026-01-03T00:00:00.000Z', duration: 2000, state: 'complete', message: { text: 'b' }, responseParts: [] },
  ];
  watchSession({ provider: 'acp-dated', id: 'held', cwd: '/tmp', additional: [], title: '', seed });
  const dated = watchedRows('acp-dated').find((one) => one.id === 'held');
  expect(dated).toMatchObject({ createdAt: '2026-01-02T00:00:00.000Z', modifiedAt: '2026-01-03T00:00:02.000Z' });

  watchSession({ provider: 'acp-dated', id: 'fresh', cwd: '/tmp', additional: [], title: '' });
  const before = watchedRows('acp-dated').find((one) => one.id === 'fresh');
  await new Promise((done) => { setTimeout(done, 5); });
  watchSession({ provider: 'acp-dated', id: 'fresh', cwd: '/tmp', additional: [], title: '' });
  expect(watchedRows('acp-dated').find((one) => one.id === 'fresh')?.modifiedAt).toBe(before?.modifiedAt);
});

it('holds a session read back by a load untitled, as an untitled row is listed', async () => {
  const { agent } = backend(['--replay'], 'acp-loaded-title');
  await agent.transcript?.('acp-session-unwatched');
  // A load names no title, and the session's id is no title of its own.
  expect(watchedRows('acp-loaded-title').find((one) => one.id === 'acp-session-unwatched')?.title).toBe('');
});

it('lists every page of a catalogue the server did not fit into one answer', async () => {
  const { agent, log } = backend(['--pages']);
  const rows = await agent.list?.();
  // The second page is only reached by asking for the cursor the first one
  // named, so a bridge that reads one page reports one session and no error.
  expect(rows?.map((one) => one.id)).toEqual(['listed-1', 'listed-2']);
  expect(requests(log).filter((one) => one.method === 'session/list')).toHaveLength(2);
});

/*
 * A record that names an absolute folder asks its server about that folder,
 * which is ACP's `cwd` filter: records on one account read one store, and the
 * host gives a session it has no record of to the first agent that listed it
 * (agent-acp-listing-cwd.test.ts). A record with no folder, or a relative one
 * ACP does not take, asks about none and lists every session the server holds,
 * as VS Code's Codex agent lists every thread.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexThreadList.ts#L34-L40
 */
it('lists the sessions of the folder the record runs in, and every session for a record with no absolute folder', async () => {
  const log = join(scratch(), 'requests.jsonl');
  const inOne = acpAgent({ command: process.execPath, args: [FIXTURE], cwd: '/tmp', env: { ACP_LOG: log }, provider: 'acp-folder' });
  expect((await inOne.list?.())?.map((one) => one.id)).toEqual([]);
  expect(requests(log).filter((one) => one.method === 'session/list').map((one) => one.params?.cwd)).toEqual(['/tmp']);

  const none = acpAgent({ command: process.execPath, args: [FIXTURE], provider: 'acp-every' });
  expect((await none.list?.())?.map((one) => one.id)).toEqual(['listed-1', 'listed-2']);
  const relative = acpAgent({ command: process.execPath, args: [FIXTURE], cwd: '.', provider: 'acp-relative' });
  expect((await relative.list?.())?.map((one) => one.id)).toEqual(['listed-1', 'listed-2']);
});

describe('the folder a record lists', () => {
  /**
   * One store shared by every record of a case: three sessions, one in each of
   * two records' folders and one in a worktree neither record names.
   */
  const store = (): { a: string; b: string; tree: string; listed: string } => {
    const root = scratch();
    const [a, b, tree] = ['a', 'b', 'tree'].map((name) => {
      const path = join(root, name);
      mkdirSync(path);
      return path;
    }) as [string, string, string];
    const listed = JSON.stringify([
      { sessionId: 'in-a', cwd: a, title: 'A' },
      { sessionId: 'in-b', cwd: b, title: 'B' },
      { sessionId: 'in-tree', cwd: tree, title: 'Tree' },
    ]);
    return { a, b, tree, listed };
  };

  /** One record on the shared store, with its own folder and request log, and how long a find's rows answer the finds after it. */
  const record = (listed: string, provider: string, cwd?: string, findFreshMs?: number): { agent: Agent; log: string } => {
    const log = join(scratch(), 'requests.jsonl');
    return {
      agent: acpAgent({
        command: process.execPath,
        args: [FIXTURE],
        env: { ACP_LOG: log, ACP_LISTED: listed },
        provider,
        ...(cwd === undefined ? {} : { cwd }),
        ...(findFreshMs === undefined ? {} : { findFreshMs }),
      }),
      log,
    };
  };

  /** The folder each `session/list` asked for, absent where it named none. */
  const askedFolders = (log: string): unknown[] => requests(log)
    .filter((one) => one.method === 'session/list')
    .map((one) => one.params?.cwd);

  it('reuses each folder on a background miss but finds a new chat on the first pass after 30 seconds', async () => {
    const { a, b, tree } = store();
    const records = [a, b, tree].map((cwd, index) => {
      const log = join(scratch(), 'requests.jsonl');
      const agent = acpAgent({
        command: process.execPath, args: [FIXTURE, '--remember-sessions'], cwd,
        provider: `acp-background-${index}`, env: { ACP_LOG: log, ACP_LISTED: '[]' },
      });
      return { agent, log };
    });
    const pass = () => Promise.all(records.map(({ agent }) => agent.find?.('late', { workingDirectory: tree, fromListing: true })));
    const starts = () => records.map(({ log }) => requests(log).filter((one) => one.method === 'initialize').length);
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      expect(await pass()).toEqual([undefined, undefined, undefined]);
      const cold = starts();
      expect(cold).toEqual([2, 2, 1]);
      expect(await pass()).toEqual([undefined, undefined, undefined]);
      expect(starts()).toEqual(cold);
      appendFileSync(records[0]!.log, JSON.stringify({
        method: 'fixture/created-session', params: { sessionId: 'late', cwd: tree, title: 'Late' },
      }) + '\n');
      now = 29_999;
      expect(await pass()).toEqual([undefined, undefined, undefined]);
      expect(starts()).toEqual(cold);
      now = 30_000;
      expect((await pass())[0]?.id).toBe('late');
    }
    finally {
      clock.mockRestore();
    }
  }, WAIT_MS);

  it('refreshes a background miss every time when findFreshMs is zero', async () => {
    const { a, tree } = store();
    const { agent, log } = record('[]', 'acp-background-zero', a, 0);
    for (let i = 0; i < 2; i++) expect(await agent.find?.('absent', { workingDirectory: tree, fromListing: true })).toBeUndefined();
    expect(askedFolders(log)).toEqual([a, tree, a, tree]);
  });

  /*
   * Two records on one account, two Codex records on one Codex home, each
   * list their own folder's threads, so a thread goes to the record it ran
   * under rather than to whichever listed it first.
   */
  it('lists each record\'s own folder on a store two records share', async () => {
    const { a, b, listed } = store();
    const first = record(listed, 'acp-folder-a', a);
    const second = record(listed, 'acp-folder-b', b);

    expect((await first.agent.list?.())?.map((one) => one.id)).toEqual(['in-a']);
    expect((await second.agent.list?.())?.map((one) => one.id)).toEqual(['in-b']);
    expect(askedFolders(first.log)).toEqual([a]);
    expect(askedFolders(second.log)).toEqual([b]);
  });

  /*
   * A session the host recorded in a worktree is in neither record's listing,
   * and is found by listing the folder it was recorded in, on the same server.
   */
  it('finds a session recorded in another folder by listing that folder', async () => {
    const { a, tree, listed } = store();
    // The last find is answered from the rows the first one read, which is
    // what this case checks. The listing of `tree` between them starts the
    // server again, and on a busy Windows runner that took longer than the
    // former 2 s default.
    const { agent, log } = record(listed, 'acp-folder-tree', a, 60_000);

    expect(await agent.find?.('in-tree')).toBeUndefined();
    const found = await agent.find?.('in-tree', { workingDirectory: tree });
    expect(found).toMatchObject({ id: 'in-tree', title: 'Tree', workingDirectories: [uriOf(tree)] });
    expect(askedFolders(log)).toEqual([a, tree]);
    // A session the record's own listing holds lists no other folder.
    expect((await agent.find?.('in-a', { workingDirectory: tree }))?.id).toBe('in-a');
    expect(askedFolders(log)).toEqual([a, tree]);
  });

  /*
   * A bridge that declares its session id answers a listing of any folder with that session, placed in the folder
   * asked about (ag's claude-acp-over-tui). The host asks every agent about a stray record's folder when the record's
   * own provider is not loaded, so a find for somebody else's session in another folder must not move this record's
   * own session there: its next load would run in that folder and its transcript would not be found (hh: @dev/12's
   * resume opened -hh-var--dev14-33127-probe-cwd after a lookup of an old probe record).
   */
  it('keeps where its own session ran when a find for another session lists another folder', async () => {
    const { a, tree } = store();
    const listed = JSON.stringify([{ sessionId: 'in-a', cwd: a, title: 'A' }]);
    const log = join(scratch(), 'requests.jsonl');
    const agent = acpAgent({
      command: process.execPath,
      args: [FIXTURE],
      env: { ACP_LOG: log, ACP_LISTED: listed, ACP_DECLARED: 'in-a' },
      provider: 'acp-declared',
      cwd: a,
    });

    expect((await agent.list?.())?.map((one) => one.id)).toEqual(['in-a']);
    expect(await agent.find?.('stray', { workingDirectory: tree })).toBeUndefined();
    expect(askedFolders(log)).toEqual([a, tree]);

    await agent.transcript?.('in-a');
    expect(requests(log).filter((one) => one.method === 'session/load').map((one) => one.params?.cwd)).toEqual([a]);
  });

  it('shares concurrent and recent finds only within the same recorded folder', async () => {
    const { a, b, tree, listed } = store();
    const { agent, log } = record(listed, 'acp-folder-shared', a, 60_000);
    const lookup = (id: string, folder: string) => agent.find?.(id, { workingDirectory: folder });

    const first = await Promise.all([lookup('in-tree', tree), lookup('missing', tree)]);
    expect(first.map((row) => row?.id)).toEqual(['in-tree', undefined]);
    expect(await lookup('in-tree', tree)).toMatchObject({ id: 'in-tree' });
    expect(await lookup('in-b', b)).toMatchObject({ id: 'in-b' });
    expect(askedFolders(log)).toEqual([a, tree, b]);

    await agent.delete?.('in-tree', tree);
    expect(await lookup('in-tree', tree)).toBeUndefined();
    expect(askedFolders(log)).toEqual([a, tree, b, a, tree]);
  });

  it('reads a recorded folder again after the freshness window', async () => {
    const { a, tree, listed } = store();
    const freshMs = 250;
    const { agent, log } = record(listed, 'acp-folder-expired', a, freshMs);
    const lookup = () => agent.find?.('in-tree', { workingDirectory: tree });

    expect(await lookup()).toMatchObject({ id: 'in-tree' });
    expect(await lookup()).toMatchObject({ id: 'in-tree' });
    expect(askedFolders(log).filter((cwd) => cwd === tree)).toHaveLength(1);
    await new Promise((resolve) => { setTimeout(resolve, freshMs + 20); });
    expect(await lookup()).toMatchObject({ id: 'in-tree' });
    expect(askedFolders(log).filter((cwd) => cwd === tree)).toHaveLength(2);
  });

  it('lists every session for a record with no folder or a relative one, and lists no recorded folder', async () => {
    const { tree, listed } = store();
    const none = record(listed, 'acp-folder-none');
    const relative = record(listed, 'acp-folder-relative', '.');

    for (const one of [none, relative]) {
      expect((await one.agent.list?.())?.map((row) => row.id)).toEqual(['in-a', 'in-b', 'in-tree']);
      expect(await one.agent.find?.('nobody', { workingDirectory: tree })).toBeUndefined();
      expect(askedFolders(one.log)).toEqual([undefined, undefined]);
    }
  });

  it('lists a server in a machine with no folder, whatever folder the record names', async () => {
    const { a, listed } = store();
    const { agent } = record(listed, 'acp-folder-machine', a);
    const machineLog = join(scratch(), 'machine.jsonl');
    const computers: ComputerPort = {
      how: async () => ({ command: process.execPath, args: [FIXTURE], env: { ACP_LOG: machineLog, ACP_LISTED: listed } }),
    };

    expect((await agent.list?.([{ id: 'box', computers }], false))?.map((one) => one.id)).toEqual(['in-a', 'in-b', 'in-tree']);
    expect(askedFolders(machineLog)).toEqual([undefined]);
  });
});

/*
 * A server whose cursors never run out, stopped where VS Code's Codex agent
 * stops its own listing: at a cursor handed back before, and after fifty pages.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexThreadList.ts#L42-L69
 */
it('stops listing at a cursor the server handed back before, with what it read', async () => {
  const { agent, log } = backend(['--cursors=cycle']);
  expect((await agent.list?.())?.map((one) => one.id)).toEqual(['listed-1', 'listed-2']);
  // The first page, and then each of the two cursors once.
  expect(requests(log).filter((one) => one.method === 'session/list')).toHaveLength(3);
});

it('stops listing after fifty pages of a server that hands back a new cursor every time', async () => {
  const { agent, log } = backend(['--cursors=endless']);
  expect((await agent.list?.())?.map((one) => one.id)).toEqual(['listed-1', 'listed-2']);
  expect(requests(log).filter((one) => one.method === 'session/list')).toHaveLength(50);
});

it('stops listing after the pages the record\'s sessionListMaxPages names', async () => {
  const log = join(scratch(), 'requests.jsonl');
  const agent = acpAgent({ command: process.execPath, args: [FIXTURE, '--cursors=endless'], env: { ACP_LOG: log }, provider: 'acp', sessionListMaxPages: 3 });
  expect((await agent.list?.())?.map((one) => one.id)).toEqual(['listed-1', 'listed-2']);
  expect(requests(log).filter((one) => one.method === 'session/list')).toHaveLength(3);
});

/*
 * A listing's server goes once the read is done, as VS Code's Codex disposes
 * of the connection it opens for an action, and stays the record's
 * `listingIdleMs` after its last read. The log names the process each request
 * reached.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2521-L2550
 */
it('lists on a server closed once the read is done, and on one server for the record\'s listingIdleMs', async () => {
  const log = join(scratch(), 'requests.jsonl');
  const agent = acpAgent({ command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log }, findFreshMs: 0 });
  expect((await agent.list?.())?.map((one) => one.id)).toEqual(['listed-1', 'listed-2']);
  expect((await agent.list?.())?.map((one) => one.id)).toEqual(['listed-1', 'listed-2']);
  const each = [...new Set(requests(log).map((one) => Number(one.pid)))];
  expect(each).toHaveLength(2);
  await until(() => each.every((pid) => !running(pid)), CLOSES_MS - 3_000);

  const kept = join(scratch(), 'kept.jsonl');
  const idle = acpAgent({ command: process.execPath, args: [FIXTURE], env: { ACP_LOG: kept }, provider: 'acp', listingIdleMs: 1_000, findFreshMs: 0 });
  await idle.list?.();
  await idle.list?.();
  const one = [...new Set(requests(kept).map((request) => Number(request.pid)))];
  expect(one).toHaveLength(1);
  await until(() => one.every((pid) => !running(pid)), CLOSES_MS - 3_000);
}, CLOSES_MS);

it('finds a listed session by listing its own server, and loads nothing', async () => {
  const { agent, log } = backend();
  const rows = await agent.list?.();
  const found = await agent.find?.('listed-1');

  // The row a client opening the row would be sent has to be the row it was
  // listed, or the next refresh answers a `root/sessionSummaryChanged` for a
  // session that did not change.
  expect(found).toEqual(rows?.[0]);
  expect(found?.title).toBe('One');
  expect(requests(log).some((one) => one.method === 'session/list')).toBe(true);
  // ACP has no call that describes one session: a load replays the whole
  // conversation and answers modes and config, so a find that loaded would cost
  // the conversation to answer a title.
  expect(requests(log).some((one) => one.method === 'session/load')).toBe(false);
});

it('answers nothing for an id the server does not list', async () => {
  const { agent, log } = backend();
  expect(await agent.find?.('a-session-nobody-has')).toBeUndefined();
  expect(requests(log).some((one) => one.method === 'session/list')).toBe(true);
});

it('answers a session this process watched the way its listing answers it', async () => {
  const { agent } = backend([], 'acp-watched');
  // A session this process opened, watched, and a client retitled: the server
  // still lists it under the row it always had, and `list` answers that row. A
  // `find` that answered the watched record instead would be a row every client
  // is told changed by the next refresh, for a session that did not.
  watchSession({ provider: 'acp-watched', id: 'listed-1', cwd: '/tmp/one', additional: [], title: 'a title a client set' });
  const rows = await agent.list?.();

  const found = await agent.find?.('listed-1');
  expect(found).toEqual(rows?.[0]);
  expect(found?.title).toBe('One');
});

it('finds a session the server put on a later page', async () => {
  const { agent, log } = backend(['--pages']);
  // The second page is only reached by asking for the cursor the first named,
  // so a find that read one page would report nothing for a session the
  // listing itself reports.
  expect((await agent.find?.('listed-2'))?.id).toBe('listed-2');
  expect(requests(log).filter((one) => one.method === 'session/list')).toHaveLength(2);
});

it('lists once for every find asking at the same time', async () => {
  const { agent, log } = backend();
  const ids = ['nobody-1', 'nobody-2', 'nobody-3', 'nobody-4', 'nobody-5'];

  // A client whose catalogue is stale asks about a run of ids at once, and
  // every one of them is a listing of this server unless they share one.
  const answers = await Promise.all(ids.map(async (id) => await agent.find?.(id)));
  expect(answers).toEqual([undefined, undefined, undefined, undefined, undefined]);
  expect(requests(log).filter((one) => one.method === 'session/list')).toHaveLength(1);
});

it('refreshes a cached miss once for all concurrent finds', async () => {
  const { agent, log } = backend();
  expect(await agent.find?.('nobody-1')).toBeUndefined();
  expect(await Promise.all(['nobody-2', 'nobody-3'].map((id) => agent.find?.(id))))
    .toEqual([undefined, undefined]);
  expect(requests(log).filter((one) => one.method === 'session/list')).toHaveLength(2);
});

it('shares one record’s catalogue across 158 wakes at the observed cadence', async () => {
  const { agent, log } = backend();
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    for (let wake = 0; wake < 158; wake += 1) {
      now = wake * 1_430;
      expect((await agent.list?.())?.some((row) => row.id === 'listed-1')).toBe(true);
      expect((await agent.find?.('listed-1'))?.id).toBe('listed-1');
    }
  }
  finally {
    clock.mockRestore();
  }
  const listingPids = new Set(requests(log).filter((one) => one.method === 'session/list').map((one) => one.pid));
  expect(listingPids.size).toBe(8);
}, WAIT_MS);

it('finds a late external chat on a cached miss and drops its row after deletion', async () => {
  const { agent, log } = backend(['--remember-sessions'], 'acp-late-catalogue');
  expect((await agent.find?.('listed-1'))?.id).toBe('listed-1');
  appendFileSync(log, `${JSON.stringify({
    method: 'fixture/created-session', params: { sessionId: 'late-chat', cwd: '/tmp/one', title: 'Late chat' },
  })}\n`);

  expect((await agent.find?.('late-chat'))?.title).toBe('Late chat');
  expect(requests(log).filter((one) => one.method === 'session/list')).toHaveLength(2);
  await agent.delete?.('late-chat', '/tmp/one');
  expect(await agent.find?.('late-chat')).toBeUndefined();
  expect((await agent.list?.())?.some((row) => row.id === 'late-chat')).toBe(false);
});

it('rereads a listing after a create, live close and restore', async () => {
  const { agent, log } = backend(['--remember-sessions'], 'acp-lifecycle-catalogue');
  const seen = () => requests(log).filter((one) => one.method === 'session/list').length;
  await agent.list?.();
  const { session } = await start(agent, 'catalogue-create');
  const id = session.agentId();
  if (id === undefined) throw new Error('Created session did not have a backend id');
  expect((await agent.list?.())?.some((row) => row.id === id)).toBe(true);
  expect(seen()).toBe(2);
  await session.close();
  await agent.list?.();
  expect(seen()).toBe(3);
  await start(agent, 'catalogue-restore', { resume: id });
  await agent.list?.();
  expect(seen()).toBe(4);
});

/*
 * #49338, review 7: a list read that is in flight when a chat is opened must
 * still answer the whole list. Opening a chat clears the record's listings
 * (invalidateListing), and the in-flight read used to answer nothing, so the
 * host replaced its rows with only the open chats.
 */
it('answers the whole list a read was making when a chat is opened while it is in flight (#49338)', async () => {
  const log = join(scratch(), 'requests.jsonl');
  const options: AcpOptions = { command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log }, provider: 'acp-open-during-read' };
  const agent = acpAgent(options);
  const real = connectionPort.connectAcp;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reading = false;
  const spy = vi.spyOn(connectionPort, 'connectAcp').mockImplementation((...args) => {
    const connection = real(...args);
    const receive = connection.listSessions.bind(connection);
    connection.listSessions = async (request) => {
      reading = true;
      await gate;
      return receive(request);
    };
    return connection;
  });
  try {
    const listReading = agent.list?.();
    await until(() => reading);
    // A chat is opened while the list is still being read: the open watches its
    // session and clears the record's listings under the in-flight read.
    await start(agent, 'during-read');
    release();
    expect((await listReading)?.map((one) => one.id)).toEqual(['listed-1', 'listed-2']);
  }
  finally {
    release();
    spy.mockRestore();
  }
});

it('keeps settled rows and held connections within the current adapter build and account', async () => {
  const log = join(scratch(), 'requests.jsonl');
  const options: AcpOptions = {
    command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log },
    provider: 'acp-authority-catalogue', listingIdleMs: 30_000,
  };
  const agent = acpAgent(options);
  expect((await agent.list?.())?.map((row) => row.id)).toEqual(['listed-1', 'listed-2']);
  const other = JSON.stringify([{ sessionId: 'other-account', cwd: '/tmp/one' }]);
  options.env = { ACP_LOG: log, ACP_LISTED: other };
  expect((await agent.list?.())?.map((row) => row.id)).toEqual(['other-account']);
  const before = requests(log).filter((one) => one.method === 'session/list').map((one) => one.pid);

  vi.stubEnv('AHPD_PLUGIN_ROOT', scratch());
  try {
    expect((await agent.list?.())?.map((row) => row.id)).toEqual(['other-account']);
  }
  finally {
    vi.unstubAllEnvs();
  }
  const after = requests(log).filter((one) => one.method === 'session/list').map((one) => one.pid);
  expect(before).toHaveLength(2);
  expect(new Set(after).size).toBe(3);
});

/*
 * A record whose `findFreshMs` is 0 joins only the listing in flight, as VS
 * Code's Codex shares its listing while it runs and serves no settled one.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L7960-L7963
 */
it('lists again for each find after the last one settled, where the record\'s findFreshMs is 0', async () => {
  const log = join(scratch(), 'requests.jsonl');
  const agent = acpAgent({ command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log }, provider: 'acp', findFreshMs: 0 });
  expect(await agent.find?.('nobody-1')).toBeUndefined();
  expect(await agent.find?.('nobody-2')).toBeUndefined();
  expect(requests(log).filter((one) => one.method === 'session/list')).toHaveLength(2);
});

it('answers nothing for a session the server dropped since the listing it read', async () => {
  const { agent } = backend();
  expect((await agent.find?.('listed-1'))?.id).toBe('listed-1');
  await agent.delete?.('listed-1', '/tmp/one');

  // The rows a find read are a moment old, and a delete is the one change they
  // cannot have: holding them over it would answer the session the host has
  // just been told is gone, and the host would offer it again.
  expect(await agent.find?.('listed-1')).toBeUndefined();
});

it('spawns a command that cannot start once for the ids of one window', async () => {
  const starts = join(scratch(), 'starts.txt');
  const agent = acpAgent({
    command: process.execPath,
    args: ['-e', `require('node:fs').appendFileSync(${JSON.stringify(starts)}, 'start\\n')`],
    provider: 'acp-dead',
  });

  // A server that does not start leaves nothing to read, and a find that
  // respawned it for every missing id would be a subprocess per subscribe to a
  // session nobody has - the exact cost this whole path exists to remove.
  expect(await agent.find?.('nobody-1')).toBeUndefined();
  expect(await agent.find?.('nobody-2')).toBeUndefined();
  expect(readFileSync(starts, 'utf8').trim().split('\n')).toHaveLength(1);
});

it('answers the watched record for a command that does not start, and nothing else', async () => {
  watchSession({ provider: 'acp-missing-find', id: 'kept', cwd: '/tmp', additional: [], title: 'Kept' });
  const agent = acpAgent({ command: 'ahpd-no-such-acp-server', provider: 'acp-missing-find' });

  // A catalogue read must answer and must never take the daemon down over a
  // subprocess that did not start, which is true of a find as much as a list.
  expect(await agent.find?.('kept')).toEqual({
    id: 'kept',
    title: 'Kept',
    createdAt: expect.any(String),
    modifiedAt: expect.any(String),
    workingDirectories: [uriOf('/tmp')],
  });
  expect(await agent.find?.('nobody')).toBeUndefined();
});

it('reads back the turn this process watched and nothing for one it did not', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'transcript');
  await runTurn(session, watch, 't1', 'hi');

  const id = session.agentId();
  expect(id).toBeDefined();
  const turns = await agent.transcript?.(String(id));
  expect(turns).toHaveLength(1);
  expect(turns?.[0]?.message.text).toBe('hi');
  expect(turns?.[0]?.state).toBe('complete');
  const parts = turns?.[0]?.responseParts as { kind?: string; content?: string }[];
  expect(parts.some((part) => part.kind === 'markdown' && part.content === 'hello there')).toBe(true);
});

// #45969: a server sends every few characters as an update of its own, and the
// record of an ended turn kept each of them for the life of the process.
it('keeps an ended turn by the parts the live one holds and lets its updates go', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'ended');
  // Thoughts between calls and text, then a call its turn ended without.
  await runTurn(session, watch, 't1', 'ponder');
  await runTurn(session, watch, 't2', 'think client cstatus=pending ctitle=Lookup');
  const id = String(session.agentId());
  const live = (session.chatState() as { turns: { responseParts: Bag[] }[] }).turns.map((one) => one.responseParts);
  expect(live.map((parts) => parts.map((part) => part.kind))).toEqual([
    ['reasoning', 'toolCall', 'reasoning', 'markdown'], ['reasoning', 'toolCall', 'markdown'],
  ]);

  const record = watchedSession('acp', id) as WatchedSession;
  expect(record.turns.map((one) => one.updates.length)).toEqual([0, 0]);
  expect((await agent.transcript?.(id))?.map((one) => one.responseParts)).toEqual(live);

  // A turn run again is told more, and a read of it adds that to a copy.
  record.turns[1]?.updates.push({ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ' again' } } });
  const read = turnsOf(record)[1]?.responseParts as Bag[];
  expect(read.at(-1)?.content).toBe(`${String(live[1]?.at(-1)?.content)} again`);
  expect(turnsOf(record)[1]?.responseParts).toEqual(read);
});

it('reads back each turn with the usage it last reported', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'usage');
  await runTurn(session, watch, 't1', 'spend some of it and count the tokens');
  await runTurn(session, watch, 't2', 'spend some more');

  // A rebuilt turn that answers a different question than the streamed one is
  // the one thing the shared mapping is here to prevent, and usage is the part
  // of it that is not a part.
  const turns = await agent.transcript?.(String(session.agentId()));
  expect(turns).toHaveLength(2);
  // The counts arrive with the prompt's answer rather than in an update, so a
  // rebuild that replayed the updates alone would not have them at all.
  expect(turns?.[0]?.usage).toEqual({
    inputTokens: 1000,
    outputTokens: 400,
    cacheReadTokens: 40,
    model: 'fast',
    _meta: {
      'ahpd.cacheWriteTokens': 10,
      'ahpd.reasoningTokens': 80,
      'ahpd.cost': { amount: 1.75, currency: 'USD' },
      'ahpd.context': { used: 4200, size: 200000, free: 195800 },
    },
  });
  // And the second turn holds what it spent rather than the session's books
  // again, which is a number the replay cannot arrive at from the session's
  // first update: nothing of the first turn's cost is charged to it.
  expect(turns?.[1]?.usage).toEqual({
    model: 'fast',
    _meta: { 'ahpd.cost': { amount: 0.75, currency: 'USD' }, 'ahpd.context': { used: 4200, size: 200000, free: 195800 } },
  });

  // The same usage the chat was sent, turn for turn.
  const live = (session.chatState() as { turns?: { usage?: unknown }[] }).turns ?? [];
  expect(live.map((one) => one.usage)).toEqual([turns?.[0]?.usage, turns?.[1]?.usage]);
});

it('reads back a session this process never watched by loading it from the server', async () => {
  const { agent, log } = backend(['--replay']);
  // Nothing here has opened a session, so this is the read a host makes for a
  // row in the catalogue after a restart: the server is asked to replay it.
  const turns = await agent.transcript?.('acp-session-restored');
  expect(turns?.map((one) => one.message.text)).toEqual(['what did we decide?', 'and the slow one?']);
  expect(requests(log).find((one) => one.method === 'session/load')?.params)
    .toMatchObject({ sessionId: 'acp-session-restored' });
  expect(requests(log).some((one) => one.method === 'session/new')).toBe(false);
});

/*
 * hh #43443: a seat's account move rewrites its record while the host runs, and the host keeps the agent it opened. The
 * conversation went to the new account's folder, so a read that still runs on the old one answers from the copy left
 * behind and, with codex, writes to it; a delete there leaves the live conversation in place.
 */
describe('an agent whose record was rewritten after it was opened', () => {
  /** An agent on a record that logs to `before`. After `rewrite` it logs to `after`; after `spoil` it cannot be used. */
  const opened = (provider: string, first: Partial<AcpOptions> = {}, next: Partial<AcpOptions> = first) => {
    const before = join(scratch(), 'requests.jsonl');
    const after = join(scratch(), 'requests.jsonl');
    const said: string[] = [];
    const on = (log: string, more: Partial<AcpOptions>): AcpOptions => ({
      command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log }, provider, log: (line) => { said.push(line); }, ...more,
    });
    let record: AcpOptions | undefined = on(before, first);
    const presetOf = (): AcpOptions => {
      if (record === undefined) throw new Error(`${provider} names no command`);
      return record;
    };
    return {
      agent: acpAgent({ ...presetOf(), presetOf }), before, after, said,
      rewrite: (): void => { record = on(after, next); }, spoil: (): void => { record = undefined; },
    };
  };
  const asked = (log: string): (string | undefined)[] => requests(log).map((one) => one.method);

  it('reads a stored session back on the record as it is now', async () => {
    const { agent, before, after, rewrite } = opened('acp-moved-read', { args: [FIXTURE, '--replay'] });
    rewrite();
    const turns = await agent.transcript?.('acp-session-restored');
    expect(turns?.map((one) => one.message.text)).toEqual(['what did we decide?', 'and the slow one?']);
    expect(asked(after)).toContain('session/load');
    expect(asked(before)).toEqual([]);
  });

  it('lists, finds and deletes on the record as it is now', async () => {
    const { agent, before, after, rewrite } = opened('acp-moved-list');
    await agent.list?.();
    const heard = asked(before);
    expect(heard).toContain('session/list');
    rewrite();
    await agent.list?.();
    expect(asked(after)).toContain('session/list');
    expect((await agent.find?.('listed-1'))?.id).toBe('listed-1');
    await agent.delete?.('listed-1', undefined);
    expect(asked(after)).toContain('session/delete');
    expect(asked(before)).toEqual(heard);
  });

  it('builds the child environment once for a run of finds and reads the rewritten record on the next turn', async () => {
    const childEnv = vi.fn(() => ({}));
    const { agent, after, rewrite } = opened('acp-list-inputs', { childEnv });
    await agent.list?.();
    childEnv.mockClear();
    for (let i = 0; i < 800; i++) await agent.find?.(`absent-${i}`, { fromListing: true });
    expect(childEnv).toHaveBeenCalledTimes(1);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect((await agent.find?.('listed-1'))?.id).toBe('listed-1');
    expect(childEnv).toHaveBeenCalledTimes(2);
    rewrite();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await agent.list?.();
    expect(asked(after)).toContain('session/list');
  });

  it('answers a listing that is out during the rewrite from the server it began on, and then ends that server', async () => {
    const { agent, before, after, rewrite } = opened('acp-moved-out');
    const out = agent.list?.();
    rewrite();
    const next = agent.list?.();
    for (const rows of [await out, await next]) expect(rows?.map((one) => one.id)).toContain('listed-1');
    for (const log of [before, after]) {
      expect(asked(log)).toContain('session/list');
      const pid = Number(requests(log)[0]?.pid);
      await until(() => !running(pid), 5_000);
      expect(running(pid)).toBe(false);
    }
  });

  it('goes on with the listing it holds until the record, read through the plugin, says something else', async () => {
    const repo = join(import.meta.dirname, '../../..');
    const { options } = await loadPlugins([{ name: './packages/agent-acp/src/index.ts', options: {} }], {
      base: { path: '/tmp/ahpd-acp-catalog', agents: [echo({ path: '/tmp/ahpd-acp-catalog' })] },
      configDir: repo,
      cwd: repo,
      log: () => {},
    });
    const before = join(scratch(), 'requests.jsonl');
    const after = join(scratch(), 'requests.jsonl');
    let log = before;
    const agent = options.engines?.['acp']?.open({
      id: 'acp-moved-record', engine: 'acp', owner: 'host', name: 'acp-moved-record',
      description: undefined, icon: undefined, model: undefined,
      get config() { return { command: process.execPath, args: [FIXTURE], env: { ACP_LOG: log } }; },
    });
    await agent?.list?.();
    const heard = asked(before);
    expect(heard).toContain('session/list');
    expect((await agent?.find?.('listed-1'))?.id).toBe('listed-1');
    expect(asked(before)).toEqual(heard);
    log = after;
    expect((await agent?.find?.('listed-1'))?.id).toBe('listed-1');
    expect(asked(after)).toContain('session/list');
    expect(asked(before)).toEqual(heard);
  });

  it('asks no server while the record cannot be used, says why once each time, and still answers for a session it runs', async () => {
    const { agent, before, said, rewrite, spoil } = opened('acp-spoiled');
    const { session, watch } = await start(agent, 'spoiled');
    await runTurn(session, watch, 't1', 'hi');
    const own = String(session.agentId());
    const heard = asked(before);
    spoil();
    const why = 'acp-spoiled names no command';
    for (const read of [() => agent.list?.(), () => agent.transcript?.('listed-1'), () => agent.delete?.('listed-1', undefined)]) {
      await expect(read()).rejects.toThrow(why);
    }
    expect((await agent.transcript?.(own))?.map((one) => one.message.text)).toEqual(['hi']);
    expect((await agent.find?.(own))?.id).toBe(own);
    expect((await agent.find?.(own, { workingDirectory: scratch() }))?.id).toBe(own);
    // Where every kept session ran in a machine, no server on this host is wanted, so the record is not read either.
    const computers: ComputerPort = { how: async () => ({ command: process.execPath, args: [FIXTURE] }) };
    expect((await agent.list?.([{ id: 'box', computers }], false))?.map((one) => one.id)).toContain('listed-1');
    expect(asked(before)).toEqual(heard);
    expect(said.filter((line) => line.includes(why))).toHaveLength(1);

    rewrite();
    await agent.list?.();
    spoil();
    await expect(agent.list?.()).rejects.toThrow(why);
    expect(said.filter((line) => line.includes(why))).toHaveLength(2);
  });

  /* A find asks the embedded Claude about the recorded folder alone, so it takes another way than the finds above. */
  it('asks the embedded Claude at once after a move, though the one on the account before waits after a failure', async () => {
    const root = scratch();
    vi.stubEnv('AHPD_PLUGIN_ROOT', root);
    try {
      // The bridge is not there, so every start of it fails and says so.
      const on = (): Partial<AcpOptions> => ({ command: join(root, 'claude-tui-acp.mjs'), env: { CLAUDE_CONFIG_DIR: scratch() } });
      const { agent, rewrite } = opened('acp-moved-embedded', on(), on());
      const at = { workingDirectory: scratch() };
      expect(await agent.list?.()).toEqual([]);
      expect(await agent.find?.('kept', at)).toBeUndefined();
      rewrite();
      await expect(agent.find?.('kept', at)).rejects.toThrow('claude-tui-acp.mjs');
    }
    finally {
      vi.unstubAllEnvs();
    }
  });
});

/*
 * A refusal is a decline only where the client said decline, and a cancel
 * otherwise; a skipped question is one nobody answered. VS Code's Claude agent
 * answers its elicitations so.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeElicitation.ts#L164-L169
 */
it('answers a refusal that names no decline with a cancel, and leaves a skipped question out', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'elicit-answers');
  const said = (): string => watch.actions
    .filter((one) => one.action.type === 'chat/delta')
    .map((one) => String(one.action.content))
    .join('');
  const asked = (count: number): Promise<void> =>
    until(() => watch.types().filter((type) => type === 'chat/inputRequested').length === count);

  session.sendMessage('t1', 'elicitform please');
  await asked(1);
  expect(session.answer?.('call-elicit:elicitation', false, {})).toBe(true);
  await until(() => watch.endings().length === 1);
  expect(said()).toContain('elicit=cancel|branch=-|force=-|retries=-|mode=-|tags=-');

  session.sendMessage('t2', 'elicitform please');
  await asked(2);
  session.answer?.('call-elicit:elicitation', true, {
    branch: { state: 'skipped', value: { kind: 'text', value: 'never mind' } },
    force: { state: 'submitted', value: { kind: 'boolean', value: true } },
  }, 'accept');
  await until(() => watch.endings().length === 2);
  expect(said()).toContain('elicit=accept|branch=-|force=true|retries=-|mode=-|tags=-');
});

it('answers nothing for a session a server that cannot load does not have', async () => {
  const { agent, log } = backend(['--no-load']);
  // `undefined` rather than an empty session, which is what the host reads as
  // "no such session" and what a failed read must not look like.
  expect(await agent.transcript?.('a-session-nobody-watched')).toBeUndefined();
  expect(requests(log).some((one) => one.method === 'session/load')).toBe(false);
});

/*
 * A session the server says it does not hold is no session; a server that does
 * not start is a failure, raised to the read as VS Code's read of a session it
 * knows lets one through.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotAgent.ts#L7933-L7939
 */
it('answers nothing for a session the server does not hold, and raises a server that does not start', async () => {
  const { agent } = backend(['--load-missing'], 'acp-load-missing');
  expect(await agent.transcript?.('a-session-it-does-not-hold')).toBeUndefined();
  const missing = acpAgent({ command: join(scratch(), 'no-such-command'), provider: 'acp-load-unstarted' });
  await expect(missing.transcript?.('a-session')).rejects.toThrow('is not installed');
});

it('loads a session at the folder the server listed it under', async () => {
  const { agent, log } = backend();
  // `listed-1` is the fixture's `/tmp/one`. A server that keeps a conversation
  // by its folder finds nothing when asked with the daemon's, so the read asks
  // the way the server can answer.
  await agent.list?.();
  expect(requests(log).some((one) => one.method === 'session/list')).toBe(true);

  await agent.transcript?.('listed-1');
  expect(requests(log).find((one) => one.method === 'session/load')?.params)
    .toMatchObject({ sessionId: 'listed-1', cwd: '/tmp/one' });
});

it('loads a session no list named at the folder the host recorded for it', async () => {
  const { agent, log } = backend(['--replay'], 'acp-load-recorded');
  // After a restart no list has said where the conversation lives, so the
  // read asks with the folder the host kept, not the daemon's own.
  await agent.transcript?.('acp-session-restored', { workingDirectory: '/tmp/recorded' });
  expect(requests(log).find((one) => one.method === 'session/load')?.params)
    .toMatchObject({ sessionId: 'acp-session-restored', cwd: '/tmp/recorded' });
});

it('loads a session at the folder the server listed it under, over the one the host recorded', async () => {
  const { agent, log } = backend([], 'acp-load-listed-first');
  await agent.list?.();
  await agent.transcript?.('listed-1', { workingDirectory: '/tmp/recorded' });
  expect(requests(log).find((one) => one.method === 'session/load')?.params)
    .toMatchObject({ sessionId: 'listed-1', cwd: '/tmp/one' });
});

it('leaves no server behind after reading a session back', async () => {
  const pidFile = join(scratch(), 'transcript.pid');
  const { agent } = backend([`--grandchild=${pidFile}`]);
  await agent.transcript?.('acp-session-nothing-left');
  await until(() => existsSync(pidFile));
  const pid = Number(readFileSync(pidFile, 'utf8'));

  // The read spawned a server of its own, and a read is not a session.
  // Most of the case's budget: on Windows the server outlives its grace first.
  await until(() => !running(pid), CLOSES_MS - 3_000);
  expect(running(pid)).toBe(false);
}, CLOSES_MS);

/*
 * A read is not a watch, so a second read of the same session is the server's
 * answer too.
 *
 * A record kept in `watched` lives until the chat is deleted, so a chat anyone
 * had ever opened stayed in memory for the life of the process: on trial that
 * was the adapter's whole share, 106 MB of 106 with the host's own cache
 * emptied. @cto ruled the adapter drops chats it no longer serves (989554aa),
 * and the price is named here: every read loads the session again.
 */
it('asks the server again for a second read of the same session, and keeps no record of it', async () => {
  const { agent, log } = backend(['--replay']);
  const asked = async (): Promise<number | undefined> =>
    (await agent.transcript?.('acp-session-read-once'))?.length;
  expect(await asked()).toBe(2);
  expect(await asked()).toBe(2);
  // Two reads, two loads: nothing of the first was held between them.
  expect(requests(log).filter((one) => one.method === 'session/load')).toHaveLength(2);
  // And the row it read is still one this process can name, which is what a
  // listing with no server to ask answers from.
  expect(watchedRows('acp').map((one) => one.id)).toContain('acp-session-read-once');
});

it('reads back an interleaved turn with its parts in the order they streamed', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'interleaved');
  await runTurn(session, watch, 't1', 'ponder it');

  const turns = await agent.transcript?.(String(session.agentId()));
  const parts = turns?.[0]?.responseParts as { id: string; kind?: string; content?: string }[];
  expect(parts.map((part) => part.kind)).toEqual(['reasoning', 'toolCall', 'reasoning', 'markdown']);
  expect(parts.map((part) => part.content)).toEqual(['first thought', undefined, 'second thought', 'the answer']);
  // The same ids the live turn held, so a reloaded client keys the same parts.
  const live = session.allTurns()[0]?.responseParts as { id: string }[];
  expect(parts.map((part) => part.id)).toEqual(live.map((part) => part.id));
});

it('reads back a part for a message that was only whitespace, with the ids the live turn held', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'blank');
  await runTurn(session, watch, 't1', 'blank it');

  const turns = await agent.transcript?.(String(session.agentId()));
  const parts = turns?.[0]?.responseParts as Bag[];
  expect(parts.map((part) => part.kind)).toEqual(['reasoning', 'markdown', 'toolCall', 'reasoning', 'markdown']);
  expect(parts.map((part) => part.content)).toEqual(['first thought', ' ', undefined, 'second thought', ' \nthe answer']);
  // A prose part's own id, and a call's on the call: a tool call part has none.
  const idOf = (part: Bag): unknown => (part.kind === 'toolCall' ? (part.toolCall as Bag).toolCallId : part.id);
  const live = session.allTurns()[0]?.responseParts as Bag[];
  expect(parts.map(idOf)).toEqual(live.map(idOf));
  expect(parts.map(idOf)).toEqual(['t1:0', 't1:1', 'call-2', 't1:3', 't1:4']);
});

/*
 * A key the backend does not serve is refused in VS Code's sentence for a key
 * it cannot write.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/sessionConfigProperties.ts#L136-L143
 */
it('reaches the server for permissionMode and model, and refuses another key in VS Code\'s sentence', async () => {
  const { agent, log } = backend();
  const { session, watch } = await start(agent, 'config');
  await runTurn(session, watch, 't1', 'hi');

  expect(await session.setConfig?.('permissionMode', 'code')).toBe(true);
  expect(await session.setConfig?.('model', 'thorough')).toBe(true);

  expect(await session.setConfig?.('nonsense', 'x')).toBe('Session configuration \'nonsense\' is not writable.');

  const asked = requests(log);
  expect(asked.find((one) => one.method === 'session/set_mode')?.params).toMatchObject({ modeId: 'code' });
  expect(asked.find((one) => one.method === 'session/set_config_option')?.params)
    .toMatchObject({ configId: 'model', value: 'thorough' });
});

it('draws every option of its own as a control, and sets each through the server', async () => {
  const { agent, log } = backend();
  const { session, watch } = await start(agent, 'controls');
  await runTurn(session, watch, 't1', 'hi');

  // The model's and the mode's own names, and every other option under the
  // server's id with the values the server serves.
  const properties = propertiesOf(session);
  expect(Object.keys(properties).sort()).toEqual(['acp.telemetry', 'acp.thinking', 'permissionMode']);
  expect(properties['acp.thinking']).toMatchObject({
    type: 'string',
    title: 'Thinking',
    sessionMutable: true,
    enum: ['off', 'deep'],
    enumLabels: ['Off', 'Deep'],
    default: 'off',
  });
  expect(properties['acp.telemetry']).toMatchObject({
    type: 'boolean',
    title: 'Telemetry',
    sessionMutable: true,
    default: false,
  });
  // The keys `SessionConfigPropertySchema` declares and VS Code's `chatMutable`,
  // each chat keeping its own: the session's state is what a host seeds every
  // client with.
  expect(Object.keys(properties['acp.thinking'] as Bag).sort())
    .toEqual(['chatMutable', 'default', 'enum', 'enumLabels', 'sessionMutable', 'title', 'type']);
  expect(Object.keys(properties['acp.telemetry'] as Bag).sort()).toEqual(['chatMutable', 'default', 'sessionMutable', 'title', 'type']);

  expect(await session.setConfig?.('acp.thinking', 'deep')).toBe(true);
  expect(await session.setConfig?.('acp.telemetry', true)).toBe(true);

  const asked = requests(log).filter((one) => one.method === 'session/set_config_option');
  expect(asked.find((one) => one.params?.configId === 'thinking')?.params).toMatchObject({ value: 'deep' });
  expect(asked.find((one) => one.params?.configId === 'telemetry')?.params).toMatchObject({ type: 'boolean', value: true });
  expect(configOf(session).values).toMatchObject({ 'acp.thinking': 'deep', 'acp.telemetry': true });

  // A key the server named no option for is refused in VS Code's sentence, and
  // the wrong kind of value for one it did in this backend's words.
  expect(String(await session.setConfig?.('acp.telemetry', 'yes'))).toContain('true or false');
  expect(await session.setConfig?.('acp.nothing', true)).toBe('Session configuration \'acp.nothing\' is not writable.');
});

/*
 * The server's own option ids under the agent's provider id, as VS Code keeps
 * its Codex runtime's own settings under `codex.`.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/codexSessionConfigKeys.ts#L15-L25
 */
it('keeps the server\'s own options under the agent\'s provider id', async () => {
  const { agent, log } = backend([], 'prefixed');
  const { session } = await start(agent, 'prefixed');

  expect(Object.keys(propertiesOf(session)).sort()).toEqual(['permissionMode', 'prefixed.telemetry', 'prefixed.thinking']);
  expect(configOf(session).values).toMatchObject({ 'prefixed.thinking': 'off', 'prefixed.telemetry': false });
  expect(await session.setConfig?.('prefixed.thinking', 'deep')).toBe(true);
  expect(requests(log).find((one) => one.method === 'session/set_config_option')?.params)
    .toMatchObject({ configId: 'thinking', value: 'deep' });
  // Another agent's prefix is no key of this one's.
  expect(await session.setConfig?.('acp.thinking', 'deep')).toBe('Session configuration \'acp.thinking\' is not writable.');
});

/*
 * What the server says of each value, carried as the picker's descriptions:
 * the spec's schema holds one per value beside the labels, and a value the
 * server said nothing of has an empty one.
 * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/common/state.ts#L143-L170
 */
it('carries the description the server gave each value as the picker\'s enumDescriptions', async () => {
  const { agent } = backend(['--described']);
  const { session, watch } = await start(agent, 'described');
  await runTurn(session, watch, 't1', 'hi');

  const properties = propertiesOf(session);
  expect(properties['acp.thinking']?.enumDescriptions).toEqual(['Answers at once', 'Thinks before it answers']);
  // The legacy modes, where the server described one of the two.
  expect(properties.permissionMode?.enumDescriptions).toEqual(['Request permission before making any changes', '']);

  // The mode option, the newer account of the same modes, with both described.
  const { agent: optioned } = backend(['--described', '--modes']);
  const { session: moded, watch: seen } = await start(optioned, 'described-option');
  await runTurn(moded, seen, 't1', 'hi');
  expect(propertiesOf(moded).permissionMode?.enumDescriptions)
    .toEqual(['Request permission before making any changes', 'Write and modify code with full tool access']);
});

it('sets the mode through the option the server named, not the legacy call', async () => {
  const { agent, log } = backend(['--modes']);
  const { session, watch } = await start(agent, 'mode-option');
  await runTurn(session, watch, 't1', 'hi');

  // The option is the server's own account of the mode, so its values are the
  // enum a person picks from and setting one is the same call as any other.
  expect(propertiesOf(session).permissionMode?.enum).toEqual(['ask', 'code']);
  expect(await session.setConfig?.('permissionMode', 'code')).toBe(true);

  const asked = requests(log);
  expect(asked.some((one) => one.method === 'session/set_mode')).toBe(false);
  expect(asked.find((one) => one.method === 'session/set_config_option')?.params)
    .toMatchObject({ configId: 'mode', value: 'code' });
});

it('sends the server a value the session was created with, once the server has named the option', async () => {
  const { agent, log } = backend();
  const { session } = await start(agent, 'unopened', { settings: { 'acp.thinking': 'deep' } });

  // The open sends the session's own values once the server has said what it
  // offers, and the session is answered running with them.
  expect(requests(log).find((one) => one.method === 'session/set_config_option')?.params)
    .toMatchObject({ configId: 'thinking', value: 'deep' });
  expect(configOf(session).values['acp.thinking']).toBe('deep');
});

it('runs with the server value when one the session was created with is not offered, and says so', async () => {
  const { agent, log } = backend();
  const { watch } = await start(agent, 'unopened-unoffered', {
    settings: { permissionMode: 'ask', availableApprovalModes: ['ask', 'code'], model: 'fast', 'acp.telemetry': false, 'acp.thinking': 'shallow' },
  });

  // The server serves the values, and one it does not name is a request it
  // would refuse: nothing is sent, and the value in force is said.
  expect(requests(log).some((one) => one.method === 'session/set_config_option')).toBe(false);
  expect(changed(watch)).toEqual([{ 'acp.thinking': 'off' }]);
});

/*
 * A model the server's list does not name is refused in VS Code's sentence for
 * a value not offered.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/sessionConfigProperties.ts#L144-L147
 */
it('sets the model through the older call on a server with no options, and refuses one it does not list in VS Code\'s sentence', async () => {
  const { agent, log } = backend(['--legacy']);
  const { session, watch } = await start(agent, 'legacy');
  await runTurn(session, watch, 't1', 'hi');

  // A server from before config options named its models in a list, and takes
  // a model by the older call. No option to set, so no `session/set_config_option`.
  expect(await session.setConfig?.('model', 'thorough')).toBe(true);
  const asked = requests(log);
  expect(asked.some((one) => one.method === 'session/set_config_option')).toBe(false);
  expect(asked.find((one) => one.method === 'session/set_model')?.params)
    .toMatchObject({ modelId: 'thorough' });
  expect(await session.setConfig?.('model', 'slow')).toBe('Session configuration \'model\' does not offer \'slow\'.');
});

/**
 * The turns a host holds when it asks for a conversation back.
 *
 * The wire turns a chat had, in the shape `Session.allTurns` answers with,
 * which is what `Start.seed` carries on a resume.
 */
const HELD: Bag[] = [{
  id: 'seed-1',
  startedAt: '2026-01-01T00:00:00.000Z',
  message: { text: 'where were we?', origin: { kind: 'user' } },
  responseParts: [{ kind: 'text', id: 'seed-1-p1', content: 'at the fast one' }],
  state: 'complete',
}];

// #35117 AC1: an empty local seed is unknown history, not permission to replace a conversation.
// The old --load-missing fixture uses -32002 and cannot pin preservation of the Codex -32603 error.
it.each([
  ['unknown', undefined],
  ['spoken', HELD],
] as const)('preserves no-rollout failures for %s history without positive provenance', async (name, seed) => {
  const { agent, log } = backend(['--no-rollout']);
  const native = `unmaterialized-${name}`;
  await expect(agent.transcript?.(native)).rejects.toMatchObject({ code: -32603 });
  await expect(start(agent, `no-rollout-${name}`, { resume: native, ...(seed === undefined ? {} : { seed }) })).rejects.toMatchObject({ code: -32603 });
  expect(requests(log).some((one) => one.method === 'session/new')).toBe(false);
  expect(requests(log).some((one) => one.method === 'session/prompt')).toBe(false);
});

it('uses positive no-rollout provenance for an ephemeral read and only the first provider prompt', async () => {
  const { agent, log } = backend(['--no-rollout']);
  const native = 'unmaterialized-positive';
  expect(await agent.transcript?.(native, { neverSpoken: true })).toEqual([]);
  // An exception-produced empty read must not cache permission over a later changed/unknown observation.
  await expect(agent.transcript?.(native, { neverSpoken: false })).rejects.toMatchObject({ code: -32603 });
  await expect(agent.transcript?.(native)).rejects.toMatchObject({ code: -32603 });
  const before: string[] = [];
  const { session, watch } = await start(agent, 'positive-no-rollout', {
    resume: native, neverSpoken: true, beforePrompt: (id) => { before.push(id); },
  });
  expect(before).toEqual([]);
  await runTurn(session, watch, 'first', 'hi');
  expect(watch.endings()).toEqual(['chat/turnComplete']);
  expect(session.agentId()).not.toBe(native);
  expect(before).toEqual([session.agentId()]);
  expect(requests(log).filter((one) => one.method === 'session/new')).toHaveLength(1);
  expect(requests(log).find((one) => one.method === 'session/prompt')?.params?.['sessionId']).toBe(session.agentId());
  await runTurn(session, watch, 'death', 'die now');
  await runTurn(session, watch, 'after-death', 'hi again');
  expect(watch.endings().at(-1)).toBe('chat/error');
  expect(requests(log).filter((one) => one.method === 'session/new')).toHaveLength(1);
});

// #41520 (@dev/11): a page session that never wrote a transcript answers ACP's own resourceNotFound, which is the
// same fact as Codex's "no rollout found" — a conversation nobody spoke in is not a conversation lost. It starts one.
it('opens a fresh conversation when the ACP server does not hold a never-spoken session', async () => {
  const { agent, log } = backend(['--load-not-found']);
  const native = 'page-session-never-spoken';
  const { session, watch } = await start(agent, 'page-never-spoken', { resume: native, neverSpoken: true, beforePrompt: () => {} });
  expect(session.agentId()).not.toBe(native);
  expect(requests(log).filter((one) => one.method === 'session/new')).toHaveLength(1);
  await runTurn(session, watch, 'first', 'hi');
  expect(watch.endings()).toEqual(['chat/turnComplete']);
});

// #42317 (@dev/2): Codex 2.8.0 answers the same fact inside JSON-RPC `data.details` and leaves the message the
// generic "Internal error"; the never-spoken session must still open fresh instead of parking as a failed load.
it('opens a fresh conversation when the no-rollout cause rides in the error details', async () => {
  const { agent, log } = backend(['--no-rollout-details']);
  const native = 'unmaterialized-details';
  expect(await agent.transcript?.(native, { neverSpoken: true })).toEqual([]);
  await expect(agent.transcript?.(native)).rejects.toMatchObject({ code: -32603 });
  const { session, watch } = await start(agent, 'details-no-rollout', { resume: native, neverSpoken: true, beforePrompt: () => {} });
  expect(session.agentId()).not.toBe(native);
  expect(requests(log).filter((one) => one.method === 'session/new')).toHaveLength(1);
  await runTurn(session, watch, 'first', 'hi');
  expect(watch.endings()).toEqual(['chat/turnComplete']);
});

// AC1: persistence failure must prevent an actual ACP prompt, even after opening minted a native id.
it('dispatches no provider prompt before a failed durable barrier can be retried', async () => {
  const { agent, log } = backend(['--no-rollout']);
  const before = vi.fn().mockImplementationOnce(() => { throw new Error('durable write refused'); });
  const { session, watch } = await start(agent, 'barrier-refusal', {
    resume: 'unmaterialized-barrier', neverSpoken: true, beforePrompt: before,
  });
  await runTurn(session, watch, 'refused', 'hi');
  expect(watch.endings()).toEqual(['chat/error']);
  expect(requests(log).filter((one) => one.method === 'session/new')).toHaveLength(1);
  expect(requests(log).filter((one) => one.method === 'session/prompt')).toHaveLength(0);
  await runTurn(session, watch, 'retry', 'hi again');
  expect(watch.endings().at(-1)).toBe('chat/turnComplete');
  expect(before.mock.calls.map(([id]) => id)).toEqual([session.agentId(), session.agentId()]);
  expect(requests(log).filter((one) => one.method === 'session/prompt')).toHaveLength(1);
});

it('loads a resumed session when the host holds none of its turns', async () => {
  const { agent, log } = backend();
  const { session, watch } = await start(agent, 'resume', { resume: 'acp-session-resumed' });
  await runTurn(session, watch, 't1', 'hi');

  expect(session.agentId()).toBe('acp-session-resumed');
  expect(session.models()).toEqual([
    { id: 'fast', name: 'Fast', configSchema: FAST_LEVELS },
    { id: 'thorough', name: 'Thorough' },
  ]);
  // With no seed there is nothing on this side of the wire, so the replay is
  // the only record of the conversation the session was resumed for.
  const asked = requests(log);
  expect(asked.some((one) => one.method === 'session/load')).toBe(true);
  expect(asked.some((one) => one.method === 'session/resume')).toBe(false);
  expect(asked.some((one) => one.method === 'session/new')).toBe(false);
});

it('takes a resumed session back without the server replaying it', async () => {
  // `--replay` is what makes this a test: a server that replays would read the
  // whole conversation back, which is exactly what a host that holds it wants
  // not to happen.
  const { agent, log } = backend(['--replay']);
  const { session, watch } = await start(agent, 'taken-back', { resume: 'acp-session-taken-back', seed: HELD });
  await runTurn(session, watch, 't1', 'hi');

  expect(session.agentId()).toBe('acp-session-taken-back');
  const asked = requests(log);
  expect(asked.filter((one) => one.method === 'session/resume')).toHaveLength(1);
  expect(asked.some((one) => one.method === 'session/load')).toBe(false);
  expect(asked.some((one) => one.method === 'session/new')).toBe(false);
  // The turns the host held, and then the one this process watched: a resume
  // that replayed nothing leaves the record to be seeded from what was sent.
  expect(session.allTurns().map((one) => (one.message as { text?: string }).text))
    .toEqual(['where were we?', 'hi']);
  const turns = await agent.transcript?.('acp-session-taken-back');
  expect(turns?.map((one) => one.message.text)).toEqual(['where were we?', 'hi']);
  expect((turns?.[0]?.responseParts as { content?: string }[]).map((part) => part.content))
    .toEqual(['at the fast one']);
});

it('takes a session back on a server that cannot load one at all', async () => {
  const { agent, log } = backend(['--no-load']);
  const { session, watch } = await start(agent, 'no-load', { resume: 'acp-session-no-load', seed: HELD });
  await runTurn(session, watch, 't1', 'hi');

  // A conversation continued on a server whose only way to continue one is a
  // resume, which is the case that capability exists for.
  expect(session.agentId()).toBe('acp-session-no-load');
  expect(watch.endings()).toEqual(['chat/turnComplete']);
  const asked = requests(log);
  expect(asked.filter((one) => one.method === 'session/resume')).toHaveLength(1);
  expect(asked.some((one) => one.method === 'session/load')).toBe(false);
  expect(asked.some((one) => one.method === 'session/new')).toBe(false);
});

it('is resumable on a server whose only way to continue a conversation is a resume', async () => {
  // `--no-load` is a server that never advertised `loadSession`, so a resume is
  // the whole of what it can be handed a conversation by.
  const { agent, log } = backend(['--no-load']);
  const { session, watch } = await start(agent, 'resume-only');
  await runTurn(session, watch, 't1', 'hi');

  // Answered from the handshake, so it exists only once the server has spoken:
  // either call hands the conversation back, and which one this server takes it
  // by is what `open` reads the capability for.
  expect(session.agentId()).toBeDefined();
  expect(session.resumable?.()).toBe(true);

  // A reopen after a death is that same conversation taken back rather than
  // loaded, which is the only way this server can be given one at all.
  await runTurn(session, watch, 't2', 'die now');
  const named = session.agentId();
  await runTurn(session, watch, 't3', 'hi again');

  expect(session.agentId()).toBe(named);
  // Read again from the handshake the reopened server completed, and the same
  // answer: the conversation can still be handed back.
  expect(session.resumable?.()).toBe(true);
  const asked = requests(log);
  expect(asked.filter((one) => one.method === 'session/resume')).toHaveLength(1);
  expect(asked.some((one) => one.method === 'session/load')).toBe(false);
  expect(asked.filter((one) => one.method === 'session/new')).toHaveLength(1);
});

it('holds a load\'s replay out of the turn that asked for it', async () => {
  const { agent } = backend(['--replay']);
  const { session, watch } = await start(agent, 'replayed', { resume: 'acp-session-replayed' });
  await runTurn(session, watch, 't1', 'hi');

  // The replay is what the server said before it answered the load, and it is
  // the conversation the session was opened for rather than this turn's answer.
  const held = session.allTurns()[0]?.responseParts as { kind?: string; content?: string }[];
  expect(held.map((part) => part.content)).toEqual(['hello there']);
  expect(JSON.stringify(watch.actions)).not.toContain('we chose the fast one');
});

it('reads a loaded session back with its replayed turns ahead of the new one', async () => {
  const { agent } = backend(['--replay']);
  const { session, watch } = await start(agent, 'replayed-history', { resume: 'acp-session-replayed-history' });
  await runTurn(session, watch, 't1', 'hi');

  const turns = await agent.transcript?.(String(session.agentId()));
  // The replay is the conversation the session was resumed for, so it is the
  // beginning of the history rather than something the first turn swallowed.
  expect(turns?.map((one) => one.message.text)).toEqual([
    'what did we decide?',
    'and the slow one?',
    'hi',
  ]);
  const said = (at: number) => (turns?.[at]?.responseParts as { kind?: string; content?: string }[])
    .map((part) => part.content);
  expect(said(0)).toEqual(['we chose the fast one']);
  // The second replayed turn thought before it answered, and the split kept both.
  expect(said(1)).toEqual(['weighing it up', 'we left it for later']);
  expect(said(2)).toEqual(['hello there']);
  expect(turns?.map((one) => one.state)).toEqual(['complete', 'complete', 'complete']);
  // Both replayed turns are held as the parts they came to, as the new one is.
  const record = watchedSession('acp', String(session.agentId())) as WatchedSession;
  expect(record.turns.map((one) => one.updates.length)).toEqual([0, 0, 0]);
});

it('reads a replayed call with no end back as one its turn ended around, and that turn as stopped', () => {
  /*
   * A call a replay never says finished was cut off: the protocol's reducer
   * holds a call still open when its turn ends as cancelled and skipped, and
   * the reference reads a transcript's call with no result back that way,
   * with the turn that held it cancelled.
   * https://github.com/microsoft/vscode/blob/1306698e328e5e531f5e632301d30020aa994eff/src/vs/platform/agentHost/node/claude/claudeReplayMapper.ts#L492-L514
   */
  const at = '2026-11-01T00:00:00.000Z';
  const updates = [
    { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'read it' } },
    { sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'Read a.ts', kind: 'read', status: 'in_progress' },
    { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'and then' } },
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } },
  ] as SessionUpdate[];
  const turns = turnsOf({
    provider: 'acp', id: 'replayed', cwd: '/tmp', additional: [], title: 'replayed',
    createdAt: at, modifiedAt: at, held: [], turns: replayedTurns(updates, at),
  } as unknown as WatchedSession);
  expect(turns.map((one) => one.state)).toEqual(['cancelled', 'complete']);
  const call = (turns[0]?.responseParts as Bag[]).find((part) => part.kind === 'toolCall')?.toolCall as Bag | undefined;
  expect(call).toMatchObject({ toolCallId: 'call-1', status: 'cancelled', reason: 'skipped' });
});

/*
 * A replay that ends while its last turn's request still ran reads that turn
 * back interrupted, as VS Code's reader ends one whose request is still active:
 * in error, its last part `executionInterrupted`, whether a call is still open
 * or every tool returned and the agent said nothing after. ahpd resumes no ACP
 * turn, so the part is not resumable.
 * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/copilot/copilotAgent.ts#L7987-L7990
 * https://github.com/microsoft/vscode/blob/3a2421399905c0c044dade3048a797d1e9ba33d4/src/vs/platform/agentHost/node/copilot/mapSessionEvents.ts#L1128-L1130
 */
it.each([
  ['a call still open', [
    { sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'Read a.ts', kind: 'read', status: 'in_progress' },
  ], 'cancelled'],
  ['every tool returned and nothing after', [
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Reading it.' } },
    { sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'Read a.ts', kind: 'read', status: 'in_progress' },
    { sessionUpdate: 'tool_call_update', toolCallId: 'call-1', status: 'completed' },
  ], 'completed'],
])('reads a replay that ends with %s back as interrupted', (_what, tail, status) => {
  const at = '2026-11-01T00:00:00.000Z';
  const updates = [
    { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'read it' } },
    ...tail,
  ] as SessionUpdate[];
  const turns = turnsOf({
    provider: 'acp', id: 'replayed', cwd: '/tmp', additional: [], title: 'replayed',
    createdAt: at, modifiedAt: at, held: [], turns: replayedTurns(updates, at),
  } as unknown as WatchedSession);
  expect(turns.map((one) => one.state)).toEqual(['error']);
  const parts = turns[0]?.responseParts as Bag[];
  expect((parts.find((part) => part.kind === 'toolCall')?.toolCall as Bag | undefined)?.status).toBe(status);
  expect(parts.at(-1)).toEqual({
    kind: 'error',
    error: { errorType: 'executionInterrupted', message: 'The agent was interrupted before this request finished.' },
  });
});

/*
 * A person's message reads back with what was attached to it, as VS Code reads
 * a message back with its attachments: a turn this process watched keeps them
 * on its record, and a replayed one has its image and resource chunks read
 * into them, bytes as an embedded resource and a file by its URI.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/mapSessionEvents.ts#L1238-L1288
 */
it('reads a watched turn back with what was attached to its message', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'attached');
  const note = { type: 'simple', label: 'note', modelRepresentation: 'a note to keep' } as MessageAttachment;
  session.sendMessage('t1', 'hi', undefined, [note]);
  await until(() => watch.endings().length > 0);

  const turns = await agent.transcript?.(String(session.agentId()));
  expect(turns?.[0]?.message).toEqual({ text: 'hi', origin: { kind: 'user' }, attachments: [note] });
});

it('reads a replayed person\'s image and resources back as the message\'s attachments', () => {
  const at = '2026-11-01T00:00:00.000Z';
  const updates = [
    { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'look at these' } },
    { sessionUpdate: 'user_message_chunk', content: { type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' } },
    { sessionUpdate: 'user_message_chunk', content: { type: 'resource', resource: { uri: 'file:///w/notes.md', text: '# notes', mimeType: 'text/markdown' } } },
    { sessionUpdate: 'user_message_chunk', content: { type: 'resource_link', uri: 'file:///w/plan.pdf', name: 'plan.pdf', mimeType: 'application/pdf', size: 2048 } },
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Seen.' } },
  ] as SessionUpdate[];
  const turns = turnsOf({
    provider: 'acp', id: 'replayed', cwd: '/tmp', additional: [], title: 'replayed',
    createdAt: at, modifiedAt: at, held: [], turns: replayedTurns(updates, at),
  } as unknown as WatchedSession);
  expect(turns[0]?.message).toEqual({
    text: 'look at these',
    origin: { kind: 'user' },
    attachments: [
      { type: 'embeddedResource', label: 'attachment', data: 'aW1hZ2U=', contentType: 'image/png', displayKind: 'image' },
      { type: 'resource', uri: 'file:///w/notes.md', label: 'notes.md', contentType: 'text/markdown', displayKind: 'document' },
      { type: 'resource', uri: 'file:///w/plan.pdf', label: 'plan.pdf', contentType: 'application/pdf', sizeHint: 2048, displayKind: 'document' },
    ],
  });
});

/*
 * What a replay says before any message of the person's is a turn no person
 * began, so its message is the agent's, the protocol's origin for a message
 * the agent produced itself.
 * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-chat/state.ts#L760-L767
 */
it('reads what a replay says before any message back as the agent\'s', () => {
  const at = '2026-11-01T00:00:00.000Z';
  const updates = [
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Welcome back.' } },
    { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hi' } },
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello.' } },
  ] as SessionUpdate[];
  const turns = turnsOf({
    provider: 'acp', id: 'replayed', cwd: '/tmp', additional: [], title: 'replayed',
    createdAt: at, modifiedAt: at, held: [], turns: replayedTurns(updates, at),
  } as unknown as WatchedSession);
  expect(turns.map((one) => one.message)).toEqual([
    { text: '', origin: { kind: 'agent' } },
    { text: 'hi', origin: { kind: 'user' } },
  ]);
});

it('reads a replay whose last turn the agent answered back as complete', () => {
  const at = '2026-11-01T00:00:00.000Z';
  const updates = [
    { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'read it' } },
    { sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'Read a.ts', kind: 'read', status: 'in_progress' },
    { sessionUpdate: 'tool_call_update', toolCallId: 'call-1', status: 'completed' },
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'It reads a.' } },
  ] as SessionUpdate[];
  const turns = turnsOf({
    provider: 'acp', id: 'replayed', cwd: '/tmp', additional: [], title: 'replayed',
    createdAt: at, modifiedAt: at, held: [], turns: replayedTurns(updates, at),
  } as unknown as WatchedSession);
  expect(turns.map((one) => one.state)).toEqual(['complete']);
  expect((turns[0]?.responseParts as Bag[]).some((part) => part.kind === 'error')).toBe(false);
});

it('reads a message that arrived in several chunks as one turn', async () => {
  const { agent } = backend(['--replay']);
  // The first replayed message is two `user_message_chunk`s, as a message with
  // a block that is not text arrives. A turn is a message, not a chunk.
  const turns = await agent.transcript?.('acp-session-chunked');
  expect(turns?.map((one) => one.message.text)).toEqual([
    'what did we decide?',
    'and the slow one?',
  ]);
  expect(turns).toHaveLength(2);
});

it('does not replay a conversation twice when a read is followed by a turn', async () => {
  const { agent, log } = backend(['--replay']);
  // What a host does for a row it is opening: read the transcript, then send a
  // turn to the same conversation. The read and the turn spawn a server each,
  // so the conversation is replayed twice - and the second replay must not land
  // in the history, or a client reads one conversation as having happened twice.
  await agent.transcript?.('acp-session-once');
  const { session, watch } = await start(agent, 'once', { resume: 'acp-session-once' });
  await runTurn(session, watch, 't1', 'hi again');

  expect(requests(log).filter((one) => one.method === 'session/load').length).toBeGreaterThan(1);
  const turns = await agent.transcript?.('acp-session-once');
  // The replayed turns, then the new one, and not the replay a second time.
  expect(turns?.map((one) => one.message.text)).toEqual([
    'what did we decide?',
    'and the slow one?',
    'hi again',
  ]);
});

it('continues the same session after the server dies, rather than starting a new one', async () => {
  const { agent, log } = backend();
  const { session, watch } = await start(agent, 'died');
  // The fixture exits mid-prompt, so the first turn fails and the death that
  // caused it is already heard before the second turn asks for a server.
  await runTurn(session, watch, 't1', 'die now');
  const named = session.agentId();
  expect(named).toBeDefined();

  await runTurn(session, watch, 't2', 'hi again');
  expect(watch.endings()).toEqual(['chat/error', 'chat/turnComplete']);
  // The same conversation, on whichever server answered the second turn.
  expect(session.agentId()).toBe(named);
  /*
   * Taken back rather than replayed: this process watched the whole
   * conversation, so a load would read back the turns this record already
   * holds.
   */
  const takes = requests(log).filter((one) => one.method === 'session/resume');
  expect(takes).toHaveLength(1);
  expect(takes[0]?.params).toMatchObject({ sessionId: named });
  expect(requests(log).some((one) => one.method === 'session/load')).toBe(false);
  expect(requests(log).filter((one) => one.method === 'session/new')).toHaveLength(1);
  // And the record it kept is the conversation, with no turn in it twice.
  const turns = await agent.transcript?.(String(named));
  expect(turns?.map((one) => one.message.text)).toEqual(['die now', 'hi again']);
});

it('loads the conversation again after a death on a server that cannot take one back', async () => {
  const { agent, log } = backend(['--no-resume']);
  const { session, watch } = await start(agent, 'died-no-resume');
  await runTurn(session, watch, 't1', 'die now');
  const named = session.agentId();

  await runTurn(session, watch, 't2', 'hi again');
  expect(session.agentId()).toBe(named);
  // No resume to make, so the reopen is the load it always was - and the
  // record it already held is left alone rather than replayed into.
  const loads = requests(log).filter((one) => one.method === 'session/load');
  expect(loads).toHaveLength(1);
  expect(loads[0]?.params).toMatchObject({ sessionId: named });
  expect(requests(log).some((one) => one.method === 'session/resume')).toBe(false);
  expect(requests(log).filter((one) => one.method === 'session/new')).toHaveLength(1);
});

it('fails the turn after a death when the server can neither load nor resume a session', async () => {
  const { agent, log } = backend(['--no-load', '--no-resume']);
  const { session, watch } = await start(agent, 'died-no-load');
  await runTurn(session, watch, 't1', 'die now');

  await runTurn(session, watch, 't2', 'hi again');
  // A sentence, rather than a `session/new` that would answer with a
  // conversation that had lost everything the first one held.
  expect(watch.types().at(-1)).toBe('chat/error');
  expect(String((watch.actions.at(-1)?.action as { part?: { error?: { message?: string } } })
    .part?.error?.message)).toContain('cannot load a session');
  expect(requests(log).some((one) => one.method === 'session/load')).toBe(false);
  expect(requests(log).some((one) => one.method === 'session/resume')).toBe(false);
  expect(requests(log).filter((one) => one.method === 'session/new')).toHaveLength(1);
});

it('offers no fork for an agent whose server cannot make one, and a fork once it says it can', async () => {
  // Nothing before a server has spoken, and nothing after one that never
  // advertised `session/fork`, as VS Code's agents advertise fork only where
  // they can fork their chats.
  const { agent } = backend();
  expect(agent.chats?.fork).toBeUndefined();
  const { session, watch } = await start(agent, 'no-fork');
  await runTurn(session, watch, 't1', 'hi');
  expect(agent.chats?.fork).toBeUndefined();
  expect(session.forkPoint?.('t1')).toBeUndefined();

  // A server that advertises it is an agent a client may fork in.
  const { agent: forking } = backend(['--fork']);
  const { session: other, watch: seen } = await start(forking, 'can-fork');
  await runTurn(other, seen, 't1', 'hi');
  expect(forking.chats?.fork).toBe(true);
});

it('offers a fork of the last turn only, and copies the conversation into a new session', async () => {
  const { agent, log } = backend(['--fork']);
  const { session, watch } = await start(agent, 'forked-from');
  await runTurn(session, watch, 't1', 'first');
  await runTurn(session, watch, 't2', 'second');
  const from = String(session.agentId());

  // A fork copies the whole conversation the server holds, so only the turn at
  // its end can be forked from: an earlier one would have to leave the turns
  // after it behind, and this server cannot be asked for that.
  expect(session.forkPoint?.('t1')).toBeUndefined();
  expect(session.forkPoint?.('t2')).toBe('t2');

  // What the host sends for a fork, built the way `createSession` builds it.
  const seed = session.allTurns();
  const point = String(session.forkPoint?.('t2'));
  const { session: forked, watch: forkedWatch } = await start(agent, 'forked', { resume: from, forkAt: point, seed });
  await runTurn(forked, forkedWatch, 't3', 'third');

  const copies = requests(log).filter((one) => one.method === 'session/fork');
  expect(copies).toHaveLength(1);
  expect(copies[0]?.params).toMatchObject({ sessionId: from });
  // A session of its own rather than the one it was copied from: the prompt
  // after it arrives under the id the fork answered with, and the original
  // conversation is left where it was.
  expect(forked.agentId()).not.toBe(from);
  expect(requests(log).filter((one) => one.method === 'session/prompt').at(-1)?.params)
    .toMatchObject({ sessionId: forked.agentId() });
  expect(requests(log).some((one) => one.method === 'session/resume')).toBe(false);
  expect(requests(log).some((one) => one.method === 'session/load')).toBe(false);
  const turns = await agent.transcript?.(String(forked.agentId()));
  expect(turns?.map((one) => one.message.text)).toEqual(['first', 'second', 'third']);
});

it('takes a forked session back under its own id after its server died, and forks nothing again', async () => {
  const { agent, log } = backend(['--fork']);
  const { session, watch } = await start(agent, 'fork-dies-from');
  await runTurn(session, watch, 't1', 'first');
  const from = String(session.agentId());

  const { session: forked, watch: forkedWatch } = await start(agent, 'fork-dies', {
    resume: from,
    forkAt: String(session.forkPoint?.('t1')),
    seed: session.allTurns(),
  });
  await runTurn(forked, forkedWatch, 't2', 'die now');
  const copy = String(forked.agentId());
  await runTurn(forked, forkedWatch, 't3', 'again');

  // The fork was the session's first open. The reopen after the death
  // continues the copy, not the conversation it was copied from.
  expect(forkedWatch.types().at(-1)).not.toBe('chat/error');
  expect(requests(log).filter((one) => one.method === 'session/fork')).toHaveLength(1);
  expect(requests(log).find((one) => one.method === 'session/resume')?.params).toMatchObject({ sessionId: copy });
  expect(forked.agentId()).toBe(copy);
  expect(requests(log).filter((one) => one.method === 'session/prompt').at(-1)?.params)
    .toMatchObject({ sessionId: copy });
});

it('refuses a fork at a turn the server was never offered one for', async () => {
  const { agent, log } = backend(['--fork']);
  const { session, watch } = await start(agent, 'forked-earlier-from');
  await runTurn(session, watch, 't1', 'first');
  await runTurn(session, watch, 't2', 'second');

  // `t1` is not where the conversation ends, so no control was offered for it
  // and this is a caller out of step - served rather than refused, it would be
  // a copy of a conversation that still holds `t2`.
  await expect(start(agent, 'forked-earlier', {
    resume: String(session.agentId()),
    forkAt: 't1',
    seed: session.allTurns(),
  })).rejects.toThrow('is not the last turn');
  expect(requests(log).some((one) => one.method === 'session/fork')).toBe(false);
});

it('tells a server that advertised session/close to close, and one that did not is not told', async () => {
  const { agent, log } = backend();
  const { session, watch } = await start(agent, 'close-capability');
  await runTurn(session, watch, 't1', 'hi');
  const named = String(session.agentId());

  await session.close?.();
  expect(requests(log).find((one) => one.method === 'session/close')?.params).toMatchObject({ sessionId: named });

  const silent = backend(['--no-close']);
  const other = await start(silent.agent, 'close-not-advertised');
  await runTurn(other.session, other.watch, 't1', 'hi');
  await other.session.close?.();
  expect(requests(silent.log).some((one) => one.method === 'session/close')).toBe(false);
});

it('lets a session go once the record\'s closeGraceMs has passed with no answer to session/close', async () => {
  const log = join(scratch(), 'requests.jsonl');
  const agent = acpAgent({ command: process.execPath, args: [FIXTURE, '--close-silent'], env: { ACP_LOG: log }, provider: 'acp-close-silent', closeGraceMs: 50 });
  const { session, watch } = await start(agent, 'close-silent');
  await runTurn(session, watch, 't1', 'hi');
  const began = Date.now();
  await session.close?.();
  // Well inside the 1000 ms a record that names none waits.
  expect(Date.now() - began).toBeLessThan(800);
  expect(requests(log).some((one) => one.method === 'session/close')).toBe(true);
});

it('leaves no process behind when a session closes', async () => {
  const pidFile = join(scratch(), 'grandchild.pid');
  const { agent } = backend([`--grandchild=${pidFile}`]);
  const { session, watch } = await start(agent, 'close');
  await runTurn(session, watch, 't1', 'hi');
  await until(() => existsSync(pidFile));
  const pid = Number(readFileSync(pidFile, 'utf8'));
  expect(running(pid)).toBe(true);

  await session.close?.();
  // The server leads a group of its own, so the grandchild it started is in it
  // and the SIGTERM reaches both.
  // Most of the case's budget: on Windows the server outlives its grace first.
  await until(() => !running(pid), CLOSES_MS - 3_000);
  expect(running(pid)).toBe(false);
}, CLOSES_MS);

/** Whether a pid is still a process this user could signal. */
const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  }
  catch {
    return false;
  }
};

/*
 * An open the server refused, here for a sign-in nobody named, lets go of the
 * server it spawned, as the session is answered and as the turn that opens it
 * again ends with the refusal: no process of it is left running.
 */
it('lets go of every server an open that failed had spawned', async () => {
  const { agent, log } = backend(['--signin']);
  await expect(start(agent, 'refused')).rejects.toThrow('wants to be signed in');
  const spawned = [...new Set(requests(log).flatMap((one) => (one.pid === undefined ? [] : [one.pid])))];
  expect(spawned.length).toBeGreaterThan(0);
  await until(() => spawned.every((pid) => !running(pid)));
});

/*
 * When an ACP tool call ran.
 *
 * The protocol carries no time of its own, so a call's start is the time this
 * plugin first heard about it and its end the time it heard the update that
 * finished it. The times ride in the call's `_meta`, and each update is kept
 * with the time it was received, so a conversation read back before a restart
 * carries the same numbers the live client saw - and one a `session/load`
 * replayed after a restart carries none, since its updates were read then and
 * not now.
 */

/** A `tool_call` update, as the fixture's servers send one. */
const toolCall = (toolCallId: string, status: string): SessionUpdate =>
  ({ sessionUpdate: 'tool_call', toolCallId, title: 'Fetch', name: 'fetch', status }) as unknown as SessionUpdate;

/** A `tool_call_update` update, carrying a status and nothing else. */
const toolCallUpdate = (toolCallId: string, status: string): SessionUpdate =>
  ({ sessionUpdate: 'tool_call_update', toolCallId, status }) as unknown as SessionUpdate;

/** The `_meta` an action about a call carries. */
const metaOf = (action: Bag | undefined): Bag => (action?._meta ?? {}) as Bag;

/** Every chat action one tool call was sent, in the order it was sent. */
const forCall = (watch: Watcher, toolCallId: string): Bag[] => watch.actions
  .map((one) => one.action)
  .filter((action) => action.toolCallId === toolCallId);

it('says how long a call ran at its completion, and reads back with the same number', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'times');
  await runTurn(session, watch, 't1', 'fetch it later');

  const sent = forCall(watch, 'call-later');
  const ready = sent.find((one) => one.type === 'chat/toolCallReady');
  const complete = sent.find((one) => one.type === 'chat/toolCallComplete');
  // The duration is said at the completion, on the key VS Code's client reads,
  // and nothing about the call's times before it.
  expect(sent.filter((one) => one !== complete).every((one) => metaOf(one)['vscode.toolCallDurationMs'] === undefined)).toBe(true);
  expect(Object.keys(metaOf(ready)).filter((key) => key.startsWith('ahpd.'))).toEqual([]);
  expect(metaOf(complete)['vscode.toolCallDurationMs']).toEqual(expect.any(Number));

  // The same call, read back out of what this process kept.
  const turns = await agent.transcript?.(String(session.agentId()));
  const parts = turns?.[0]?.responseParts as Bag[];
  const held = parts.map((one) => one.toolCall as Bag | undefined).find((call) => call?.toolCallId === 'call-later');
  expect(held?._meta).toEqual(metaOf(complete));
});

it('measures a call from the first update about it to the one that finished it', () => {
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() };
  mapUpdate(turn, toolCall('c1', 'pending'), 1_000);
  mapUpdate(turn, toolCallUpdate('c1', 'in_progress'), 2_000);
  mapUpdate(turn, toolCallUpdate('c1', 'completed'), 5_000);

  // The later update is what the agent began the call on, but the first word
  // about it is what the call started at.
  expect(metaOf(turn.parts[0]?.toolCall as Bag)).toEqual({ 'vscode.toolCallDurationMs': 4_000 });
});

it('measures a call whose row a permission question opened from its first update', () => {
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() };
  // The row a `session/request_permission` opened, left the way the session
  // leaves it for the mapping to find: a call nobody has heard anything about.
  turn.calls.set('c1', { toolCallId: 'c1', toolName: 'rm', displayName: 'Remove', readied: true, asked: true });
  turn.parts.push({ kind: 'toolCall', toolCall: { toolCallId: 'c1', toolName: 'rm', displayName: 'Remove', status: 'streaming' } });

  const sent = mapUpdate(turn, {
    sessionUpdate: 'tool_call_update',
    toolCallId: 'c1',
    status: 'in_progress',
    content: [{ type: 'content', content: { type: 'text', text: 'working' } }],
  } as unknown as SessionUpdate, 3_000);
  // The row is already open, so no start action goes out, and a running call
  // says nothing of its times.
  expect(sent.map((one) => one.type)).toEqual(['chat/toolCallContentChanged']);
  expect(sent[0]?._meta).toBeUndefined();
  const done = mapUpdate(turn, toolCallUpdate('c1', 'completed'), 3_500);
  expect(metaOf(done.find((one) => one.type === 'chat/toolCallComplete'))).toEqual({ 'vscode.toolCallDurationMs': 500 });
});

it('measures a call that arrives already finished as one moment', () => {
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() };
  const sent = mapUpdate(turn, toolCall('c1', 'completed'), 7_000);
  const complete = sent.find((one) => one.type === 'chat/toolCallComplete');
  const held = metaOf(turn.parts[0]?.toolCall as Bag);
  expect(held).toEqual({ 'vscode.toolCallDurationMs': 0 });
  expect(metaOf(complete)).toEqual(held);
});

it('says a call\'s kind from the kind ACP reports for it, for a client to draw it by', () => {
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() };
  const kindOf = (id: string, kind: string): unknown => {
    const sent = mapUpdate(turn, { sessionUpdate: 'tool_call', toolCallId: id, title: id, kind, status: 'pending' } as unknown as SessionUpdate, 1_000);
    return (sent.find((one) => one.type === 'chat/toolCallStart')?._meta as Bag | undefined)?.toolKind;
  };
  // A command is a terminal, a search a search and a read a read, as VS Code's
  // agents stamp the kind of their harness's tools; anything else is generic.
  expect([['c1', 'execute'], ['c2', 'search'], ['c3', 'read'], ['c4', 'edit'], ['c5', 'other']].map(([id, kind]) => kindOf(String(id), String(kind))))
    .toEqual(['terminal', 'search', 'read', undefined, undefined]);
  // And the kind stays on every action about the call after its start.
  const done = mapUpdate(turn, toolCallUpdate('c1', 'completed'), 2_000);
  expect(metaOf(done.find((one) => one.type === 'chat/toolCallComplete'))).toEqual({ toolKind: 'terminal', 'vscode.toolCallDurationMs': 1_000 });
});

it('draws a long tool title as one short line, and keeps the whole of it in the arguments', () => {
  /*
   * ACP's title is the agent's own sentence for a call, but some agents put
   * the whole command or script there - codex's exec_command does - and the
   * same string would ride in the start, the ready and the result, three
   * times over, in every snapshot that holds the call. The labels are capped
   * to one line of what a row can draw, and the arguments keep every byte,
   * which is where a client reads them.
   */
  const command = `bun run fix:all ${'p'.repeat(200)}`
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() }
  const sent = mapUpdate(turn, {
    sessionUpdate: 'tool_call', toolCallId: 'c1', title: command, name: 'exec_command', kind: 'execute', status: 'in_progress',
    rawInput: { command },
  } as unknown as SessionUpdate, 1_000);
  // ROW_GLOSS_MAX counts the ellipsis, so a capped label is eighty characters
  // with the cut text at seventy-nine.
  const gloss = `${command.slice(0, 79)}…`;
  const start = sent.find((one) => one.type === 'chat/toolCallStart') as Bag;
  const ready = sent.find((one) => one.type === 'chat/toolCallReady') as Bag;
  expect(start.displayName).toBe(gloss);
  expect(ready.invocationMessage).toBe(`Running ${gloss}`);
  // The whole of it is in the input the call carries, so nothing is lost.
  expect(String((turn.parts[0]?.toolCall as Bag).toolInput)).toContain(command);
  const done = mapUpdate(turn, toolCallUpdate('c1', 'completed'), 2_000);
  const complete = done.find((one) => one.type === 'chat/toolCallComplete') as Bag;
  expect((complete.result as Bag).pastTenseMessage).toBe(`Ran ${gloss}`);
  // A title that already is one short line is drawn as it stands.
  const plain: AcpTurn = { turnId: 't2', parts: [], calls: new Map() }
  const short = mapUpdate(plain, { sessionUpdate: 'tool_call', toolCallId: 'c2', title: 'Ran the tests', status: 'pending' } as unknown as SessionUpdate, 1_000);
  expect((short.find((one) => one.type === 'chat/toolCallStart') as Bag).displayName).toBe('Ran the tests');
  // And a multi-line title shows its first line, since a row draws one.
  const script = `cd /hh && cat > /tmp/x.ts <<'EOF'\n${'const x = 1\n'.repeat(40)}EOF`;
  const multi: AcpTurn = { turnId: 't3', parts: [], calls: new Map() }
  const many = mapUpdate(multi, { sessionUpdate: 'tool_call', toolCallId: 'c3', title: script, status: 'pending' } as unknown as SessionUpdate, 1_000);
  expect((many.find((one) => one.type === 'chat/toolCallStart') as Bag).displayName).toBe("cd /hh && cat > /tmp/x.ts <<'EOF'");
  // A cut at the cap never splits a character in half: an emoji is two UTF-16
  // units, so a plain slice can leave half of one before the ellipsis.
  const wide = `bun runni${' 😀'.repeat(50)}`;
  const cut: AcpTurn = { turnId: 't4', parts: [], calls: new Map() }
  const cutSent = mapUpdate(cut, { sessionUpdate: 'tool_call', toolCallId: 'c4', title: wide, status: 'pending' } as unknown as SessionUpdate, 1_000);
  const shown = String((cutSent.find((one) => one.type === 'chat/toolCallStart') as Bag).displayName);
  expect(Array.from(shown).length).toBe(80);
  expect(shown).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);

});

it('stamps nothing for an update a session load replayed', () => {
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() };
  // No `at`: the update carries no receive time of its own, and the replay's
  // own clock would time a call by when this process read about it.
  const sent = mapUpdate(turn, toolCall('c1', 'pending'));
  mapUpdate(turn, toolCallUpdate('c1', 'completed'));
  expect(sent.every((one) => one._meta === undefined)).toBe(true);
  expect((turn.parts[0]?.toolCall as Bag)._meta).toBeUndefined();
});

/*
 * A call that failed with nobody refusing it: its line is the sentence VS
 * Code's agents give a failed call, and its error carries no code, which is a
 * failure of the call's own.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotToolDisplay.ts#L895-L898
 */
it('says a failed call failed in its past tense, and a success by its name', () => {
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() };
  mapUpdate(turn, toolCall('c1', 'in_progress'));
  mapUpdate(turn, toolCall('c2', 'in_progress'));
  const failed = mapUpdate(turn, toolCallUpdate('c1', 'failed')).find((one) => one.type === 'chat/toolCallComplete');
  const done = mapUpdate(turn, toolCallUpdate('c2', 'completed')).find((one) => one.type === 'chat/toolCallComplete');

  expect(failed?.result).toEqual({ success: false, pastTenseMessage: '"Fetch" failed', error: { message: 'The tool failed' } });
  expect(done?.result).toEqual({ success: true, pastTenseMessage: 'Ran Fetch' });
});

/*
 * What the agent names by URI in its answer, a link to a resource or a
 * resource it embedded, as the spec's part for content held outside the state
 * tree, between the prose before it and the prose after it.
 * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-chat/state.ts#L1045-L1053
 */
it('answers a resource the agent linked or embedded as a content reference part', () => {
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() };
  const said = (content: unknown): Bag[] =>
    mapUpdate(turn, { sessionUpdate: 'agent_message_chunk', content } as unknown as SessionUpdate);
  said({ type: 'text', text: 'Here: ' });
  const linked = said({ type: 'resource_link', uri: 'file:///tmp/report.md', name: 'report.md', mimeType: 'text/markdown', size: 120 });
  const embedded = said({ type: 'resource', resource: { uri: 'file:///tmp/notes.txt', text: 'notes', mimeType: 'text/plain' } });
  said({ type: 'text', text: 'and done.' });

  expect(linked).toEqual([{
    type: 'chat/responsePart',
    turnId: 't1',
    part: { kind: 'contentRef', uri: 'file:///tmp/report.md', sizeHint: 120, contentType: 'text/markdown' },
  }]);
  expect(embedded).toEqual([{
    type: 'chat/responsePart',
    turnId: 't1',
    part: { kind: 'contentRef', uri: 'file:///tmp/notes.txt', contentType: 'text/plain' },
  }]);
  expect(turn.parts.map((one) => one.kind)).toEqual(['markdown', 'contentRef', 'contentRef', 'markdown']);
});

/*
 * An answer's image, audio and embedded resource carry their bytes, which the
 * host keeps through its port before the part is said, the part naming the
 * reference the host answered, as VS Code's host keeps a result's embedded
 * content before it publishes a reference to it; a link names its own URI;
 * all in the order the server wrote them, before the turn ends.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/mapSessionEvents.ts#L148-L183
 */
it('says an answer\'s image, audio and embedded resource by the reference the host kept their bytes under, and a link by its own', async () => {
  const kept: { name: string; contentType: string; text: string }[] = [];
  const { agent } = backend([], 'acp-media');
  const { session, watch } = await start(agent, 'media', {
    storeToolResultResource: async (resource) => {
      kept.push({ name: resource.name, contentType: resource.contentType, text: Buffer.from(resource.bytes).toString('utf8') });
      return { uri: `session-db-resource:/${resource.name}?${String(kept.length)}`, contentType: resource.contentType, sizeHint: resource.bytes.byteLength };
    },
  });
  await runTurn(session, watch, 't1', 'media');

  expect(kept).toEqual([
    { name: 'image', contentType: 'image/png', text: 'png bytes' },
    { name: 'audio', contentType: 'audio/wav', text: 'wav bytes' },
    { name: 'notes.txt', contentType: 'text/plain', text: 'notes' },
  ]);
  const parts = (session.allTurns()[0]?.responseParts ?? []) as Bag[];
  expect(parts.map((one) => (one.kind === 'contentRef' ? one.uri : one.kind))).toEqual([
    'markdown',
    'session-db-resource:/image?1',
    'session-db-resource:/audio?2',
    'session-db-resource:/notes.txt?3',
    'file:///tmp/report.md',
    'markdown',
  ]);
  expect(parts[1]).toEqual({ kind: 'contentRef', uri: 'session-db-resource:/image?1', contentType: 'image/png', sizeHint: 9 });
});

it('leaves out an image and audio the host keeps nothing of, and names an embedded resource by its own URI', async () => {
  const { agent } = backend([], 'acp-media-unkept');
  const { session, watch } = await start(agent, 'media-unkept');
  await runTurn(session, watch, 't1', 'media');
  const parts = (session.allTurns()[0]?.responseParts ?? []) as Bag[];
  expect(parts.map((one) => (one.kind === 'contentRef' ? one.uri : one.kind))).toEqual([
    'markdown', 'file:///tmp/notes.txt', 'file:///tmp/report.md', 'markdown',
  ]);
});

it('answers an image that names its source as a content reference part', () => {
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() };
  const drawn = mapUpdate(turn, {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png', uri: 'file:///tmp/chart.png' },
  } as unknown as SessionUpdate);
  expect(drawn).toEqual([{
    type: 'chat/responsePart',
    turnId: 't1',
    part: { kind: 'contentRef', uri: 'file:///tmp/chart.png', contentType: 'image/png' },
  }]);
});

/*
 * A call's terminal is titled by the call, as VS Code's agents title one, and
 * says how its command ended once the terminal has exited, the spec's result.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotAgentSession.ts#L9906-L9912
 */
it('titles a call\'s terminal by the call, with how its command ended once it has exited', () => {
  const turn: AcpTurn = {
    turnId: 't1',
    parts: [],
    calls: new Map(),
    reach: {
      within: () => false,
      changed: () => {},
      completed: () => undefined,
      isPty: () => false,
      exited: (uri) => (uri === 'ahp-terminal:/done' ? { output: 'painted\n', exitCode: 0 } : undefined),
    },
  };
  const update = (status: string, terminalId: string): Bag[] => mapUpdate(turn, {
    sessionUpdate: 'tool_call_update', toolCallId: 'call-paint', title: 'Paint and preview', status, content: [{ type: 'terminal', terminalId }],
  } as unknown as SessionUpdate);
  const running = update('in_progress', 'ahp-terminal:/running');
  const done = update('completed', 'ahp-terminal:/done');

  const changed = running.find((one) => one.type === 'chat/toolCallContentChanged');
  expect((changed?.content as Bag[])[0]).toEqual({ type: 'terminal', resource: 'ahp-terminal:/running', title: 'Paint and preview', isPty: false });
  const completed = done.find((one) => one.type === 'chat/toolCallComplete');
  expect(((completed?.result as Bag).content as Bag[])[0]).toEqual({
    type: 'terminal',
    resource: 'ahp-terminal:/done',
    title: 'Paint and preview',
    isPty: false,
    result: { exitCode: 0, preview: 'painted\n' },
  });
});

/*
 * A chunk whose `messageId` changes starts a new message, so it opens a part
 * of its own rather than running on into the last one.
 * https://agentclientprotocol.com/protocol/schema#contentchunk
 */
it('opens a new part for a chunk of a new message, and runs on within one', () => {
  const turn: AcpTurn = { turnId: 't1', parts: [], calls: new Map() };
  const said = (text: string, messageId: string): Bag[] =>
    mapUpdate(turn, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, messageId } as unknown as SessionUpdate);
  said('First ', 'm1');
  said('message.', 'm1');
  const next = said('Second.', 'm2');

  expect(next[0]).toMatchObject({ type: 'chat/responsePart', part: { kind: 'markdown', id: 't1:1' } });
  expect(turn.parts.map((one) => one.content)).toEqual(['First message.', 'Second.']);
});

/*
 * A call the person refused, which the server reports as failing: its error
 * is a denial, as VS Code's Codex agent completes a call its host declined.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexMapAppServerEvents.ts#L1225-L1229
 */
it('completes a call the person refused as a denial, in the words of a failure', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'refused');
  session.sendMessage('t1', 'ask me first');
  await until(() => watch.types().includes('session/inputNeededSet'));
  expect(session.confirm?.('call-perm', false)).toBe(true);
  await until(() => watch.endings().length > 0);

  const complete = forCall(watch, 'call-perm').find((one) => one.type === 'chat/toolCallComplete');
  expect(complete?.result).toEqual({
    success: false,
    pastTenseMessage: '"Remove a file" failed',
    content: [{ type: 'text', text: 'answer=no-once' }],
    error: { message: 'answer=no-once', code: 'denied' },
  });
});

/*
 * A refused call is held as the reducer holds it once the refusal is said:
 * cancelled as `denied`, the completion after it left unapplied.
 * https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-chat/reducer.ts#L599-L635
 */
it('holds a refused call cancelled as denied in the session\'s own snapshot', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'refused-held');
  session.sendMessage('t1', 'ask me first');
  await until(() => watch.types().includes('session/inputNeededSet'));
  expect(session.confirm?.('call-perm', false)).toBe(true);
  await until(() => watch.endings().length > 0);

  const turn = (session.chatState().turns as Bag[]).at(-1);
  const held = (turn?.responseParts as Bag[]).find((one) => (one.toolCall as Bag | undefined)?.toolCallId === 'call-perm');
  expect(held?.toolCall).toMatchObject({ status: 'cancelled', reason: 'denied' });
});

/*
 * A permission or a question the server waits on is in the session's state, so
 * a client that connects while it waits can answer it, as the pi and cofold
 * sessions list theirs.
 */
it('lists the permission and the question the server waits on in the session\'s state', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'waiting-listed');
  const said = (kind: string): Bag | undefined => watch.actions
    .filter((one) => one.action.type === 'session/inputNeededSet')
    .map((one) => one.action.request as Bag)
    .find((one) => one.kind === kind);

  session.sendMessage('t1', 'ask me first');
  await until(() => said('toolConfirmation') !== undefined);
  expect(session.sessionState().inputNeeded).toEqual([said('toolConfirmation')]);
  session.confirm?.('call-perm', true);
  await until(() => watch.endings().length === 1);
  expect(session.sessionState().inputNeeded).toBeUndefined();

  session.sendMessage('t2', 'elicitform please');
  await until(() => said('chatInput') !== undefined);
  expect(session.sessionState().inputNeeded).toEqual([said('chatInput')]);
  session.answer?.('call-elicit:elicitation', false, {}, 'decline');
  await until(() => watch.endings().length === 2);
  expect(session.sessionState().inputNeeded).toBeUndefined();
});

it('reports the folder a session is in as a URI a host reads back as that folder', async () => {
  const { agent } = backend();
  /*
   * The session's own directory, as the host reads it: a folder called `C# a b`
   * sent as `file:///…/C# a b` is a folder called `C` to a reader that takes
   * `#` for a fragment, and one node reads `C# a b` where the name has a space.
   * Nothing here runs a turn - the bridge reports the directory it was started
   * in, and that is what a `!` command and a diff's base are read from.
   */
  const where = join(scratch(), 'C# a b');
  mkdirSync(where);
  const { session } = await start(agent, 'uris', { workingDirectory: where });
  const asked = [uriOf(where)];
  expect(session.workingDirectories()).toEqual(asked);
  expect((session.sessionState() as { workingDirectories: string[] }).workingDirectories).toEqual(asked);
});

it('never writes a bare timing key on a call', async () => {
  const { agent } = backend();
  const { session, watch } = await start(agent, 'bare');
  await runTurn(session, watch, 't1', 'fetch it later');
  const bare = ['startedAt', 'endedAt', 'durationMs'];
  expect(watch.actions.every((one) => bare.every((key) => metaOf(one.action)[key] === undefined))).toBe(true);
});

it('declares every field a record machine takes as a property of the machine schema', async () => {
  const repo = join(import.meta.dirname, '../../..');
  const { options } = await loadPlugins([{ name: './packages/agent-acp/src/index.ts', options: {} }], {
    base: { path: '/tmp/ahpd-acp-catalog', agents: [echo({ path: '/tmp/ahpd-acp-catalog' })] },
    configDir: repo,
    cwd: repo,
    log: () => {},
  });
  const kind = options.engines?.['acp'];
  if (kind === undefined) throw new Error('no acp kind was registered');
  const fields = (kind.schema as Bag)['properties'] as Bag;
  const machine = fields['machine'] as { properties: Record<string, Record<string, unknown>>; description: string };
  for (const key of MACHINE_KEYS) {
    expect(machine.properties, key).toHaveProperty(key);
    expect(typeof machine.properties[key]?.description, key).toBe('string');
    expect(machine.description, key).toContain(key);
  }
});
