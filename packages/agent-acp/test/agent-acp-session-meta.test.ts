import { WAIT_MS } from '../../../tools/wait.ts';
import { mkdtempSync, readFileSync } from 'node:fs';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import type { Agent, Bag, BoundTool, Emit, Session, Start } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { acpAgent } from '../src/index.js';
import type { AcpOptions } from '../src/types.js';

/*
 * What an ACP session says it was given.
 *
 * The server is the real scripted subprocess in `test/fixtures/acp-server.mjs`,
 * whose `--opening-meta` puts a map on every answer that opens a conversation.
 * What is checked is the session state a client reads, and the actions the
 * session emits as that state moves.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

/** Everything this file made, so each case leaves nothing behind. */
const made: string[] = [];
const started: Session[] = [];

afterEach(async () => {
  for (const session of started.splice(0)) session.close();
  for (const path of made.splice(0)) await clearFolderSoon(path);
});

/** A fresh directory under the system temp root, kept for cleanup. */
const scratch = (): string => {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-meta-'));
  made.push(path);
  return path;
};

/** The backend under test, with its own request log and the lines it said. */
function backend(flags: string[] = [], provider = 'acp', over: Partial<AcpOptions> = {}): { agent: Agent; log: string; said: string[] } {
  const log = join(scratch(), 'requests.jsonl');
  const said: string[] = [];
  return {
    agent: acpAgent({
      command: process.execPath,
      args: [FIXTURE, ...flags],
      env: { ACP_LOG: log },
      provider,
      log: (line) => { said.push(line); },
      ...over,
    }),
    log,
    said,
  };
}

type Watcher = {
  emit: Emit;
  actions: { channel: string; action: Bag }[];
};

/** A session's emitted actions, which is how a test knows something was said. */
function watcher(): Watcher {
  const actions: { channel: string; action: Bag }[] = [];
  return {
    actions,
    emit: (channel, action) => { actions.push({ channel, action }); },
  };
}

/** The start a session is handed, without the host that would normally build it. */
const opening = (id: string, over: Partial<Start> = {}): Start => ({
  uri: `ahp-session:/${id}`,
  chatUri: `ahp-chat:/${id}`,
  settings: {},
  schema: () => ({ type: 'object', properties: {} }),
  emit: () => {},
  clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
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

/** The subprocess's work finishing, up to a point; the fixture never sleeps. */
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
  const before = endings(watch).length;
  session.sendMessage(turnId, text);
  await until(() => endings(watch).length > before);
};

/** The actions that end a turn. */
const endings = (watch: Watcher): string[] => watch.actions
  .map((one) => String(one.action.type))
  .filter((type) => type === 'chat/turnComplete' || type === 'chat/turnCancelled' || type === 'chat/error');

/** The session's `_meta`, which is where what it was given is written. */
const metaOf = (session: Session): Bag | undefined => (session.sessionState() as Bag)._meta as Bag | undefined;

/** Every request the fixture was sent, in order. */
const requests = (log: string): { method?: string }[] => {
  try {
    return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
      .map((line) => JSON.parse(line) as { method?: string });
  }
  catch {
    return [];
  }
};

/** The host's own tools server, as `Start.toolsServer` opens one. */
const hostTools = { url: 'http://127.0.0.1:4242/ahp-mcp/one', token: 't-kn', setTools: () => {}, close: () => {} };

/** What a client declared for the session, as `Start.tools` carries it. */
const declaredTools = (names: string[]): BoundTool[] =>
  names.map((name) => ({ definition: { name, description: `${name}, declared by the client` } }));

it('keeps the _meta of the answer that opened the session, unchanged', async () => {
  const { agent } = backend(['--opening-meta={"example/resumed":true}'], 'acp-meta-kept');
  const { session } = await start(agent, 'kept');

  expect(metaOf(session)).toEqual({ 'example/resumed': true, 'ahpd.model': 'fast', 'ahpd/unshownUpdateCount': 0 });
});

it('replaces the map whole when the conversation is opened again, and says so', async () => {
  let flags = ['--opening-meta={"example/first":true}'];
  const log = join(scratch(), 'requests.jsonl');
  const spawn = (): AcpOptions => ({
    command: process.execPath,
    args: [FIXTURE, ...flags],
    env: { ACP_LOG: log },
    provider: 'acp-meta-replaced',
  });
  const agent = acpAgent({ ...spawn(), presetOf: spawn });
  const { session, watch } = await start(agent, 'replaced');
  expect(metaOf(session)).toEqual({ 'example/first': true, 'ahpd.model': 'fast', 'ahpd/unshownUpdateCount': 0 });

  // The record names another map, and the next turn spawns a server built from
  // it. The conversation is handed back to that server, so the map it answers
  // with is the one the session says now.
  flags = ['--opening-meta={"example/second":true}'];
  await runTurn(session, watch, 't1', 'hi');

  expect(requests(log).some((one) => one.method === 'session/resume')).toBe(true);
  expect(metaOf(session)).toEqual({ 'example/second': true, 'ahpd.model': 'fast', 'ahpd/unshownUpdateCount': 0 });
  expect(watch.actions.filter((one) => one.channel === 'session' && one.action.type === 'session/metaChanged')).toHaveLength(1);
});

it('keeps a key of the bridge\'s own over the same key the server said', async () => {
  // The server cannot know whether the host's tools were offered, so its word
  // on the key is the one that goes: the session state carries the bridge's.
  const { agent } = backend(['--opening-meta={"ahpd.hostTools":{"available":"server"}}'], 'acp-meta-own');
  const { session } = await start(agent, 'own-key', {
    toolsServer: () => ({ url: 'http://127.0.0.1:4242/ahp-mcp/one', token: 't-kn', setTools: () => {}, close: () => {} }),
  });

  expect(metaOf(session)?.['ahpd.hostTools']).toEqual({ available: true });
});

it('says the host tools are off for this agent, and names the tools that were lost', async () => {
  const { agent, said } = backend([], 'acp-meta-tools-off', { hostTools: false });
  const { session } = await start(agent, 'tools-off', {
    toolsServer: () => hostTools,
    tools: declaredTools(['one', 'two']),
  });

  expect(metaOf(session)?.['ahpd.hostTools'])
    .toEqual({ available: false, reason: 'Host tools are turned off for this agent.' });
  // One line, naming the reason and the two tools the session lost.
  expect(said).toContain('host: this agent runs with hostTools off, so this session\'s 2 declared tools were left out');
  expect(said.filter((line) => line.includes('left out'))).toHaveLength(1);
});

it('says a server that takes no HTTP server left the host tools out', async () => {
  const { agent } = backend(['--no-http-mcp'], 'acp-meta-tools-nohttp');
  const { session } = await start(agent, 'tools-nohttp', { toolsServer: () => hostTools });

  expect(metaOf(session)?.['ahpd.hostTools'])
    .toEqual({ available: false, reason: 'This ACP server takes no MCP server over HTTP.' });
});

it('says the host tools were offered', async () => {
  const { agent } = backend([], 'acp-meta-tools-yes');
  const { session } = await start(agent, 'tools-yes', { toolsServer: () => hostTools });

  expect(metaOf(session)?.['ahpd.hostTools']).toEqual({ available: true });
});

it('carries no host tools key from a host with no tools server', async () => {
  const { agent } = backend([], 'acp-meta-tools-none');
  const { session } = await start(agent, 'tools-none');

  expect(metaOf(session)?.['ahpd.hostTools']).toBeUndefined();
  expect(metaOf(session)?.['ahpd/hostTools']).toBeUndefined();
});

it('names the declared tools a host with no tools endpoint could not serve', async () => {
  const { agent, said } = backend([], 'acp-meta-tools-noendpoint');
  await start(agent, 'tools-noendpoint', { tools: declaredTools(['one']) });

  expect(said).toContain('host: this host serves no tools endpoint, so this session\'s 1 declared tool was left out');
  expect(said.filter((line) => line.includes('left out'))).toHaveLength(1);
});

it('counts an update for another ACP session id, and says the session moved', async () => {
  const { agent } = backend([], 'acp-meta-dropped-foreign');
  const { session, watch } = await start(agent, 'dropped-foreign');
  expect(metaOf(session)?.['ahpd.droppedUpdates']).toBeUndefined();

  await runTurn(session, watch, 't1', 'stray one');

  expect(metaOf(session)?.['ahpd.droppedUpdates']).toBe(1);
  expect(watch.actions.filter((one) => one.channel === 'session' && one.action.type === 'session/metaChanged')).toHaveLength(1);
});

it('adds one for an update from a server the session let go of', async () => {
  const { agent } = backend(['--says-on-close'], 'acp-meta-dropped-letgo', {
    startAnswerMs: 0,
    turnLimitMs: 300,
  });
  const { session, watch } = await start(agent, 'dropped-letgo');
  await runTurn(session, watch, 't1', 'mute');

  // The server says one more thing as it closes, after the session has let go
  // of it, and that update is counted with nothing else to show for it.
  await until(() => metaOf(session)?.['ahpd.droppedUpdates'] === 1, 5_000);
  expect(watch.actions.some((one) => one.channel === 'session' && one.action.type === 'session/metaChanged')).toBe(true);
}, 15_000);

it('carries no count for a session that dropped nothing', async () => {
  const { agent } = backend([], 'acp-meta-dropped-none');
  const { session, watch } = await start(agent, 'dropped-none');
  await runTurn(session, watch, 't1', 'hi');

  expect(metaOf(session)?.['ahpd.droppedUpdates']).toBeUndefined();
});

it('starts the count again at zero with a new server process', async () => {
  let flags: string[] = [];
  const log = join(scratch(), 'requests.jsonl');
  const spawn = (): AcpOptions => ({
    command: process.execPath,
    args: [FIXTURE, ...flags],
    env: { ACP_LOG: log },
    provider: 'acp-meta-dropped-reopen',
  });
  const agent = acpAgent({ ...spawn(), presetOf: spawn });
  const { session, watch } = await start(agent, 'dropped-reopen');
  await runTurn(session, watch, 't1', 'stray one');
  expect(metaOf(session)?.['ahpd.droppedUpdates']).toBe(1);

  // The record names another opening map, so the next turn starts another
  // server, and what the old one dropped is not this process's news.
  flags = ['--opening-meta={"example/reopened":true}'];
  await runTurn(session, watch, 't2', 'hi');

  expect(requests(log).some((one) => one.method === 'session/resume')).toBe(true);
  expect(metaOf(session)?.['ahpd.droppedUpdates']).toBeUndefined();
  expect(metaOf(session)?.['example/reopened']).toBe(true);
});
