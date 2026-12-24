import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Bag, Session, Start } from '@ahpd/sdk';
import { DEFAULT_CLIENT_TOOL_TIMEOUT_MS } from '../../sdk/src/tools/clientcalls.js';
import { posix } from '../../../tools/posix.ts';
import { acpAgent, connectAcp, watchSession } from '../src/index.js';
import { createHost } from '../../sdk/src/host.js';

/*
 * A server that never starts, and one that exits mid-prompt.
 *
 * The command in the first case is a program that does not exist, which is
 * what a configuration naming an ACP server nobody installed looks like. Each
 * case also listens on the test process itself: an `error` event nobody heard
 * or a rejection nobody caught ends a daemon and every session on it, so
 * neither is allowed to reach it.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

/** A program name no machine has on its PATH. */
const MISSING = 'ahpd-no-such-acp-server';

/** What reached the process unheard while a case ran. */
const escaped: unknown[] = [];
const heard = (why: unknown): void => { escaped.push(why); };

const started: Session[] = [];

beforeEach(() => {
  escaped.length = 0;
  process.on('uncaughtException', heard);
  process.on('unhandledRejection', heard);
});

afterEach(() => {
  for (const session of started.splice(0)) session.close();
  process.off('uncaughtException', heard);
  process.off('unhandledRejection', heard);
});

/** The subprocess's work finishing, up to a point. */
const until = async (check: () => boolean, times = 3000): Promise<void> => {
  for (let i = 0; i < times; i++) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 1); });
  }
  throw new Error(`still waiting after ${times} tries`);
};

/** Lets `times` timer ticks pass, for a check that something did not happen. */
const pause = async (times: number): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 1); });
};

/** A session of `command`, with every action it emits kept, and every line the agent logs. */
async function start(
  command: string,
  args: string[] = [],
  stderrTail?: 'sentence' | 'log',
): Promise<{ session: Session; actions: Bag[]; logged: string[] }> {
  const actions: Bag[] = [];
  const logged: string[] = [];
  const agent = acpAgent({
    command,
    args,
    provider: 'acp-failure',
    log: (line) => { logged.push(line); },
    ...(stderrTail === undefined ? {} : { stderrTail }),
  });
  const opening: Start = {
    uri: 'ahp-session:/failure',
    chatUri: 'ahp-chat:/failure',
    settings: {},
    schema: () => ({ type: 'object', properties: {} }),
    emit: (_channel, action) => { actions.push(action); },
    // The host always resolves this, and its own answer when the deployment
    // said nothing is ten minutes.
    clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
    // What this case is about is the command, and an absent trust answer is
    // untrusted - decision `a-folder-is-untrusted-until-a-client-says-
    // otherwise` - so the folder is one the host vouched for.
    trusted: () => true,
  };
  const session = await agent.create(opening);
  started.push(session);
  return { session, actions, logged };
}

/** The message on the `chat/error` that ended a turn, once one has. */
const failure = (actions: Bag[]): string | undefined => {
  const error = actions.find((action) => action.type === 'chat/error') as
    { part?: { error?: { message?: string } } } | undefined;
  return error?.part?.error?.message;
};

/** A start on this host that is trusted and says nothing, with what one case adds. */
const openingOf = (label: string, settings: Record<string, unknown> = {}): Start => ({
  uri: `ahp-session:/${label}`,
  chatUri: `ahp-chat:/${label}`,
  settings,
  schema: () => ({ type: 'object', properties: {} }),
  emit: () => {},
  clientToolTimeoutMs: DEFAULT_CLIENT_TOOL_TIMEOUT_MS,
  trusted: () => true,
});

/*
 * A session on a command this host cannot find fails at its start, with the
 * sentence the agent record's row says, and spawns nothing: the check is the
 * agent's own, so a second start fails the same way and at once.
 */
it('fails the start of a session whose command is missing, with the sentence and its install line', async () => {
  const agent = acpAgent({ command: MISSING, provider: 'acp-missing', installHint: 'npm i -g some-acp' });
  await expect(agent.create(openingOf('missing-1'))).rejects.toThrow(`${MISSING} is not installed: npm i -g some-acp`);
  await expect(agent.create(openingOf('missing-2'))).rejects.toThrow(`${MISSING} is not installed: npm i -g some-acp`);

  const bare = acpAgent({ command: MISSING, provider: 'acp-missing-bare' });
  await expect(bare.create(openingOf('missing-3')))
    .rejects.toThrow(`${MISSING} is not installed; install it, or put its directory on the PATH the daemon runs with`);
  expect(escaped).toEqual([]);
});

/*
 * A session whose own `computer` setting places it in a machine runs the
 * command there, so this host's PATH is not asked. With no computer plugin the
 * opening fails in its own words, which the first turn says; the start itself
 * is not refused.
 */
it('does not refuse a session placed in a machine for a command this host lacks', async () => {
  const agent = acpAgent({ command: MISSING, provider: 'acp-missing-placed' });
  const session = await agent.create(openingOf('placed', { computer: 'computer://box' }));
  started.push(session);
  expect(escaped).toEqual([]);
});

/*
 * What the send returns is how a host learns the server never had the
 * session: it rejects after the turn's own error. The record here names a
 * command that is there when the session starts and gone by its first turn,
 * which spawns again: the sentence names what was run and the PATH it ran
 * with.
 */
it('rejects the send of a session whose command went missing, after the turn\'s error, naming the command and its PATH', async () => {
  const actions: Bag[] = [];
  let command = process.execPath;
  const args = [FIXTURE];
  const agent = acpAgent({
    command,
    args,
    provider: 'acp-gone',
    presetOf: () => ({ command, args, provider: 'acp-gone' }),
  });
  const session = await agent.create({ ...openingOf('gone'), emit: (_channel, action) => { actions.push(action); } });
  started.push(session);
  command = MISSING;
  const sent = session.sendMessage('t1', 'hi') as Promise<void>;
  await expect(sent).rejects.toThrow(MISSING);

  expect(failure(actions)).toContain(`${MISSING} is not installed`);
  expect(failure(actions)).toContain(`${MISSING} was started with PATH ${process.env.PATH}`);
  expect(escaped).toEqual([]);
});

it('rejects the send of a session whose adapter cannot start its own backend, with what it wrote on stderr', async () => {
  const { session, actions } = await start(process.execPath, [FIXTURE, '--startup-fails']);
  const sent = session.sendMessage('t1', 'hi') as Promise<void>;
  await expect(sent).rejects.toThrow('startup failed: claude --version: Executable not found in $PATH');

  const said = failure(actions);
  expect(said).toContain(`${process.execPath} was started with PATH ${process.env.PATH}`);
  expect(said).toContain('spawn claude ENOENT');
  expect(escaped).toEqual([]);
});

// Windows has no SIGTERM to outlast: the server is ended as it is closed.
it.skipIf(process.platform === 'win32')('carries what a refused open\'s server wrote on stderr after its answer', async () => {
  const { session, actions } = await start(process.execPath, [FIXTURE, '--startup-fails', '--why-last']);
  await expect(session.sendMessage('t1', 'hi') as Promise<void>).rejects.toThrow('startup failed');

  expect(failure(actions)).toContain('spawn claude ENOENT');
  expect(escaped).toEqual([]);
});

it('keeps the PATH and the trace out of the error, where the record leaves the trace to the log', async () => {
  const { session, actions } = await start(process.execPath, [FIXTURE, '--startup-fails'], 'log');
  await expect(session.sendMessage('t1', 'hi') as Promise<void>).rejects.toThrow('startup failed');

  const said = failure(actions);
  expect(said).not.toContain('was started with PATH');
  expect(said).not.toContain('spawn claude ENOENT');
  expect(escaped).toEqual([]);
});

/*
 * A program this host lacks, through the host: the host's own create asks the
 * backend for the session, so the create itself is refused with the sentence,
 * and no session is left to read as ready.
 */
it('refuses the create of a session on a missing program, through the host, with the sentence', async () => {
  const told: string[] = [];
  const agent = acpAgent({ command: MISSING, provider: 'acp-not-installed', installHint: 'npm i -g some-acp', honoursTrust: true });
  const host = createHost({ path: process.cwd(), agents: [agent] });
  const client = host.accept({
    send: () => {},
    notify: (method, params) => {
      if (method === 'action') told.push(String((params as { action: Bag }).action.type));
    },
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  });
  try {
    await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
    await expect(client.handle({ method: 'createSession', params: { channel: 'ahp-session:/not-installed', provider: 'acp-not-installed' } }))
      .rejects.toThrow(`${MISSING} is not installed: npm i -g some-acp`);
    expect(told).not.toContain('session/ready');
    expect(escaped).toEqual([]);
  }
  finally {
    await host.close();
  }
});

/** A server that cannot start, through the host: the session is failed, not ready. */
it('fails the creation of a session on a host whose adapter cannot start its own backend', async () => {
  const told: { type: string; message: string }[] = [];
  const agent = acpAgent({ command: process.execPath, args: [FIXTURE, '--startup-fails'], provider: 'acp-failure', honoursTrust: true });
  const host = createHost({ path: process.cwd(), agents: [agent] });
  const client = host.accept({
    send: () => {},
    notify: (method, params) => {
      if (method !== 'action') return;
      const { action } = params as { action: Bag };
      const error = (action.error ?? (action.part as Bag | undefined)?.error ?? {}) as Bag;
      told.push({ type: String(action.type), message: String(error.message ?? '') });
    },
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  });
  try {
    await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] } });
    const uri = 'ahp-session:/cannot-start';
    await client.handle({ method: 'createSession', params: { channel: uri, provider: 'acp-failure' } });
    const subscribed = await client.handle({ method: 'subscribe', params: { channel: uri } }) as { snapshot: { state: { defaultChat: string } } };
    const chat = subscribed.snapshot.state.defaultChat;
    await client.handle({ method: 'subscribe', params: { channel: chat } });
    await client.handle({
      method: 'dispatchAction',
      params: { channel: chat, action: { type: 'chat/turnStarted', turnId: 't1', startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' } } } },
    });
    await until(() => told.some((one) => one.type === 'session/creationFailed'));

    expect(told.some((one) => one.type === 'session/ready')).toBe(false);
    expect(told.find((one) => one.type === 'session/creationFailed')?.message).toContain('startup failed');
    expect(escaped).toEqual([]);
  }
  finally {
    await host.close();
  }
});

it('resolves the send once the server holds the session', async () => {
  const { session, actions } = await start(process.execPath, [FIXTURE]);
  await (session.sendMessage('t1', 'hello') as Promise<void>);

  expect(failure(actions)).toBeUndefined();
  expect(escaped).toEqual([]);
});

it('rejects the handshake with a sentence naming a missing command', async () => {
  const connection = connectAcp({ command: MISSING, handlers: { update: () => {} } });
  await expect(connection.initialize()).rejects.toThrow(`${MISSING} is not installed`);
  connection.close();
  await pause(20);
  expect(escaped).toEqual([]);
});

/*
 * A backend with no kept session lists on the host, and its command may exist
 * only in a machine. One failure says nothing about the server, so the read
 * answers from the watched rows with one line, and the record does not spawn
 * and fail again at every listing until it changes.
 */
it('answers the watched rows after a listing whose command is missing, with one line', async () => {
  watchSession({ provider: 'acp-missing-list', id: 'kept', cwd: '/tmp', additional: [], title: 'Kept' });
  const lines: string[] = [];
  const agent = acpAgent({ command: MISSING, provider: 'acp-missing-list', log: (line) => { lines.push(line); } });

  await expect(agent.list?.()).resolves.toMatchObject([{ id: 'kept' }]);
  const failed = (): string[] => lines.filter((line) => line.startsWith('acp-missing-list: session/list failed:'));
  expect(failed()).toHaveLength(1);

  // The same record answers from the same rows, and tries no second time.
  await expect(agent.list?.()).resolves.toMatchObject([{ id: 'kept' }]);
  expect(failed()).toHaveLength(1);
  await pause(20);
  expect(escaped).toEqual([]);
});

it('fails the turn with the exit code when the server exits mid-prompt', async () => {
  const { session, actions } = await start(process.execPath, [FIXTURE]);
  session.sendMessage('t1', 'die now');
  await until(() => failure(actions) !== undefined);

  expect(failure(actions)).toContain('exited with code 3');
  expect(escaped).toEqual([]);
});

it('fails the turn as a failed send with what the server wrote on stderr before it died, and logs it', async () => {
  const { session, actions, logged } = await start(process.execPath, [FIXTURE]);
  session.sendMessage('t1', 'be noisy');
  await until(() => failure(actions) !== undefined && logged.some((line) => line.includes('backend.js:41')));

  // The error a client is shown is the failure's own, typed by the stage VS
  // Code's host names for a send that failed, with the trace under it, since
  // a person on a client cannot read the daemon's log; the trace went to the
  // log as well, as VS Code's agents log a runtime's stderr.
  const error = (actions.find((action) => action.type === 'chat/error') as { part?: { error?: Bag } } | undefined)?.part?.error;
  expect(error?.errorType).toBe('sendFailed');
  expect(failure(actions)).toContain('exited with code 4');
  expect(failure(actions)).toContain('the model backend refused the request');
  expect(failure(actions)).toContain('at Backend.send (backend.js:41)');
  expect(logged.join('\n')).toContain('stderr: the model backend refused the request');
  expect(logged.join('\n')).toContain('stderr:     at Backend.send (backend.js:41)');
  expect(escaped).toEqual([]);
});

it('never surfaces the stderr of a server that answered, and logs it', async () => {
  const { session, actions, logged } = await start(process.execPath, [FIXTURE]);
  session.sendMessage('t1', 'chatter a little');
  await until(() => actions.some((action) => action.type === 'chat/turnComplete') && logged.length > 0);

  // The line went to the log and stayed there: a client hears nothing of a
  // server's own output.
  expect(actions.some((action) => action.type === 'chat/error')).toBe(false);
  expect(JSON.stringify(actions)).not.toContain('a line the server said to nobody');
  expect(logged.some((line) => line.endsWith('stderr: a line the server said to nobody'))).toBe(true);
  expect(escaped).toEqual([]);
});

/*
 * A record whose `stderrTail` is `log` leaves the trace to the log, as VS
 * Code's agents log a runtime's stderr, and the error a client is shown is the
 * failure's own words.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/codex/codexAgent.ts#L2716
 */
it('leaves the stderr to the log when the record says stderrTail log', async () => {
  const { session, actions, logged } = await start(process.execPath, [FIXTURE], 'log');
  session.sendMessage('t1', 'be noisy');
  await until(() => failure(actions) !== undefined && logged.some((line) => line.includes('backend.js:41')));

  expect(failure(actions)).toContain('exited with code 4');
  expect(failure(actions)).not.toContain('the model backend refused the request');
  expect(logged.join('\n')).toContain('stderr: the model backend refused the request');
  expect(escaped).toEqual([]);
});

it('keeps the last 8 KB of stderr, cut at a line boundary', async () => {
  const lines = Array.from({ length: 2000 }, (_one, at) => `line ${String(at)}`);
  const connection = connectAcp({
    command: process.execPath,
    args: ['-e', `process.stderr.write(${JSON.stringify(lines.join('\n'))}, () => { process.exit(5); });`],
    handlers: { update: () => {} },
  });
  await expect(connection.initialize()).rejects.toThrow('exited with code 5');
  const tail = await connection.stderrTail();

  expect(tail.length).toBeLessThanOrEqual(8 * 1024);
  // The oldest line went, and what is left begins at a whole one rather than at
  // the middle of it.
  expect(tail).not.toContain('line 0\n');
  expect(tail.split('\n')[0]).toMatch(/^line \d+$/);
  expect(tail.endsWith('line 1999')).toBe(true);
  await connection.close();
});

it('keeps as much of the stderr as the record\'s stderrBytes names', async () => {
  const lines = Array.from({ length: 2000 }, (_one, at) => `line ${String(at)}`);
  const connection = connectAcp({
    command: process.execPath,
    args: ['-e', `process.stderr.write(${JSON.stringify(lines.join('\n'))}, () => { process.exit(5); });`],
    handlers: { update: () => {} },
    stderrBytes: 1024,
  });
  await expect(connection.initialize()).rejects.toThrow('exited with code 5');
  const tail = await connection.stderrTail();
  expect(tail.length).toBeLessThanOrEqual(1024);
  expect(tail.endsWith('line 1999')).toBe(true);
  await connection.close();
});

// A Node server cannot close its stdout on Windows while it keeps running:
// libuv's stdout holds a copy of the pipe handle, and fs.closeSync(1) skips
// fds 0-2, so the parent never reads an end. On POSIX, end() shuts the socket.
it.skipIf(!posix)('waits the record\'s exitGraceMs for the exit of a server that closed its stream', async () => {
  const connection = connectAcp({
    command: process.execPath,
    args: ['-e', 'process.stdout.end(); setInterval(() => {}, 1000);'],
    handlers: { update: () => {} },
    exitGraceMs: 50,
  });
  try {
    const began = Date.now();
    await expect(connection.initialize()).rejects.toThrow();
    // Well inside the 1000 ms a record that names none waits.
    expect(Date.now() - began).toBeLessThan(800);
  }
  finally {
    await connection.close();
  }
});

it('kills a server that takes no SIGTERM once the record\'s killGraceMs has passed', async () => {
  const connection = connectAcp({
    command: process.execPath,
    args: ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
    handlers: { update: () => {} },
    killGraceMs: 100,
  });
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  const began = Date.now();
  await connection.close();
  // Well inside the 5000 ms a record that names none grants.
  expect(Date.now() - began).toBeLessThan(2_000);
}, 15_000);

it('settles a close once the server process has gone, and never rejects', async () => {
  const connection = connectAcp({
    command: process.execPath,
    args: ['-e', "process.stdin.resume(); process.on('SIGTERM', () => { setTimeout(() => process.exit(0), 100); });"],
    handlers: { update: () => {} },
  });
  let gone = false;
  void connection.ended.then(() => { gone = true; });
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  await connection.close();
  expect(gone).toBe(true);
  // A second close of a server already gone settles at once.
  await connection.close();
  expect(escaped).toEqual([]);
});
