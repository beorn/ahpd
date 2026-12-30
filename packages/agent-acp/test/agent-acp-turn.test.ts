import { WAIT_MS } from '../../../tools/wait.ts';
import { existsSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { chatReducer } from '@microsoft/agent-host-protocol';
import type { ChatAction, ChatState } from '@microsoft/agent-host-protocol';
import { Status } from '../../sdk/src/sessions/catalog.js';
import { idOf, uriOf } from '@ahpd/sdk';
import type { Bag, HostTool } from '@ahpd/sdk';
import { createHost } from '../../sdk/src/host.js';
import { gitChanges } from '../../sdk/src/sessions/changes.js';
import { shellTerminals } from '../../sdk/src/machines/terminals.js';
import { acpAgent } from '../src/index.js';
import { STOP_END_BOUND_MS } from '../src/session.js';
import { anyone, signIn } from './people.js';
import type { ChangesetFile, ChangesetSource } from '../../sdk/src/types/changes.js';
import type { Peer } from '../../sdk/src/types/rpc.js';

/*
 * One ACP turn, as a client drives it.
 *
 * The server is a real subprocess (`test/fixtures/acp-server.mjs`), so the
 * handshake, the framing and the shutdown are the protocol's rather than a
 * mock's. What this checks is that one `session/update` reaches the client as
 * the `chat/*` action it means, in the order AHP requires, and that the two
 * actions a client sends back - a cancel and nothing else yet - reach the
 * server.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/acp-server.mjs', import.meta.url));

/*
 * The silence and call bounds the bound cases at the end of this file set.
 *
 * The opening bound also times the handshake of the `node` child each case
 * starts as its server: at 300 ms a host at a load of 130 spent longer than
 * the bound booting node and failed the handshake before the case reached
 * what it tests. Two seconds is past a loaded boot; those cases run
 * concurrently, so the file pays for the longest of them, not their sum.
 */
const BOUND = 2_000;

function peer(): Peer & { notes: { method: string; params: unknown }[] } {
  const notes: { method: string; params: unknown }[] = [];
  return {
    notes,
    send: () => {},
    notify: (method, params) => notes.push({ method, params }),
    request: async () => ({}),
    answered: () => {},
    close: async () => {},
  };
}

/** Let the subprocess's work finish, up to a point; the fixture never sleeps. */
/*
 * By the clock, within the case's own budget: two thousand 1 ms ticks were two
 * seconds on Linux and forty on Windows, whose timers tick every 15 ms, which is
 * past the 20 s a case has there.
 */
const until = async (check: () => boolean | Promise<boolean>, ms = WAIT_MS): Promise<void> => {
  for (const deadline = Date.now() + ms; Date.now() < deadline;) {
    if (await check()) return;
    await new Promise((r) => { setTimeout(r, 1); });
  }
  if (await check()) return;
  throw new Error(`still waiting after ${ms} ms`);
};

type Note = { channel: string; action: Record<string, unknown>; origin?: { clientId: string; clientSeq: number } };

const actions = (p: ReturnType<typeof peer>, channel: string): Note[] => p.notes
  .filter((n) => n.method === 'action')
  .map((n) => n.params as Note)
  .filter((e) => e.channel === channel);

/**
 * The types of the actions on one channel, in order.
 *
 * Without `chat/isReadChanged`, which the host sends after a turn's ending and
 * which says what a person has seen rather than what the turn did.
 */
const types = (p: ReturnType<typeof peer>, channel: string): string[] =>
  actions(p, channel).map((e) => String(e.action.type)).filter((type) => type !== 'chat/isReadChanged');

/** Everything the server said, as prose. */
const prose = (p: ReturnType<typeof peer>, chatUri: string): string => actions(p, chatUri)
  .filter((e) => e.action.type === 'chat/delta')
  .map((e) => String(e.action.content))
  .join('');

/** What a changeset holds behind one of its minted URIs. */
const text = async (source: ChangesetSource, uri: string): Promise<string | undefined> =>
  (await source.read?.(uri))?.data;

/** A connected client with one ACP session, watching both its channels. */
async function talking(options: { args?: string[]; env?: Record<string, string>; killGraceMs?: number; changes?: ChangesetSource; tools?: HostTool[]; cutTurns?: 'error' | 'complete'; silentAfterStart?: boolean; startAnswerMs?: number; toolCallSilenceMs?: number; logFile?: string; log?: (line: string) => void; countStarts?: boolean; finished?: (cleanup: () => Promise<void>) => void } = {}) {
  const path = mkdtempSync(join(tmpdir(), 'ahpd-acp-'));
  /*
   * #38705: a server that answers the first handshake and never a second.
   *
   * The live hang was a session whose child died mid-turn and whose next prompt
   * re-opened onto a server that never said anything: the turn was taken, could
   * never begin, and nothing in the protocol ends such a turn. A file-keyed
   * wrapper is how a test reaches that window without a timer - the first start
   * execs the fixture, and once `armed` exists every start says nothing and
   * stays alive for three bounds - past the silence it is there to show - which
   * is the shape the live seats were stuck behind: a server the host is waiting
   * on and will never hear from.
   */
  const armed = join(path, 'armed');
  const wrapper = join(path, 'server.sh');
  /** One line per server start, for a test that has to see a second one. */
  const starts = join(path, 'starts');
  if (options.silentAfterStart === true) {
    writeFileSync(wrapper, `#!/bin/sh\necho start >> "${starts}"\nif [ -f "${armed}" ]; then exec sleep ${(3 * BOUND) / 1000}; fi\nexec "${process.execPath}" "${FIXTURE}" "$@"\n`, { mode: 0o755 });
  }
  if (options.countStarts === true) {
    writeFileSync(wrapper, `#!/bin/sh\necho start >> "${starts}"\nexec "${process.execPath}" "${FIXTURE}" "$@"\n`, { mode: 0o755 });
  }
  const fixtureArgs = [FIXTURE, ...(options.args ?? [])];
  const host = createHost({
    path,
    agents: [acpAgent({
      ...(options.silentAfterStart === true || options.countStarts === true
        ? { command: '/bin/sh', args: [wrapper, ...fixtureArgs.slice(1)] }
        : { command: process.execPath, args: fixtureArgs }),
      provider: 'acp',
      ...(options.logFile === undefined && options.env === undefined ? {} : {
        env: {
          ...(options.logFile === undefined ? {} : { ACP_LOG: options.logFile }),
          ...(options.env ?? {}),
        },
      }),
      ...(options.killGraceMs === undefined ? {} : { killGraceMs: options.killGraceMs }),
      ...(options.log === undefined ? {} : { log: options.log }),
      ...(options.cutTurns === undefined ? {} : { cutTurns: options.cutTurns }),
      ...(options.startAnswerMs === undefined ? {} : { startAnswerMs: options.startAnswerMs }),
      ...(options.toolCallSilenceMs === undefined ? {} : { toolCallSilenceMs: options.toolCallSilenceMs }),
      ...(options.log === undefined ? {} : { log: options.log }),
    })],
    // The composer's `!` prefix is the host's shell, so the host has to hold one.
    terminals: shellTerminals(),
    // And somebody for this window to be, without whom its session has no owner
    // and so no folder it can be told is trusted.
    users: anyone(),
    ...(options.changes === undefined ? {} : { changes: options.changes }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
  });
  const p = peer();
  const client = host.accept(p);
  await client.handle({
    method: 'initialize',
    params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] },
  });
  await signIn(client);
  const uri = 'ahp-session:/one';
  // The window says which folders it trusts, and a session of a folder nobody
  // vouched for is refused rather than started.
  await client.handle({
    method: 'dispatchAction',
    params: {
      channel: 'ahp-root://',
      action: { type: 'root/configChanged', config: { workspaceTrust: { enabled: true, trustedUris: [uriOf(path)] } } },
    },
  });
  await client.handle({
    method: 'createSession',
    params: { channel: uri, provider: 'acp', workingDirectories: [uriOf(path)] },
  });
  /*
   * The chat, read rather than assumed.
   *
   * What a session calls its chat is the host's to say and the client's to look
   * up - a test that hard-codes it is testing a spelling rather than the lookup
   * every client actually does. It matters twice over here: the entry a client
   * runs its tools from names the chat it is to answer on, and that has to be a
   * channel this client dispatches to.
   */
  const chatUri = ((await client.handle({ method: 'subscribe', params: { channel: uri } })) as {
    snapshot: { state: { defaultChat: string } };
  }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });
  /*
   * A concurrent case hands its own test's `onTestFinished`: the `afterEach`
   * below empties `opened` whole, which would dispose the sessions of every
   * case running beside it.
   */
  if (options.finished === undefined) opened.push({ client, uri });
  else options.finished(async () => { await client.handle({ method: 'disposeSession', params: { channel: uri } }); });
  return { host, client, peer: p, uri, chatUri, path, starts };
}

/** The sessions this file started, so each one's subprocess is stopped. */
const opened: { client: ReturnType<ReturnType<typeof createHost>['accept']>; uri: string }[] = [];

afterEach(async () => {
  for (const one of opened.splice(0)) {
    await one.client.handle({ method: 'disposeSession', params: { channel: one.uri } });
  }
});

/** The action a turn began with, dispatched the way a client dispatches it. */
const begin = (client: Awaited<ReturnType<typeof talking>>['client'], chatUri: string, turnId: string, text: string): void => {
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text, origin: { kind: 'user' } } } },
  });
};

const ended = (p: ReturnType<typeof peer>, chatUri: string): boolean =>
  types(p, chatUri).some((type) => type === 'chat/turnComplete' || type === 'chat/turnCancelled');

/** Whether the chat has ended at least this many turns, one per `begin`. */
const finished = (p: ReturnType<typeof peer>, chatUri: string, turns: number): boolean =>
  types(p, chatUri).filter((type) => type === 'chat/turnComplete' || type === 'chat/turnCancelled').length >= turns;

/*
 * A client's tool is a tool of the host's own MCP server, which this host calls
 * `host`, so an agent names a call to one the way that server spells it:
 * `mcp__host__<clientId>__<name>`, or the same with the prefix dropped.
 */
const OPEN_FILE = {
  name: 'openFile',
  description: 'Open a file in the editor',
  inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
};

const DROP_BRANCH = {
  name: 'drop_branch',
  description: 'Drop a branch',
  inputSchema: { type: 'object', properties: { branch: { type: 'string' } } },
};

/** A tool of the host's own, which no client provides and nobody owns. */
const HOST_TOOL: HostTool = {
  definition: {
    name: 'list_sessions',
    description: 'List the sessions',
    inputSchema: { type: 'object', properties: {} },
  },
  run: () => 'the sessions',
};

/**
 * A second client in the session, saying it can run these tools.
 *
 * Presence is what carries them: `session/activeClientSet` is the one way a
 * client announces what it provides, and the host tells every chat what it may
 * offer as soon as it does.
 */
async function providing(
  host: ReturnType<typeof createHost>,
  uri: string,
  chatUri: string,
  id: string,
  tools: unknown[] = [OPEN_FILE],
): Promise<void> {
  const p = peer();
  const client = host.accept(p);
  await client.handle({
    method: 'initialize',
    params: { channel: 'ahp-root://', clientId: id, protocolVersions: ['0.9.0'] },
  });
  await signIn(client);
  await client.handle({ method: 'subscribe', params: { channel: uri } });
  await client.handle({ method: 'subscribe', params: { channel: chatUri } });
  await client.handle({
    method: 'dispatchAction',
    params: { channel: uri, action: { type: 'session/activeClientSet', activeClient: { clientId: id, name: id, tools } } },
  });
}

it('turns one prompt into turnStarted, an opened part, deltas and turnComplete, in that order', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'hi');
  await until(() => ended(p, chatUri));

  const order = types(p, chatUri).filter((type) => type === 'chat/turnStarted'
    || type === 'chat/responsePart'
    || type === 'chat/delta');
  expect(order.slice(0, 3)).toEqual(['chat/turnStarted', 'chat/responsePart', 'chat/delta']);
  expect(types(p, chatUri)).toContain('chat/turnComplete');
  expect(types(p, chatUri).at(-1)).toBe('chat/turnComplete');
  expect(types(p, chatUri).filter((type) => type === 'chat/turnStarted')).toHaveLength(1);

  const snapshot = await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { turns: { responseParts: { content?: string }[] }[] } };
  };
  expect(snapshot.snapshot.state.turns).toHaveLength(1);
  expect(snapshot.snapshot.state.turns[0]?.responseParts[0]?.content).toBe('hello there');
});

it('keeps a delta a plain action and sends reasoning as chat/reasoning', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'think it through');
  await until(() => ended(p, chatUri));

  const deltas = actions(p, chatUri).filter((e) => e.action.type === 'chat/delta');
  expect(deltas.length).toBeGreaterThan(0);
  for (const one of deltas) {
    // The ACP update and its session id are not on the wire; the action is AHP's.
    expect(Object.keys(one.action).sort()).toEqual(['content', 'partId', 'turnId', 'type']);
  }

  const prose = deltas.map((e) => String(e.action.content)).join('');
  expect(prose).toBe('hello there');
  const reasoning = actions(p, chatUri).filter((e) => e.action.type === 'chat/reasoning');
  expect(reasoning.map((e) => String(e.action.content)).join('')).toBe('weighing it up');
  // The one part is opened once, before the thinking it fills.
  const openedThinking = actions(p, chatUri).filter((e) => e.action.type === 'chat/responsePart'
    && (e.action.part as { kind?: string } | undefined)?.kind === 'reasoning');
  expect(openedThinking).toHaveLength(1);
  const order = types(p, chatUri);
  expect(order.indexOf('chat/responsePart')).toBeLessThan(order.indexOf('chat/reasoning'));
});

it('opens a part per run of one kind, in the order the server wrote them', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'ponder it');
  await until(() => ended(p, chatUri));

  type Part = { id: string; kind: string; content?: string; toolCall?: { toolCallId: string } };
  const kept = (await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { turns: { responseParts: Part[] }[] } };
  }).snapshot.state.turns[0]?.responseParts ?? [];
  expect(kept.map((part) => part.kind)).toEqual(['reasoning', 'toolCall', 'reasoning', 'markdown']);
  expect(kept.map((part) => part.content ?? part.toolCall?.toolCallId))
    .toEqual(['first thought', 'call-2', 'second thought', 'the answer']);
  expect(new Set(kept.map((part) => part.id)).size).toBe(4);

  // Each text part is announced once, before the first chunk that fills it,
  // and every chunk names the part it belongs to.
  const said = actions(p, chatUri).map((e) => e.action);
  const announced = said.filter((action) => action.type === 'chat/responsePart')
    .map((action) => (action.part as Part).id);
  expect(announced).toEqual([kept[0]?.id, kept[2]?.id, kept[3]?.id]);
  for (const action of said.filter((one) => one.type === 'chat/reasoning' || one.type === 'chat/delta')) {
    expect(said.findIndex((one) => one.type === 'chat/responsePart' && (one.part as Part).id === action.partId))
      .toBeLessThan(said.indexOf(action));
  }
  // The host gathers a part's text for a moment before it sends it, so what
  // arrives for this part is its words in the order the server wrote them -
  // which is what the run of one kind is.
  expect(said.filter((one) => one.partId === kept[2]?.id).map((one) => one.content).join('')).toBe('second thought');
});

it('opens a part for a message that is only whitespace, and streams each chunk as it came', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'blank it');
  await until(() => ended(p, chatUri));

  type Part = { id: string; kind: string; content?: string; toolCall?: { toolCallId: string } };
  const kept = (await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { turns: { responseParts: Part[] }[] } };
  }).snapshot.state.turns[0]?.responseParts ?? [];
  // Any text opens its part, as VS Code's agents open one for whatever their
  // runtime sends.
  expect(kept.map((part) => part.kind)).toEqual(['reasoning', 'markdown', 'toolCall', 'reasoning', 'markdown']);
  expect(kept.map((part) => part.content ?? part.toolCall?.toolCallId))
    .toEqual(['first thought', ' ', 'call-2', 'second thought', ' \nthe answer']);
  // A prose part's own id; a tool call part has none, as the protocol declares it.
  expect(kept.map((part) => part.id)).toEqual(['t1:0', 't1:1', undefined, 't1:3', 't1:4']);

  // What streamed into each part, however the host gathered the deltas.
  const said = actions(p, chatUri).map((e) => e.action);
  const streamed = new Map<string, string>();
  for (const one of said.filter((action) => action.type === 'chat/delta')) {
    streamed.set(String(one.partId), `${streamed.get(String(one.partId)) ?? ''}${String(one.content)}`);
  }
  expect([...streamed]).toEqual([['t1:1', ' '], ['t1:4', ' \nthe answer']]);
  expect(said.filter((one) => one.type === 'chat/responsePart').map((one) => (one.part as Part).id))
    .toEqual(['t1:0', 't1:1', 't1:3', 't1:4']);
});

it('draws no call of its own for a plan, which no call of the agent\'s carried', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'plan it');
  await until(() => ended(p, chatUri));

  // A plan update is no tool call, so it is no row of the chat, as VS Code
  // draws nothing for a plan notification that is no tool call.
  expect(actions(p, chatUri).some((e) => String(e.action.type).startsWith('chat/toolCall'))).toBe(false);
  const kept = (await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { turns: { responseParts: { kind: string }[] }[] } };
  }).snapshot.state.turns[0]?.responseParts ?? [];
  // The words that followed it, and nothing for the plan.
  expect(kept.map((part) => part.kind)).toEqual(['markdown']);
});

it('reports a tool call as start, ready and complete, with its result', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'use a tool');
  await until(() => ended(p, chatUri));

  const calls = types(p, chatUri).filter((type) => type.startsWith('chat/toolCall'));
  expect(calls).toEqual(['chat/toolCallStart', 'chat/toolCallReady', 'chat/toolCallComplete']);

  const done = actions(p, chatUri).find((e) => e.action.type === 'chat/toolCallComplete');
  expect(done?.action.toolCallId).toBe('call-1');
  expect(done?.action.result).toMatchObject({ success: true });
  expect((done?.action.result as { content: { text: string }[] }).content[0]?.text).toBe('file body');
});

it('readies a call the agent started later with the arguments it announced it with', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'start it later');
  await until(() => ended(p, chatUri));

  // The call was announced `pending` with its arguments and the update that
  // started it carried a status alone, so the arguments the ready carries can
  // only be the ones the call was holding.
  const readies = actions(p, chatUri).filter((e) => e.action.type === 'chat/toolCallReady'
    && e.action.toolCallId === 'call-later');
  expect(readies).toHaveLength(1);
  expect(readies[0]?.action.toolInput).toBe('{"url":"https://example.test/page"}');
});

it('completes a call the agent announced and finished at once, with its content', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'take it whole');
  await until(() => ended(p, chatUri));

  // One update carrying both the opening and the end: the row is opened and
  // closed at once, and the result is what the update said rather than empty.
  const calls = actions(p, chatUri).filter((e) => String(e.action.type).startsWith('chat/toolCall'));
  expect(calls.map((e) => e.action.type)).toEqual(['chat/toolCallStart', 'chat/toolCallReady', 'chat/toolCallComplete']);
  expect(calls[2]?.action.result).toMatchObject({ success: true });
  expect((calls[2]?.action.result as { content: { text: string }[] }).content[0]?.text).toBe('the whole body');
});

it('asks nothing on the way to a call the agent is still holding, and the question readies it', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', 'hold it');
  await until(() => types(p, uri).includes('session/inputNeededSet'));

  // The call arrived `pending`, which is the agent saying it has not started it.
  // A `not-needed` here would be a claim that nobody is going to be asked, and
  // the server asks one instruction later.
  const readies = actions(p, chatUri).filter((e) => e.action.type === 'chat/toolCallReady'
    && e.action.toolCallId === 'call-hold');
  expect(readies).toHaveLength(1);
  expect(readies[0]?.action.confirmed).toBeUndefined();
  expect(readies[0]?.action.toolInput).toBe('{"branch":"main"}');

  client.handle({
    method: 'dispatchAction',
    params: {
      channel: chatUri,
      action: { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-hold', approved: true },
    },
  });
  await until(() => ended(p, chatUri));
  expect(prose(p, chatUri)).toContain('perm=yes-once');

  // The agent said what the call was going to do while the question stood.
  // Arguments arriving after it are a reason to say them again, and a status
  // that starts the call is not a reason to say nobody will be asked: the
  // question is the call's readiness from then on.
  const later = actions(p, chatUri).filter((e) => e.action.type === 'chat/toolCallReady'
    && e.action.toolCallId === 'call-hold');
  expect(later).toHaveLength(1);
  expect(later.some((e) => e.action.confirmed === 'not-needed')).toBe(false);
});

it('opens, readies and completes a call whose first word was its end', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'jump to it');
  await until(() => ended(p, chatUri));

  // A row closed without ever being opened is a completion for a call nobody
  // drew, so the same three actions a call announced up front goes out here.
  const calls = actions(p, chatUri).filter((e) => String(e.action.type).startsWith('chat/toolCall'));
  expect(calls.map((e) => e.action.type)).toEqual(['chat/toolCallStart', 'chat/toolCallReady', 'chat/toolCallComplete']);
  expect(calls[0]?.action).toMatchObject({ toolCallId: 'call-jump', toolName: 'count_lines' });
  expect(calls[2]?.action.result).toMatchObject({ success: true });

  const kept = (await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { turns: { responseParts: { kind?: string; toolCall?: { toolCallId: string; status: string } }[] }[] } };
  }).snapshot.state.turns[0]?.responseParts ?? [];
  expect(kept.map((part) => part.kind)).toEqual(['toolCall']);
  expect(kept[0]?.toolCall?.status).toBe('completed');
});

it('opens a call the agent reported for a client\'s tool with that client on the row', async () => {
  const { host, client, peer: p, uri, chatUri } = await talking();
  await providing(host, uri, chatUri, 'a');

  // Named the way the host's MCP server spells the tool.
  begin(client, chatUri, 't1', 'report client=mcp__host__a__openFile');
  await until(() => finished(p, chatUri, 1));
  // And said about a client's tool in the title alone, which is all an agent
  // that names no `name` leaves behind for a call to be recognised by.
  begin(client, chatUri, 't2', 'report a client tool by title ctitle=mcp__host__a__openFile');
  await until(() => finished(p, chatUri, 2));

  const starts = actions(p, chatUri).filter((e) => e.action.type === 'chat/toolCallStart');
  expect(starts.map((e) => e.action.toolCallId)).toEqual(['call-client-1', 'call-client-1']);
  for (const one of starts) {
    expect(one.action.contributor).toEqual({ kind: 'client', clientId: 'a' });
  }
  // Each named by the tool the client announced, as VS Code's host names a
  // client's call, so the client knows the call for its own.
  // https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeMapSessionEvents.ts#L626-L638
  expect(starts.map((e) => e.action.toolName)).toEqual(['openFile', 'openFile']);

  // Reported and never requested, so no client is asked to run it.
  expect(types(p, chatUri)).not.toContain('chat/toolCallReady');
  expect(types(p, uri)).not.toContain('session/inputNeededSet');

  // And the rows the snapshot draws, which is what a client subscribing now
  // reads.
  type Part = { kind: string; toolCall?: { toolCallId?: string; contributor?: Bag } };
  const kept = (await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { turns: { responseParts: Part[] }[] } };
  }).snapshot.state.turns.flatMap((turn) => turn.responseParts).filter((part) => part.kind === 'toolCall');
  expect(kept.map((part) => part.toolCall?.contributor))
    .toEqual([{ kind: 'client', clientId: 'a' }, { kind: 'client', clientId: 'a' }]);
});

it('gives each of two clients the call it owns', async () => {
  const { host, client, peer: p, uri, chatUri } = await talking();
  await providing(host, uri, chatUri, 'a');
  await providing(host, uri, chatUri, 'b');
  begin(client, chatUri, 't1', 'report client=mcp__host__a__openFile client=mcp__host__b__openFile');
  await until(() => ended(p, chatUri));

  // Two clients in one session may both provide `openFile`, and the model is
  // offered one list: each call belongs to the client whose tool it names.
  const starts = actions(p, chatUri).filter((e) => e.action.type === 'chat/toolCallStart');
  expect(starts.map((e) => [e.action.toolCallId, e.action.contributor])).toEqual([
    ['call-client-1', { kind: 'client', clientId: 'a' }],
    ['call-client-2', { kind: 'client', clientId: 'b' }],
  ]);
});

it('reads a name that is not a client\'s tool before a title that is', async () => {
  const { host, client, peer: p, uri, chatUri } = await talking({ tools: [HOST_TOOL] });
  await providing(host, uri, chatUri, 'a');
  // The agent named the tool it called, and the name is no client's. The title
  // spells one, and a title is only read when the agent named none.
  begin(client, chatUri, 't1', 'report client=mcp__host__list_sessions ctitle=mcp__host__a__openFile');
  await until(() => ended(p, chatUri));

  const starts = actions(p, chatUri).filter((e) => e.action.type === 'chat/toolCallStart');
  expect(starts.map((e) => e.action.toolName)).toEqual(['mcp__host__list_sessions']);
  expect(starts[0]?.action.contributor).toBeUndefined();
});

it('gives no contributor to a tool of the host\'s or the agent\'s own', async () => {
  const { host, client, peer: p, uri, chatUri } = await talking({ tools: [HOST_TOOL] });
  await providing(host, uri, chatUri, 'a');
  // The host's own tool, as the agent sees it beside the clients', and a tool
  // the agent has itself. Neither is a client's, so neither is a client's to
  // run.
  begin(client, chatUri, 't1', 'report client=mcp__host__list_sessions client=count_lines');
  await until(() => ended(p, chatUri));

  const starts = actions(p, chatUri).filter((e) => e.action.type === 'chat/toolCallStart');
  expect(starts.map((e) => e.action.toolName)).toEqual(['mcp__host__list_sessions', 'count_lines']);
  expect(starts.map((e) => e.action.contributor)).toEqual([undefined, undefined]);
});

it('keeps the contributor through the chat reducer, and the snapshot agrees', async () => {
  const { host, client, peer: p, uri, chatUri } = await talking();
  await providing(host, uri, chatUri, 'a');
  begin(client, chatUri, 't1', 'report client=mcp__host__a__openFile');
  await until(() => ended(p, chatUri));

  // What a client draws from the actions alone, which is the fold a contributor
  // arriving too late would be missing from.
  type Part = { kind: string; toolCall?: { toolCallId?: string; contributor?: Bag } };
  let state = { turns: [], status: 0, modifiedAt: 'now' } as unknown as ChatState;
  for (const one of actions(p, chatUri)) {
    state = chatReducer(state, one.action as unknown as ChatAction);
  }
  const drawn = state.turns.flatMap((turn) => turn.responseParts) as unknown as Part[];
  expect(drawn.find((part) => part.kind === 'toolCall')?.toolCall?.contributor)
    .toEqual({ kind: 'client', clientId: 'a' });

  const kept = (await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { turns: { responseParts: Part[] }[] } };
  }).snapshot.state.turns.flatMap((turn) => turn.responseParts);
  expect(kept.find((part) => part.kind === 'toolCall')?.toolCall?.contributor)
    .toEqual({ kind: 'client', clientId: 'a' });
});

it('names a client\'s call in its row by the name the client announced', async () => {
  const { host, client, peer: p, uri, chatUri } = await talking();
  await providing(host, uri, chatUri, 'a');
  begin(client, chatUri, 't1', 'report client=mcp__host__a__openFile');
  await until(() => ended(p, chatUri));

  // The tool the client has, as VS Code's agents strip their client tool
  // server's prefix.
  const start = actions(p, chatUri).find((e) => e.action.type === 'chat/toolCallStart' && e.action.toolCallId === 'call-client-1');
  expect(start?.action).toMatchObject({ toolName: 'openFile', contributor: { kind: 'client', clientId: 'a' } });
});

it('opens no entry for a call the agent has not started', async () => {
  const { host, client, peer: p, uri, chatUri } = await talking();
  await providing(host, uri, chatUri, 'a');
  begin(client, chatUri, 't1', 'report client=mcp__host__a__openFile cstatus=pending');
  await until(() => ended(p, chatUri));

  // The row is drawn and attributed, and nobody is asked to run it: `pending`
  // is the agent saying it has not started the call, and the ready that asks
  // goes out when it does.
  const starts = actions(p, chatUri).filter((e) => e.action.type === 'chat/toolCallStart');
  expect(starts.map((e) => e.action.contributor)).toEqual([{ kind: 'client', clientId: 'a' }]);
  expect(types(p, chatUri)).not.toContain('chat/toolCallReady');
  expect(types(p, uri)).not.toContain('session/inputNeededSet');
});

it('asks nobody to run a call the agent has finished as it announced it', async () => {
  const { host, client, peer: p, uri, chatUri } = await talking();
  await providing(host, uri, chatUri, 'a');
  begin(client, chatUri, 't1', 'report client=mcp__host__a__openFile cdone');
  await until(() => ended(p, chatUri));

  // Never said running, since a client runs a call it reads as running.
  const calls = actions(p, chatUri).filter((e) => String(e.action.type).startsWith('chat/toolCall'));
  expect(calls.map((e) => e.action.type)).toEqual(['chat/toolCallStart', 'chat/toolCallComplete']);
  expect(calls[0]?.action.contributor).toEqual({ kind: 'client', clientId: 'a' });
  expect(types(p, uri)).not.toContain('session/inputNeededSet');
});

it('asks a client to run the call once the person allows it', async () => {
  const { host, client, peer: p, uri, chatUri } = await talking();
  await providing(host, uri, chatUri, 'a', [DROP_BRANCH]);
  begin(client, chatUri, 't1', 'hold ctool=mcp__host__a__drop_branch');
  await until(() => types(p, uri).includes('session/inputNeededSet'));

  // The question is the row's readiness while it stands, and nobody has been
  // asked to run anything: the call is `pending` until the person answers.
  expect(actions(p, uri).filter((e) => e.action.type === 'session/inputNeededSet'
    && (e.action.request as Bag).kind === 'toolClientExecution')).toEqual([]);

  client.handle({
    method: 'dispatchAction',
    params: {
      channel: chatUri,
      action: { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-hold', approved: true },
    },
  });
  await until(() => ended(p, chatUri));

  // An allowed call is one that runs, so this is where the client is asked -
  // the mapping's own ready never comes for a call a question has stood on.
  const entry = actions(p, uri).find((e) => e.action.type === 'session/inputNeededSet'
    && (e.action.request as Bag).kind === 'toolClientExecution');
  expect(entry?.action.request).toMatchObject({
    clientId: 'a',
    toolCall: { toolCallId: 'call-hold', toolName: 'drop_branch', status: 'running' },
  });

  const start = actions(p, chatUri).find((e) => e.action.type === 'chat/toolCallStart'
    && e.action.toolCallId === 'call-hold');
  expect(start?.action.contributor).toEqual({ kind: 'client', clientId: 'a' });
});

/** A changeset source that only remembers what it was asked to observe. */
function recorder(): { source: ChangesetSource; seen: { turnId: string; path: string; phase: string }[] } {
  const seen: { turnId: string; path: string; phase: string }[] = [];
  return {
    seen,
    source: {
      scopes: () => [],
      state: async () => undefined,
      summary: () => undefined,
      observe: (_dir, _session, turnId, path, phase) => { seen.push({ turnId, path, phase }); },
    },
  };
}

it('shows a call\'s terminal and diff content, and records the diff in the changeset', async () => {
  const changes = recorder();
  const { client, peer: p, chatUri, path } = await talking({ changes: changes.source });
  begin(client, chatUri, 't1', 'paint it');
  await until(() => ended(p, chatUri));

  const done = actions(p, chatUri).find((e) => e.action.type === 'chat/toolCallComplete');
  const content = (done?.action.result as { content: Bag[] }).content;
  // The shell is the host's own, so the block is the one a `!command` builds,
  // titled by the call it belongs to.
  expect(content[0]).toMatchObject({ type: 'terminal', title: 'Paint and preview', isPty: false });
  expect(String((content[0] as Bag).resource)).toContain('terminal');
  // The file, as the edit a client draws, from a source that holds no sides
  // of a call's own: the block names the file as it is.
  expect(content[1]).toEqual({
    type: 'fileEdit',
    after: { uri: uriOf(join(path, 'painted.txt')), content: { uri: uriOf(join(path, 'painted.txt')) } },
  });

  // And the turn's changeset holds both of its sides, the before side being
  // what the diff carried rather than anything still on disk.
  expect(changes.seen).toEqual([
    { turnId: 't1', path: join(path, 'painted.txt'), phase: 'before' },
    { turnId: 't1', path: join(path, 'painted.txt'), phase: 'after' },
  ]);
});

/*
 * The fixture names its scripts from the last text block, which is what the
 * person said. A host tool's instruction opens the first prompt, and a word in
 * it is not a name for a script: a prompt that says `paint` runs the paint
 * script alone, whatever the instruction beside it says.
 */
it('runs only the script the person named when the instructions hold another', async () => {
  const { client, peer: p, uri, chatUri } = await talking({
    tools: [{ ...HOST_TOOL, instruction: 'Use a terminal, and ask before you remove a file.' }],
  });
  begin(client, chatUri, 't1', 'paint it');
  await until(() => ended(p, chatUri));

  const started = actions(p, chatUri)
    .filter((e) => e.action.type === 'chat/toolCallStart')
    .map((e) => String(e.action.displayName));
  expect(started).toEqual(['Paint and preview']);
  // Nothing asked a person, and nothing ran the shell the instruction named.
  expect(types(p, uri)).not.toContain('session/inputNeededSet');
  expect(prose(p, chatUri)).not.toContain('term=');
  expect(prose(p, chatUri)).not.toContain('perm=');
});

it('shows a diff as both sides the call said, with the lines each lacks', async () => {
  const changes = gitChanges();
  const { client, peer: p, chatUri, path } = await talking({ changes });
  begin(client, chatUri, 't1', 'paint it');
  await until(() => ended(p, chatUri));

  const done = actions(p, chatUri).find((e) => e.action.type === 'chat/toolCallComplete');
  const edit = (done?.action.result as { content: Bag[] }).content[1] as { before?: Bag; after?: Bag };
  const file = uriOf(join(path, 'painted.txt'));
  // Both sides are the diff's own texts, held as the call's, and the counts
  // are the lines each has that the other lacks, so a client draws a diff.
  expect(edit).toMatchObject({ type: 'fileEdit', before: { uri: file }, after: { uri: file }, diff: { added: 1, removed: 1 } });
  expect(await text(changes, String((edit.before?.content as Bag).uri))).toBe('a blank canvas\n');
  expect(await text(changes, String((edit.after?.content as Bag).uri))).toBe('a line of paint\n');
});

it('holds the before side a diff carried, which the file itself no longer has', async () => {
  const changes = gitChanges();
  const { client, peer: p, chatUri, path } = await talking({ changes });
  begin(client, chatUri, 't1', 'paint it');
  await until(() => ended(p, chatUri));

  // The host keys a session's changes by its id, the name its client asked
  // for without the scheme. The `after` side is read off the file, so the row
  // is only whole once that read has landed.
  let row: ChangesetFile | undefined;
  await until(async () => {
    row = (await changes.state?.(path, 'one', 'turn/t1'))?.files[0];
    return row?.edit.after !== undefined;
  });
  // The file on disk is what the agent left, so the before side can only be
  // the one the diff said - which is what a review reads to show both sides.
  expect(await text(changes, row?.edit.before?.content?.uri as string)).toBe('a blank canvas\n');
  expect(await text(changes, row?.edit.after?.content?.uri as string)).toBe('a line of paint\n');
});

it('shows a diff of a file outside the session without recording it', async () => {
  const changes = recorder();
  const { client, peer: p, chatUri } = await talking({ changes: changes.source });
  begin(client, chatUri, 't1', 'edit it away');
  await until(() => ended(p, chatUri));

  const done = actions(p, chatUri).find((e) => e.action.type === 'chat/toolCallComplete');
  expect((done?.action.result as { content: Bag[] }).content[0]).toMatchObject({ type: 'fileEdit' });
  expect(changes.seen).toEqual([]);
});

it('ends a cancelled turn as turnCancelled, once, with the cancel reaching the server', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'please wait');
  await until(() => types(p, chatUri).includes('chat/delta'));

  const before = types(p, chatUri).length;
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/turnCancelled', turnId: 't1', duration: 0 } },
  });
  await until(() => types(p, chatUri).includes('chat/turnCancelled'));

  /*
   * The stop is said when it is taken. The fixture holds the prompt open
   * until `session/cancel` arrives, and a turn handed after the stop runs only
   * once the backend has let the stopped one go, so its end is what proves the
   * notification reached the server, and the turn it ended is not ended twice.
   */
  begin(client, chatUri, 't2', 'hi');
  await until(() => actions(p, chatUri).slice(before).some((e) => e.action.type === 'chat/turnComplete' && e.action.turnId === 't2'));
  const said = actions(p, chatUri);
  expect(said.filter((e) => e.action.type === 'chat/turnCancelled').map((e) => e.action.turnId)).toEqual(['t1']);
  expect(said.filter((e) => e.action.type === 'chat/turnComplete').map((e) => e.action.turnId)).toEqual(['t2']);
});

/*
 * #38889: a stop reaches the server as a notification, and the server's answer
 * to the prompt it stopped is what ends the turn. A server that says one word
 * and then never answers the prompt leaves the turn's start row standing with
 * no terminal row after it, on the chat and in the journal, and every wake
 * handed behind it waits on a turn nothing will end.
 *
 * The bound is the code's own thirty seconds and the case does not wait it out:
 * the one timer of exactly that length is the stop's clock, and the test fires
 * it at once. Nothing else in the case depends on the length.
 */
it('ends a stopped turn here when the server never answers the prompt it stopped (#38889)', async () => {
  const logged: string[] = [];
  const { client, peer: p, chatUri, starts } = await talking({
    countStarts: true, log: (line) => { logged.push(line); },
  });
  begin(client, chatUri, 't1', 'deafen now');
  // The fixture's one word is what proves the prompt reached the server before
  // the stop did, so the case measures the unanswered prompt rather than a
  // turn ended before it was sent.
  await until(() => types(p, chatUri).includes('chat/delta'));
  /*
   * Every start is counted, and the host's own first catalogue pass - started
   * on a timer as the host is made - spawns servers too: one to list, one to
   * find this session. On a loaded host the second landed after the count
   * below and was read as the stop's new server (4, not 3). A client's
   * `listSessions` joins that pass while it is out and answers once it has
   * spawned all it will, so the count is taken after it, not after a guess.
   */
  await client.handle({ method: 'listSessions', params: { channel: 'ahp-root://' } });
  const spawns = (): number => readFileSync(starts, 'utf8').trim().split('\n').length;
  const spawnsBefore = spawns();

  const realSetTimeout = globalThis.setTimeout;
  let fired = 0;
  const clock = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    callback: (...args: unknown[]) => void, ms?: number, ...args: unknown[]
  ) => {
    if (ms === STOP_END_BOUND_MS && fired === 0) {
      fired += 1;
      queueMicrotask(() => { callback(...args); });
      return { unref: () => {} } as unknown as ReturnType<typeof setTimeout>;
    }
    return realSetTimeout(callback as never, ms as never, ...(args as never[]));
  }) as typeof setTimeout);
  try {
    client.handle({
      method: 'dispatchAction',
      params: { channel: chatUri, action: { type: 'chat/turnCancelled', turnId: 't1', duration: 0 } },
    });
  /*
   * The host says the stop itself when it is taken, so a client's state shows
   * the turn ended whether or not the backend ever heard it. What this case
   * watches is the bridge's own account - the line it logs when the bound ends
   * the turn it still holds - and then a turn handed after it: the backend runs
   * that only once nothing runs, which a turn the server never answered would
   * otherwise hold behind it for ever. That turn runs on a server of its own,
   * because one that ignored the stop is not reused: it still holds the prompt
   * the person stopped, and what it said next would land in the new turn.
   */
    const endedHere = (): string[] => logged.filter((line) => line.includes(`turn t1 was still open ${STOP_END_BOUND_MS} ms after the stop`));
    await until(() => endedHere().length > 0);
    // Said once, and it names the session, the turn, the wait and the pid it
    // ended: what an operator counting these has to read.
    expect(endedHere()).toHaveLength(1);
    const told = endedHere()[0] ?? '';
    expect(told).toMatch(/session \S+ turn t1 was still open/);
    // Not only the handle: the process the stop could not reach is gone. It is
    // the pid the line named, read back rather than assumed.
    const endedPid = Number(/server pid (\d+) never answered/.exec(told)?.[1]);
    expect(endedPid).toBeGreaterThan(0);
    const gone = (): boolean => { try { process.kill(endedPid, 0); return false; } catch { return true; } };
    await until(gone);
    begin(client, chatUri, 't2', 'hi');
    await until(() => actions(p, chatUri).some((e) => e.action.type === 'chat/turnComplete' && e.action.turnId === 't2'));
    // The turn after the stop runs on a server opened for it, never on the one
    // that went on holding the prompt.
    expect(spawns()).toBe(spawnsBefore + 1);
  } finally {
    clock.mockRestore();
  }
}, 15_000);

/** Every line a fixture server wrote to its `ACP_LOG`, as the objects they are. */
const requests = (logFile: string): Bag[] => (existsSync(logFile)
  ? readFileSync(logFile, 'utf8').split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as Bag)
  : []);

/** The pids of the servers that were sent a prompt carrying this text. */
const promptedOn = (logFile: string, text: string): number[] => requests(logFile)
  .filter((line) => line.method === 'session/prompt' && JSON.stringify(line.params).includes(`"text":${JSON.stringify(text)}`))
  .map((line) => Number(line.pid));

/** Whether a process on this host is still alive; a zombie is not. */
const alive = (pid: number): boolean => existsSync(`/proc/${pid}`)
  && !/^\d+ \(.*\) Z /su.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));

/**
 * #49338: a message typed after a Stop that the server ignored.
 *
 * The stop arms the code's own thirty-second bound, and the case does not wait
 * it out: the one timer of exactly that length is held here and fired once the
 * person has typed the next message behind the stopped turn.
 */
async function afterIgnoredStop(options: { args?: string[]; env?: Record<string, string>; killGraceMs?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-49338-'));
  const logFile = join(dir, 'requests.jsonl');
  const { client, peer: p, chatUri, starts } = await talking({ countStarts: true, logFile, ...options });
  begin(client, chatUri, 't1', 'deafen now');
  // The fixture's one word proves the prompt reached the server before the stop did.
  await until(() => types(p, chatUri).includes('chat/delta'));
  /*
   * The host's own first catalogue pass spawns servers too: a client's
   * `listSessions` joins that pass while it is out, and the count is taken
   * after it rather than after a guess.
   */
  await client.handle({ method: 'listSessions', params: { channel: 'ahp-root://' } });
  const spawnsBefore = readFileSync(starts, 'utf8').trim().split('\n').length;
  const oldPid = promptedOn(logFile, 'deafen now')[0];
  if (oldPid === undefined) throw new Error('the fixture server never reported the first prompt');

  const realSetTimeout = globalThis.setTimeout;
  let bound: (() => void) | undefined;
  const clock = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
    callback: (...args: unknown[]) => void, ms?: number, ...args: unknown[]
  ) => {
    if (ms === STOP_END_BOUND_MS && bound === undefined) {
      bound = () => { callback(...args); };
      return { unref: () => {} } as unknown as ReturnType<typeof setTimeout>;
    }
    return realSetTimeout(callback as never, ms as never, ...(args as never[]));
  }) as typeof setTimeout);
  return {
    client,
    peer: p,
    chatUri,
    logFile,
    oldPid,
    clock,
    spawnsBefore,
    spawns: (): number => readFileSync(starts, 'utf8').trim().split('\n').length,
    stop: (): void => {
      client.handle({
        method: 'dispatchAction',
        params: { channel: chatUri, action: { type: 'chat/turnCancelled', turnId: 't1', duration: 0 } },
      });
    },
    armed: (): boolean => bound !== undefined,
    fireBound: (): void => { bound?.(); },
  };
}

it('runs a message typed after an ignored stop once, on a server opened for it (#49338)', async () => {
  const run = await afterIgnoredStop();
  try {
    run.stop();
    await until(() => run.armed());
    // Typed after the Stop, while the stopped turn is still the one that stands.
    begin(run.client, run.chatUri, 't2', 'hi');
    expect(promptedOn(run.logFile, 'hi')).toEqual([]);
    run.fireBound();
    await until(() => actions(run.peer, run.chatUri).some((e) => e.action.type === 'chat/turnComplete' && e.action.turnId === 't2'));
    // Once, on a server of its own: never on the one that was let go.
    expect(promptedOn(run.logFile, 'hi')).toHaveLength(1);
    expect(promptedOn(run.logFile, 'hi')[0]).not.toBe(run.oldPid);
    expect(run.spawns()).toBe(run.spawnsBefore + 1);
    expect(actions(run.peer, run.chatUri).filter((e) => e.action.type === 'chat/turnComplete' && e.action.turnId === 't2')).toHaveLength(1);
  } finally {
    run.clock.mockRestore();
  }
}, 15_000);

it('never shows what the old server says while it is ended in the new turn (#49338)', async () => {
  const run = await afterIgnoredStop({ args: ['--says-on-close'] });
  try {
    run.stop();
    await until(() => run.armed());
    begin(run.client, run.chatUri, 't2', 'hi');
    run.fireBound();
    await until(() => actions(run.peer, run.chatUri).some((e) => e.action.type === 'chat/turnComplete' && e.action.turnId === 't2'));
    // The old server said its last word as it was closed ...
    await until(() => requests(run.logFile).some((line) => line.said === 'on close'));
    // ... and it is in no turn: the new turn's prose does not carry it.
    expect(prose(run.peer, run.chatUri)).not.toContain('one more thing');
    expect(promptedOn(run.logFile, 'hi')[0]).not.toBe(run.oldPid);
  } finally {
    run.clock.mockRestore();
  }
}, 15_000);

it.skipIf(process.platform === 'win32')('ends a server that ignores the polite ask by the hard kill, and the waiting message still runs once (#49338)', async () => {
  const run = await afterIgnoredStop({ args: ['--ignore-term'], killGraceMs: 100 });
  try {
    run.stop();
    await until(() => run.armed());
    begin(run.client, run.chatUri, 't2', 'hi');
    run.fireBound();
    await until(() => promptedOn(run.logFile, 'hi').length === 1);
    expect(promptedOn(run.logFile, 'hi')[0]).not.toBe(run.oldPid);
    await until(() => actions(run.peer, run.chatUri).some((e) => e.action.type === 'chat/turnComplete' && e.action.turnId === 't2'));
    // The old server is gone. It was never given the message: the running one is a server of its own.
    await until(() => !alive(run.oldPid));
    expect(promptedOn(run.logFile, 'hi')).toHaveLength(1);
    expect(run.spawns()).toBe(run.spawnsBefore + 1);
  } finally {
    run.clock.mockRestore();
  }
}, 15_000);

it.skipIf(process.platform !== 'linux')('starts the message after a stopped turn only once the old server has ended, with custody (#49338)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-49338-custody-'));
  const prefix = join(dir, 'child');
  const run = await afterIgnoredStop({
    // It ignores the polite signal too: only the stop's own kill grace ends it.
    args: ['--ignore-term'],
    killGraceMs: 200,
    env: { HAB_ACP_PID_PREFIX: prefix, HAB_ACP_SESSION_URI: 'ahp-session:/one' },
  });
  try {
    run.stop();
    await until(() => run.armed());
    begin(run.client, run.chatUri, 't2', 'hi');
    run.fireBound();
    await until(() => promptedOn(run.logFile, 'hi').length === 1);
    const next = promptedOn(run.logFile, 'hi')[0] as number;
    // A server of its own has the message, and the old one was gone before it got there.
    expect(next).not.toBe(run.oldPid);
    expect(alive(run.oldPid)).toBe(false);
    await until(() => actions(run.peer, run.chatUri).some((e) => e.action.type === 'chat/turnComplete' && e.action.turnId === 't2'));
    const record = JSON.parse(readFileSync(`${prefix}.custody`, 'utf8')) as Bag;
    expect(record.state).toBe('running');
    expect((record.child as Bag).pid).toBe(next);
    expect(run.spawns()).toBe(run.spawnsBefore + 1);
  } finally {
    run.clock.mockRestore();
  }
}, 20_000);

/*
 * Steering through the ACP v1 pre-standard `_session/steering` extension:
 * servers that advertise `_meta.steering.supported` receive `_session/steering`
 * into the running turn, and servers without steering support move the
 * steering message into the chat's queue so it runs after the active turn.
 */
it('steers a running turn via _session/steering when initialize advertises _meta.steering.supported', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-steer-'));
  const logFile = join(dir, 'requests.jsonl');
  const { client, peer: p, chatUri } = await talking({ args: ['--steering'], logFile });
  begin(client, chatUri, 't1', 'please wait');
  await until(() => types(p, chatUri).includes('chat/delta'));

  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 8, action: { type: 'chat/pendingMessageSet', kind: 'steering', id: 's1', message: { text: 'change course and finish', origin: { kind: 'user' } } } },
  });
  await until(() => actions(p, chatUri).some((e) => e.action.type === 'chat/turnComplete' && e.action.turnId === 't1'));

  expect(prose(p, chatUri)).toContain('|steered=change course and finish');
  expect(actions(p, chatUri).some((e) => e.action.type === 'chat/pendingMessageRemoved' && e.action.kind === 'steering' && e.action.id === 's1')).toBe(true);
  const sent = readFileSync(logFile, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as { method?: string; params?: Record<string, unknown> })
    .filter((one) => one.method === '_session/steering');
  expect(sent).toHaveLength(1);
  expect(sent[0]?.params).toMatchObject({
    prompt: [{ type: 'text', text: 'change course and finish' }],
    _meta: { steering: { idleBehavior: 'promptRequired' } },
  });
});

it('detects steering advertised under agentCapabilities._meta.steering.supported', async () => {
  const { client, peer: p, chatUri } = await talking({ args: ['--steering-cap-meta'] });
  begin(client, chatUri, 't1', 'please wait');
  await until(() => types(p, chatUri).includes('chat/delta'));

  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 8, action: { type: 'chat/pendingMessageSet', kind: 'steering', id: 's1', message: { text: 'cap meta finish', origin: { kind: 'user' } } } },
  });
  await until(() => actions(p, chatUri).some((e) => e.action.type === 'chat/turnComplete' && e.action.turnId === 't1'));

  expect(prose(p, chatUri)).toContain('|steered=cap meta finish');
});

it('runs a steering message as the next turn when _session/steering returns promptRequired', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-steer-pr-'));
  const logFile = join(dir, 'requests.jsonl');
  const { client, peer: p, chatUri } = await talking({ args: ['--steering', '--steering-outcome=promptRequired'], logFile });
  begin(client, chatUri, 't1', 'please wait');
  await until(() => types(p, chatUri).includes('chat/delta'));

  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 8, action: { type: 'chat/pendingMessageSet', kind: 'steering', id: 's1', message: { text: 'follow up', origin: { kind: 'user' } } } },
  });
  await until(() => finished(p, chatUri, 2));

  const starts = actions(p, chatUri).filter((e) => e.action.type === 'chat/turnStarted');
  expect(starts).toHaveLength(2);
  expect((starts[1]?.action.message as { text?: string } | undefined)?.text).toBe('follow up');
  const steerCalls = readFileSync(logFile, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as { method?: string })
    .filter((one) => one.method === '_session/steering');
  expect(steerCalls).toHaveLength(1);
});

it('falls back to the queue when _session/steering fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-steer-fail-'));
  const logFile = join(dir, 'requests.jsonl');
  const warnings: string[] = [];
  const { client, peer: p, chatUri } = await talking({
    args: ['--steering', '--steering-fails'],
    logFile,
    log: (line) => { warnings.push(line); },
  });
  begin(client, chatUri, 't1', 'pausego');
  await until(() => types(p, chatUri).includes('chat/delta'));

  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 8, action: { type: 'chat/pendingMessageSet', kind: 'steering', id: 's1', message: { text: 'queued after error', origin: { kind: 'user' } } } },
  });
  await until(() => actions(p, chatUri).some((e) => e.action.type === 'chat/pendingMessageSet' && e.action.kind === 'queued' && e.action.id === 's1'));
  expect(warnings.some((line) => line.includes('_session/steering failed'))).toBe(true);

  writeFileSync(`${logFile}.go`, '');
  await until(() => finished(p, chatUri, 2));
  const starts = actions(p, chatUri).filter((e) => e.action.type === 'chat/turnStarted');
  expect(starts).toHaveLength(2);
  expect((starts[1]?.action.message as { text?: string } | undefined)?.text).toBe('queued after error');
});

/** hh #39624: a message offered to one running turn is answered, never moved to the queue. */
it.each([
  { name: 'returned when the server takes no steering', args: [], answer: 'returned' },
  { name: 'returned when the server wants a prompt', args: ['--steering', '--steering-outcome=promptRequired'], answer: 'returned' },
  { name: 'returned when the server could not apply it', args: ['--steering', '--steering-outcome=failed'], answer: 'returned' },
  { name: 'unclear when the server answers something else', args: ['--steering', '--steering-outcome=odd'], answer: 'unclear' },
  { name: 'unclear when the request fails', args: ['--steering', '--steering-fails'], answer: 'unclear' },
  { name: 'taken when the server put it in', args: ['--steering'], answer: 'taken' },
])('an offered message is $name', async ({ args, answer }) => {
  const logFile = join(mkdtempSync(join(tmpdir(), 'ahpd-acp-steer-into-')), 'requests.jsonl');
  const { client, peer: p, chatUri } = await talking({ args, logFile });
  begin(client, chatUri, 't1', answer === 'taken' ? 'please wait' : 'pausego');
  await until(() => types(p, chatUri).includes('chat/delta'));
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 8, action: { type: 'chat/pendingMessageSet', kind: 'steering', id: 's1',
      message: { text: 'offered, please finish', origin: { kind: 'user' }, _meta: { 'ahpd.steerInto': 't1' } } } },
  });
  if (answer !== 'taken') writeFileSync(`${logFile}.go`, '');
  // The server's answer may come after the turn's end, and the message with it.
  await until(() => finished(p, chatUri, 1) && types(p, chatUri).includes('chat/pendingMessageRemoved'));
  const said = actions(p, chatUri).map((e) => e.action);
  expect(said.filter((one) => one.type === 'chat/pendingMessageRemoved').map((one) => (one._meta as Record<string, unknown> | undefined)?.['ahpd.notTaken'] ?? 'taken')).toEqual([answer]);
  expect(said.some((one) => one.type === 'chat/pendingMessageSet' && one.kind === 'queued')).toBe(false);
  expect(said.filter((one) => one.type === 'chat/turnStarted')).toHaveLength(1);
});

it('queues steering messages in order when the server does not advertise steering support', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-acp-steer-queue-'));
  const logFile = join(dir, 'requests.jsonl');
  const { client, peer: p, chatUri } = await talking({ logFile });
  begin(client, chatUri, 't1', 'pausego');
  await until(() => types(p, chatUri).includes('chat/delta'));

  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 8, action: { type: 'chat/pendingMessageSet', kind: 'steering', id: 's1', message: { text: 'first follow up', origin: { kind: 'user' } } } },
  });
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 9, action: { type: 'chat/pendingMessageSet', kind: 'steering', id: 's2', message: { text: 'second follow up', origin: { kind: 'user' } } } },
  });
  await until(() => actions(p, chatUri).some((e) => e.action.type === 'chat/pendingMessageSet' && e.action.kind === 'queued' && e.action.id === 's2'));

  // Never sent `_session/steering`, and both messages sit cleanly in the queue.
  const snap = (await client.handle({ method: 'subscribe', params: { channel: chatUri } })) as {
    snapshot: { state: { steeringMessage?: unknown; queuedMessages?: { id: string }[] } };
  };
  expect(snap.snapshot.state.steeringMessage).toBeUndefined();
  expect(snap.snapshot.state.queuedMessages?.map((one) => one.id)).toEqual(['s1', 's2']);

  writeFileSync(`${logFile}.go`, '');
  await until(() => finished(p, chatUri, 3));
  const starts = actions(p, chatUri).filter((e) => e.action.type === 'chat/turnStarted');
  expect(starts.map((e) => (e.action.message as { text?: string } | undefined)?.text)).toEqual(['pausego', 'first follow up', 'second follow up']);
  const steerCalls = readFileSync(logFile, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as { method?: string })
    .filter((one) => one.method === '_session/steering');
  expect(steerCalls).toHaveLength(0);
});

it('runs a steering message immediately as a turn when nothing is running', async () => {
  const { client, peer: p, chatUri } = await talking();
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 8, action: { type: 'chat/pendingMessageSet', kind: 'steering', id: 's1', message: { text: 'now', origin: { kind: 'user' } } } },
  });
  await until(() => ended(p, chatUri));

  const starts = actions(p, chatUri).filter((e) => e.action.type === 'chat/turnStarted');
  expect(starts).toHaveLength(1);
  expect((starts[0]?.action.message as { text?: string } | undefined)?.text).toBe('now');
});

it('stops nothing on a cancel that names no turn', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'please wait');
  await until(() => types(p, chatUri).includes('chat/delta'));

  // A stop stops the turn it names: one naming none is said as sent, and the
  // running turn is still there for the stop that names it.
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/turnCancelled', turnId: '', duration: 0 } },
  });
  await until(() => types(p, chatUri).includes('chat/turnCancelled'));
  const before = types(p, chatUri).length;
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/turnCancelled', turnId: 't1', duration: 0 } },
  });
  // A turn handed after the stop runs once the backend has let the stopped one go.
  begin(client, chatUri, 't2', 'hi');
  await until(() => actions(p, chatUri).slice(before).some((e) => e.action.type === 'chat/turnComplete' && e.action.turnId === 't2'));

  const said = actions(p, chatUri).filter((e) => e.action.type === 'chat/turnCancelled');
  expect(said.map((e) => e.action.turnId)).toEqual(['', 't1']);
});

it('says no activity while a turn thinks, runs a tool and answers', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', 'think then tool');
  await until(() => ended(p, chatUri));

  // A chat's activity is a wait before its turn can run, as VS Code's host
  // says one; this turn's work is in its own parts.
  const said = [...actions(p, chatUri), ...actions(p, uri)]
    .filter((e) => (e.action.type === 'chat/activityChanged' || e.action.type === 'session/activityChanged') && e.action.activity !== undefined);
  expect(said).toEqual([]);
});

it("runs a !command in the host's shell rather than asking the server", async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', '!echo acp-ran-it');
  await until(() => ended(p, chatUri));

  // The host's shell, not the ACP server: one tool call named `terminal`,
  // completed with what the shell printed, as the host's local command.
  const start = actions(p, chatUri).find((e) => e.action.type === 'chat/toolCallStart');
  expect(start?.action).toMatchObject({ toolName: 'terminal' });
  const completed = actions(p, chatUri).find((e) => e.action.type === 'chat/toolCallComplete');
  expect((completed?.action.result as { success: boolean }).success).toBe(true);
  expect(JSON.stringify(completed?.action.result)).toContain('acp-ran-it');
  // The turn closes, so a client does not keep it open.
  expect(types(p, chatUri)).toContain('chat/turnComplete');

  // And in the snapshot, not only in the stream, with the call finished rather
  // than left `running` for a client that subscribed afterwards.
  const kept = (await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { turns: { responseParts: { kind?: string; toolCall?: { toolName: string; status: string } }[] }[] } };
  }).snapshot.state.turns;
  expect(kept.at(-1)?.responseParts[0]?.kind).toBe('toolCall');
  expect(kept.at(-1)?.responseParts[0]?.toolCall?.toolName).toBe('terminal');
  expect(kept.at(-1)?.responseParts[0]?.toolCall?.status).toBe('completed');
});

/*
 * A command sent as a turn while a turn runs is taken, as a question is: said
 * at once, it takes the running turn's place as the reducer replaces the active
 * turn, and the host runs it at once as its local command, with the turn in
 * front of it still waiting on its server, as the reference host runs its
 * local commands ahead of the admission a question waits on.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/chatContributions/localCommand/localCommandContribution.ts#L14-L41
 */
it('runs a !command sent as a turn during a turn at once, in that turn\'s place', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', 'hold it');
  await until(() => types(p, uri).includes('session/inputNeededSet'));
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 6, action: { type: 'chat/turnStarted', turnId: 't2', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: '!echo acp-took' } } },
  });
  await until(() => actions(p, chatUri).some((e) => e.action.type === 'chat/turnComplete' && e.action.turnId === 't2'));
  const took = actions(p, chatUri).filter((e) => e.origin?.clientSeq === 6);
  expect(took.map((e) => (e as Note & { rejectionReason?: string }).rejectionReason)).toEqual([undefined]);
  expect(took[0]?.action).toMatchObject({ type: 'chat/turnStarted', turnId: 't2' });
  const completed = actions(p, chatUri).find((e) => e.action.type === 'chat/toolCallComplete' && e.action.turnId === 't2');
  expect(JSON.stringify(completed?.action.result)).toContain('acp-took');
  // The turn it took the place of is in no history.
  const held = (await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { turns: { id: string }[] } };
  }).snapshot.state;
  expect(held.turns.map((turn) => turn.id)).toEqual(['t2']);
});

/*
 * A command that waits its turn is queued, and runs as the queued message's
 * turn once the one in front of it ends.
 */
it('runs a !command queued behind a turn once that turn ends', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', 'hold it');
  await until(() => types(p, uri).includes('session/inputNeededSet'));
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, clientSeq: 7, action: { type: 'chat/pendingMessageSet', kind: 'queued', id: 't2', message: { origin: { kind: 'user' }, text: '!echo acp-queued' } } },
  });
  await until(() => types(p, chatUri).includes('chat/pendingMessageSet'));
  const answers = () => actions(p, chatUri).filter((e) => e.origin?.clientSeq === 7);
  expect(answers().map((e) => e.action)).toEqual([
    expect.objectContaining({ type: 'chat/pendingMessageSet', kind: 'queued', id: 't2' }),
  ]);

  client.handle({
    method: 'dispatchAction',
    params: {
      channel: chatUri,
      action: { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-hold', approved: true },
    },
  });
  await until(() => finished(p, chatUri, 2));
  // Once: the turn the command runs as is the queued message's.
  expect(actions(p, chatUri).some((e) => e.action.type === 'chat/turnStarted' && e.action.queuedMessageId === 't2')).toBe(true);
  expect(answers()).toHaveLength(1);
});

/** A client's queued message, as `chat/pendingMessageSet` names it. */
const queue = (client: Awaited<ReturnType<typeof talking>>['client'], chatUri: string, id: string, text: string): Promise<unknown> =>
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/pendingMessageSet', kind: 'queued', id, message: { text, origin: { kind: 'user' } } } },
  });

/** The queued message each turn started from, in the order the turns started. */
const startedFrom = (p: ReturnType<typeof peer>, chatUri: string): unknown[] => actions(p, chatUri)
  .filter((e) => e.action.type === 'chat/turnStarted').map((e) => e.action.queuedMessageId);

/*
 * A failed turn starts nothing behind it, as the reference host drains its
 * queue after a success alone, and a client taking a message back while nothing
 * runs starts the head.
 * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L55-L90
 */
it('starts nothing behind a failed turn, and the head once a client takes a message back', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', 'hold it erroratend');
  await until(() => types(p, uri).includes('session/inputNeededSet'));
  await queue(client, chatUri, 'waiting', 'second');
  await queue(client, chatUri, 'later', 'third');
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-hold', approved: true } },
  });
  await until(() => types(p, chatUri).includes('chat/error'));
  expect(startedFrom(p, chatUri)).toEqual([undefined]);

  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/pendingMessageRemoved', kind: 'queued', id: 'waiting' } },
  });
  await until(() => startedFrom(p, chatUri).length === 2);
  expect(startedFrom(p, chatUri)).toEqual([undefined, 'later']);
  await until(() => finished(p, chatUri, 1));
});

/*
 * A failed send with a message waiting says so on its error and starts nothing
 * behind it: a held queue must never be invisible, and a backend failure must
 * not get every queued message thrown at it (#41279).
 */
it('says a message is waiting after a failed send, and starts nothing until the person acts', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', 'hold it erroratend');
  await until(() => types(p, uri).includes('session/inputNeededSet'));
  await queue(client, chatUri, 'waiting', 'second');
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/toolCallConfirmed', turnId: 't1', toolCallId: 'call-hold', approved: true } },
  });
  await until(() => types(p, chatUri).includes('chat/error'));
  // The error says what waits, so the held queue is not invisible.
  const failed = actions(p, chatUri).map((one) => one.action)
    .find((action) => action.type === 'chat/error' && action.turnId === 't1');
  const message = String(((failed?.part as Bag | undefined)?.error as Bag | undefined)?.message ?? '');
  expect(message).toContain('1 message waiting: send it or discard it');
  // Nothing started behind the failure.
  expect(startedFrom(p, chatUri)).toEqual([undefined]);
  // Taking it back leaves nothing queued, and still starts nothing.
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/pendingMessageRemoved', kind: 'queued', id: 'waiting' } },
  });
  await until(async () => ((((await chatNow(client, chatUri)) as Bag).queuedMessages as unknown[] | undefined) ?? []).length === 0);
  expect(startedFrom(p, chatUri)).toEqual([undefined]);
});

/*
 * A client's reorder while nothing runs runs the reference host's drain, which
 * starts the head of a queue a stop left waiting.
 * https://github.com/microsoft/vscode/blob/a4e689ae13ef7a1fe9b515656b51c9be7c274294/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L71-L90
 */
it('starts the head once a client reorders a stopped turn\'s queue', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'please wait');
  await until(() => types(p, chatUri).includes('chat/delta'));
  await queue(client, chatUri, 'waiting', 'second');
  await queue(client, chatUri, 'later', 'third');
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/turnCancelled', turnId: 't1', duration: 0 } },
  });
  await until(() => types(p, chatUri).includes('chat/turnCancelled'));
  expect(startedFrom(p, chatUri)).toEqual([undefined]);

  await client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/queuedMessagesReordered', order: ['later', 'waiting'] } },
  });
  // The head starts, and the turn behind it may start before this looks: wait for the order, not a count that passes.
  await until(() => startedFrom(p, chatUri).length >= 3);
  expect(startedFrom(p, chatUri)).toEqual([undefined, 'later', 'waiting']);
  await until(() => finished(p, chatUri, 3));
});

/**
 * The status the catalogue announced as a turn ended.
 *
 * The first row carrying a status said after the action of `type` that ended
 * turn `turnId`, or the first such action where no turn is named, once that
 * row is said: the row a client's list is left with when nothing else about
 * the session moves. A running session's moves are said together once they
 * have been quiet for 100 ms, as VS Code's host flushes a session marked dirty.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentHostStateManager.ts#L212-L330
 */
const statusAtEnd = async (p: ReturnType<typeof peer>, uri: string, chatUri: string, type: string, turnId?: string): Promise<unknown> => {
  const rowAfter = () => {
    const at = p.notes.findIndex((n) => n.method === 'action'
      && (n.params as Note).channel === chatUri
      && (n.params as Note).action.type === type
      && (turnId === undefined || (n.params as Note).action.turnId === turnId));
    // By id: the row is published under the provider's name, whatever the
    // client created the session as.
    return at < 0 ? undefined : p.notes.slice(at + 1).find((n) => n.method === 'root/sessionSummaryChanged'
      && idOf((n.params as { session: string }).session) === idOf(uri)
      && (n.params as { changes: { status?: unknown } }).changes.status !== undefined);
  };
  await until(() => rowAfter() !== undefined);
  const status = (rowAfter()?.params as { changes: { status?: unknown } } | undefined)?.changes.status;
  // Without the read bit, which is the person's and not the turn's.
  return typeof status === 'number' ? status & ~Status.IsRead : status;
};

it('announces the session idle with the turnComplete that ends its turn', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', 'hi');
  await until(() => ended(p, chatUri));
  expect(await statusAtEnd(p, uri, chatUri, 'chat/turnComplete')).toBe(Status.Idle);
});

it('announces the session idle with the turnCancelled that ends its turn', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', 'please wait');
  await until(() => types(p, chatUri).includes('chat/delta'));
  client.handle({
    method: 'dispatchAction',
    params: { channel: chatUri, action: { type: 'chat/turnCancelled', turnId: 't1', duration: 0 } },
  });
  await until(() => types(p, chatUri).includes('chat/turnCancelled'));
  expect(await statusAtEnd(p, uri, chatUri, 'chat/turnCancelled')).toBe(Status.Idle);
});

it('announces the session failed with the chat/error that ends its turn', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', 'fail');
  await until(() => types(p, chatUri).includes('chat/error'));
  expect(types(p, chatUri)).toContain('chat/error');
  expect(await statusAtEnd(p, uri, chatUri, 'chat/error')).toBe(Status.Error);
});

it('announces the session idle with the turnComplete that ends a !command', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  // A first message the agent answers, which announces the session: one made
  // fresh is provisional until its first send, as VS Code's host keeps it.
  // https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/agentService.ts#L10835-L10841
  begin(client, chatUri, 't1', 'hi');
  expect(await statusAtEnd(p, uri, chatUri, 'chat/turnComplete', 't1')).toBe(Status.Idle);
  const command = 't2';
  begin(client, chatUri, command, '!echo acp-ran-it');
  await until(() => types(p, chatUri).filter((type) => type === 'chat/turnComplete').length === 2);
  /*
   * The status a client's list holds once the command's moves were quiet:
   * idle, whether the command's running was said or its moves were coalesced
   * into a row that says only what moved since the last one said. Read from
   * the session's announcement and every row after it, as a list holds them.
   */
  const told = () => p.notes.filter((n) => (n.method === 'root/sessionSummaryChanged'
    && idOf((n.params as { session: string }).session) === idOf(uri))
    || (n.method === 'root/sessionAdded' && idOf((n.params as { summary: { resource: string } }).summary.resource) === idOf(uri)));
  const commandEnd = p.notes.findIndex((n) => n.method === 'action' && (n.params as Note).channel === chatUri
    && (n.params as Note).action.type === 'chat/turnComplete' && (n.params as Note).action.turnId === command);
  await until(() => p.notes.slice(commandEnd + 1).some((n) => told().includes(n)));
  const held = told()
    .map((n) => (n.params as { summary?: { status?: unknown } }).summary?.status ?? (n.params as { changes?: { status?: unknown } }).changes?.status)
    .filter((status) => typeof status === 'number')
    .at(-1) as number;
  expect(held & ~Status.IsRead).toBe(Status.Idle);
});

/**
 * The turn the server stopped it with, as the error a client was given.
 *
 * `end_turn` is the answer and is in here as the case the others are read
 * against: one fixture case per stop reason the protocol names.
 */
const stoppedWith = async (reason: string, cutTurns?: 'error' | 'complete'): Promise<{ type?: string | undefined; error?: Bag }> => {
  const { client, peer: p, chatUri } = await talking(cutTurns === undefined ? {} : { cutTurns });
  begin(client, chatUri, 't1', `tell me something stop=${reason}`);
  await until(() => ended(p, chatUri) || types(p, chatUri).includes('chat/error'));
  const part = actions(p, chatUri).find((e) => e.action.type === 'chat/error')?.action.part as
    { error?: Bag } | undefined;
  return { type: types(p, chatUri).at(-1), ...(part === undefined ? {} : { error: part.error }) };
};

it('ends a turn the server stopped for its own reasons as an error naming the reason', async () => {
  for (const reason of ['max_tokens', 'max_turn_requests', 'refusal']) {
    const stopped = await stoppedWith(reason);
    // Not a finished answer: a turn that stopped early is not what was asked
    // for, and AHP has no field saying a completed turn was cut short.
    expect(stopped.type).toBe('chat/error');
    // The reason is the error's type, so a client can tell the three apart
    // without reading the sentence.
    expect(stopped.error?.errorType).toBe(reason);
    expect(String(stopped.error?.message)).not.toBe('');
  }
});

/*
 * A record whose `cutTurns` is `complete` completes them, as VS Code's agents
 * complete a turn the model ended at a limit or by declining.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeMapSessionEvents.ts#L568-L576
 */
it('completes a turn the server stopped at a limit or by declining when the record says cutTurns complete', async () => {
  for (const reason of ['max_tokens', 'max_turn_requests', 'refusal']) {
    expect((await stoppedWith(reason, 'complete')).type).toBe('chat/turnComplete');
  }
});

it('completes an end_turn, and words a refusal as the agent declining', async () => {
  expect((await stoppedWith('end_turn')).type).toBe('chat/turnComplete');
  // A refusal is the agent declining, and its sentence says so.
  expect(String((await stoppedWith('refusal')).error?.message)).toContain('declined');
});

it('ends a turn whose prompt failed as a failed send, in the failure\'s own words', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'tell me something erroratend');
  await until(() => types(p, chatUri).includes('chat/error'));
  const part = actions(p, chatUri).find((e) => e.action.type === 'chat/error')?.action.part as { error?: Bag } | undefined;
  expect(part?.error).toEqual({ errorType: 'sendFailed', message: expect.stringContaining('the model gave up at the end') });
});

it.each([
  { name: 'reset and period', data: { period: 'seven_day', resetAt: '2026-11-27T14:00:00.000Z', privateDetail: 'redact' },
    expected: { period: 'seven_day', resetAt: '2026-11-27T14:00:00.000Z' } },
  { name: 'no reset information', data: {}, expected: {} },
  { name: 'invalid reset information', data: { resetAt: '2026-02-30T00:00:00Z' }, expected: undefined },
])('publishes one Claude usage failure with $name', async ({ data, expected }) => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', `claudeerror ${JSON.stringify([data])}`);
  await until(() => types(p, chatUri).includes('chat/error'));
  const failures = actions(p, chatUri).filter((event) => event.action.type === 'chat/error');
  expect(failures).toHaveLength(1);
  const part = failures[0]?.action.part;
  if (expected === undefined) {
    expect(part).toEqual({ kind: 'error', error: {
      errorType: 'sendFailed', message: expect.stringContaining('private provider error and account'),
    } });
  } else {
    expect(part).toEqual({ kind: 'error', error: {
      errorType: 'sendFailed', message: 'The agent reached its usage limit.',
      _meta: { 'ag.acpError': { code: -32603, usageLimit: expected } },
    } });
  }
});

// #40639: generic-error and mock-backend queue tests miss the real ACP error
// envelope, and a resumable flag without a backend retry leaves work held forever.
it('retries a confirmed quota failure as the same turn before queued work', async () => {
  const { client, peer: p, chatUri } = await talking();
  begin(client, chatUri, 't1', 'quotaonce');
  await until(() => types(p, chatUri).includes('chat/error'));
  const failure = actions(p, chatUri).find((e) => e.action.type === 'chat/error')?.action.part;
  expect(failure).toEqual({ kind: 'error', resumable: true, error: {
    errorType: 'sendFailed', message: expect.stringContaining('quota reached'),
    _meta: { 'ag.acpError': { code: -32603, codex_error_info: 'usage_limit_exceeded' } },
  } });
  await client.handle({ method: 'dispatchAction', params: { channel: chatUri, action: {
    type: 'chat/pendingMessageSet', kind: 'queued', id: 'q1',
    message: { text: 'after the retry', origin: { kind: 'user' } },
  } } });
  // Said once the session row holds it (#40764).
  await until(() => actions(p, chatUri).some((e) => e.action.type === 'chat/pendingMessageSet' && e.action.id === 'q1'));
  const state = async () => ((await client.handle({ method: 'subscribe', params: { channel: chatUri } })) as {
    snapshot: { state: ChatState };
  }).snapshot.state;
  expect((await state()).queuedMessages?.map((one) => one.id)).toEqual(['q1']);
  expect(types(p, chatUri).filter((one) => one === 'chat/turnStarted')).toHaveLength(1);
  await client.handle({ method: 'dispatchAction', params: { channel: chatUri, action: { type: 'chat/turnResume', turnId: 't1' } } });
  await until(() => finished(p, chatUri, 2));
  const completed = actions(p, chatUri).filter((one) => one.action.type === 'chat/turnComplete');
  expect(completed[0]?.action.turnId).toBe('t1');
  const final = await state();
  expect(final.turns.map((one) => one.message.text)).toEqual(['quotaonce', 'after the retry']);
  expect(final.turns.filter((one) => one.id === 't1')).toHaveLength(1);
  expect(final.turns[0]?.duration).toBe(completed[0]?.action.duration);
  expect(final.queuedMessages ?? []).toEqual([]);
});

it('completes a turn whose stop reason this bridge does not know', async () => {
  // The protocol will name reasons a bridge built before it has not heard of,
  // and a stop it cannot describe is better read as an answer.
  expect((await stoppedWith('something_newer')).type).toBe('chat/turnComplete');
});

/** The title a client subscribed to the session reads, and how it came to be. */
const named = async (
  client: Awaited<ReturnType<typeof talking>>['client'],
  p: ReturnType<typeof peer>,
  uri: string,
): Promise<{ last: string; said: unknown[] }> => {
  const snapshot = await client.handle({ method: 'subscribe', params: { channel: uri } }) as {
    snapshot: { state: { title: string } };
  };
  return {
    last: snapshot.snapshot.state.title,
    said: actions(p, uri).filter((e) => e.action.type === 'session/titleChanged').map((e) => e.action.title),
  };
};

it('titles a session after the first line of what was said', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', 'Fix the build\nand the tests');
  await until(() => ended(p, chatUri));

  // One line, and the line is the first one: a row that carries the rest of
  // the message is a row drawn as a paragraph.
  const title = await named(client, p, uri);
  expect(title.said).toEqual(['Fix the build']);
  expect(title.last).toBe('Fix the build');
});

it('titles a session a command opened with the command, until its first message replaces it', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', '!echo acp-ran-it');
  await until(() => finished(p, chatUri, 1));
  // A provisional title, as VS Code's host seeds one from a local command.
  expect((await named(client, p, uri)).last).toBe('echo acp-ran-it');

  begin(client, chatUri, 't2', 'Fix the build');
  await until(() => finished(p, chatUri, 2));
  const title = await named(client, p, uri);
  expect(title.said).toEqual(['echo acp-ran-it', 'Fix the build']);
  expect(title.last).toBe('Fix the build');
});

it('keeps a one-line message of seventy characters whole', async () => {
  const line = 'a'.repeat(70);
  const { client, peer: p, uri, chatUri } = await talking();
  begin(client, chatUri, 't1', line);
  await until(() => ended(p, chatUri));

  expect((await named(client, p, uri)).last).toBe(line);
});

it('lets the agent replace the title the first message gave', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  // `name` is the fixture's script for a `session_info_update`, which is what
  // an agent says instead of answering.
  begin(client, chatUri, 't1', 'name this one');
  await until(() => ended(p, chatUri));

  const title = await named(client, p, uri);
  expect(title.said).toEqual(['name this one', 'Naming the work']);
  expect(title.last).toBe('Naming the work');
});

it('keeps a person\'s name when the agent offers one afterwards', async () => {
  const { client, peer: p, uri, chatUri } = await talking();
  await client.handle({
    method: 'dispatchAction',
    params: { channel: uri, action: { type: 'session/titleChanged', title: 'Mine, thanks' } },
  });
  begin(client, chatUri, 't1', 'name this one');
  await until(() => ended(p, chatUri));

  // A name somebody chose is not the agent's to replace, so the one title on
  // the wire is the person's.
  const title = await named(client, p, uri);
  expect(title.said).toEqual(['Mine, thanks']);
  expect(title.last).toBe('Mine, thanks');
});

/*
 * #38705: a turn is the chat's running turn once its prompt begins.
 *
 * The host takes a turn the moment a client says one, before the server is even
 * brought up, and it used to publish that as `activeTurn`. A server that never
 * comes up therefore left every reader - `hab ps`, the wake driver, a person's
 * window - told a turn was running that nothing could end: on 2026-11-26 two
 * seats sat behind such a turn for 38 and 50 minutes, and cycling their host
 * child did not clear it because the claim lives in the host process. What a
 * client is shown as `activeTurn` is now the prompt, never the claim alone.
 */

/** The chat as a client reads it back, which is where `activeTurn` is published. */
const chatNow = async (
  client: Awaited<ReturnType<typeof talking>>['client'],
  chatUri: string,
): Promise<{ activeTurn?: { id?: string } }> =>
  ((await client.handle({ method: 'subscribe', params: { channel: chatUri } })) as {
    snapshot: { state: { activeTurn?: { id?: string } } };
  }).snapshot.state;

it('shows a turn as running once its prompt began', async () => {
  const { client, chatUri } = await talking();
  // The fixture holds this prompt until a cancel, so the running turn is readable.
  begin(client, chatUri, 't-held', 'elicitcancel');
  await until(async () => (await chatNow(client, chatUri)).activeTurn !== undefined);
  expect((await chatNow(client, chatUri)).activeTurn?.id).toBe('t-held');
});

it.concurrent('ends a turn whose re-opened server never answers, rather than showing it as running', async ({ expect, onTestFinished }) => {
  /*
   * The bound the turn waits on, `BOUND`: longer than a fixture's own boot on
   * a loaded host, and the only way to watch a failure a person would
   * otherwise wait an hour for. Nothing else in the case depends on its length
   * but the silent server's life, which outlasts it.
   */
  const { client, peer: p, chatUri, path } = await talking({ silentAfterStart: true, startAnswerMs: BOUND, finished: onTestFinished });
  // The child dies mid-turn, as the live seat's did; that turn ends as its own failure.
  begin(client, chatUri, 't-die', 'die');
  const over = (): boolean => types(p, chatUri)
    .some((type) => type === 'chat/turnComplete' || type === 'chat/turnCancelled' || type === 'chat/error');
  await until(over);
  // The host drops a connection when its child ends, but on an event rather than on the turn's own
  // ending: settle that event before the next prompt, or this case measures the race between the two
  // (a known separate defect - a prompt written into a pipe already dead) instead of the handshake.
  await new Promise((r) => { setTimeout(r, 300); });
  // From here every start stays alive and says nothing, so the next prompt re-opens onto a server
  // that never answers its handshake.
  writeFileSync(join(path, 'armed'), '');
  begin(client, chatUri, 't-hang', 'hello');
  const failed = (): Bag | undefined => actions(p, chatUri)
    .map((one) => one.action)
    .find((action) => action.type === 'chat/error' && action.turnId === 't-hang');
  await until(() => failed() !== undefined, BOUND + WAIT_MS);
  // The re-open really happened - more than the one start the session was made with - and the turn it
  // was for ended by its own name rather than being left running. The count is not pinned: a server
  // that never answers is retried, and how many attempts fit in the window is the host's business.
  expect(readFileSync(join(path, 'starts'), 'utf8').trim().split('\n').length).toBeGreaterThan(1);
  const message = String(((failed()?.part as Bag | undefined)?.error as Bag | undefined)?.message ?? '');
  expect(message).toContain(`sent nothing for ${BOUND} ms during the handshake`);
  expect(message).toContain('nothing ran');
  // And a reader is not told a turn runs that nothing will finish.
  expect((await chatNow(client, chatUri)).activeTurn).toBeUndefined();
  // Disarmed before the session is disposed, so the connections the teardown
  // opens are answered by the fixture rather than waiting out the silence.
  unlinkSync(join(path, 'armed'));
}, BOUND + 20_000);

it.concurrent('a server that never opens holds its queue, and the messages run in order once it opens again (#49338)', async ({ expect, onTestFinished }) => {
  const { client, peer: p, chatUri, path } = await talking({ silentAfterStart: true, startAnswerMs: BOUND, finished: onTestFinished });
  // The child dies mid-turn, so the next prompt re-opens the server.
  begin(client, chatUri, 't-die', 'die');
  await until(() => types(p, chatUri).some((type) => type === 'chat/error'));
  await new Promise((r) => { setTimeout(r, 300); });
  // From here every start stays alive and says nothing, so the next prompt
  // re-opens onto a server that never answers.
  writeFileSync(join(path, 'armed'), '');
  const queuedNow = async (): Promise<string[]> => {
    const state = (await chatNow(client, chatUri)) as unknown as Bag;
    return (Array.isArray(state.queuedMessages) ? state.queuedMessages as Bag[] : [])
      .map((one) => String(one.id));
  };
  const startedQueued = (): string[] => startedFrom(p, chatUri)
    .filter((id): id is string => typeof id === 'string');
  begin(client, chatUri, 't-hang', 'hello');
  await until(async () => (await chatNow(client, chatUri)).activeTurn?.id === 't-hang');
  // Two messages arrive while that turn runs, so they wait in the chat's queue.
  await queue(client, chatUri, 'wait-one', 'first message');
  await queue(client, chatUri, 'wait-two', 'second message');
  await until(async () => (await queuedNow()).length === 2);
  expect(await queuedNow()).toEqual(['wait-one', 'wait-two']);
  const failed = (): Bag | undefined => actions(p, chatUri)
    .map((one) => one.action)
    .find((action) => action.type === 'chat/error' && action.turnId === 't-hang');
  await until(() => failed() !== undefined, BOUND + WAIT_MS);
  const error = (failed()?.part as Bag | undefined)?.error as Bag | undefined;
  // 1) A failed backend holds the queue: both messages still stand, none was started.
  await new Promise((r) => { setTimeout(r, 300); });
  expect(await queuedNow()).toEqual(['wait-one', 'wait-two']);
  expect(startedQueued()).toEqual([]);
  // 2) The failure says how many messages wait behind it, and is typed a failed
  // send, not a bound the host starts the queue behind.
  expect(error?.errorType).toBe('sendFailed');
  expect(String(error?.message ?? '')).toContain('2 messages waiting');
  // Once a server opens again, a third message starts the queue from the front:
  // first, second, third, each once.
  unlinkSync(join(path, 'armed'));
  await queue(client, chatUri, 'wait-three', 'third message');
  await until(() => startedQueued().length >= 3, 3 * BOUND + WAIT_MS);
  await until(async () => (await queuedNow()).length === 0
    && (await chatNow(client, chatUri)).activeTurn === undefined, 3 * BOUND + WAIT_MS);
  expect(startedQueued()).toEqual(['wait-one', 'wait-two', 'wait-three']);
  expect(await queuedNow()).toEqual([]);
  for (const id of ['wait-one', 'wait-two', 'wait-three']) {
    const turnId = actions(p, chatUri)
      .find((one) => one.action.type === 'chat/turnStarted' && one.action.queuedMessageId === id)?.action.turnId;
    expect(turnId).toBeDefined();
    expect(actions(p, chatUri).some((one) => one.action.type === 'chat/turnComplete' && one.action.turnId === turnId)).toBe(true);
  }
}, 3 * BOUND + 20_000);

/*
 * #38786, the trial host's shape: a server that is alive, took the prompt and never says another word on it.
 * Before the bound the turn stayed active forever, every wake handed behind it waited with it, and the stop that
 * would clear it was refused TurnInProgress. `BOUND` stands for the sixty seconds a live host waits; nothing else in
 * either case depends on the length.
 */
const chatSaid = (p: ReturnType<typeof peer>, chatUri: string): string =>
  JSON.stringify(actions(p, chatUri).map((one) => [one.action.type, one.action.turnId]));

it.concurrent('ends a turn whose live server goes quiet on its prompt by name, and leaves nothing running (#38786)', async ({ expect, onTestFinished }) => {
  const { client, peer: p, chatUri } = await talking({ startAnswerMs: BOUND, finished: onTestFinished });
  begin(client, chatUri, 't-mute', 'mute');
  const failed = (): Bag | undefined => actions(p, chatUri)
    .map((one) => one.action)
    .find((action) => action.type === 'chat/error' && action.turnId === 't-mute');
  await until(() => failed() !== undefined, BOUND + WAIT_MS)
    .catch((why) => { throw new Error(`${String(why)}; chat said ${chatSaid(p, chatUri)}`); });
  // A terminal event naming the step and the bound, never a turn left silently open.
  const message = String(((failed()?.part as Bag | undefined)?.error as Bag | undefined)?.message ?? '');
  expect(message).toContain(`sent nothing for ${BOUND} ms during session/prompt`);
  expect(message).toContain('the turn is ended');
  // Nothing is left running that would refuse a stop as TurnInProgress.
  expect((await chatNow(client, chatUri)).activeTurn).toBeUndefined();
}, BOUND + 20_000);

it.concurrent('runs a turn handed behind a turn whose live server went quiet, without a restart (#38786)', async ({ expect, onTestFinished }) => {
  const { client, peer: p, chatUri } = await talking({ startAnswerMs: BOUND, finished: onTestFinished });
  begin(client, chatUri, 't-mute', 'mute');
  await until(async () => (await chatNow(client, chatUri)).activeTurn?.id === 't-mute');
  // A turn handed while the quiet turn is in front waits as a queued message.
  // The quiet turn is ended by its bound, and the drain then starts the queued
  // one under the chat's own turn id; it is prompted and runs to its end, without
  // a restart (#41279 queue).
  begin(client, chatUri, 't-next', 'hello');
  const handed = (): string | undefined => actions(p, chatUri)
    .map((one) => one.action)
    .find((action) => action.type === 'chat/turnStarted' && action.queuedMessageId === 't-next')?.turnId as string | undefined;
  await until(() => handed() !== undefined, BOUND + WAIT_MS)
    .catch((why) => { throw new Error(`${String(why)}; chat said ${chatSaid(p, chatUri)}`); });
  await until(() => actions(p, chatUri).some((one) => one.action.type === 'chat/turnComplete' && one.action.turnId === handed()), BOUND + WAIT_MS)
    .catch((why) => { throw new Error(`${String(why)}; chat said ${chatSaid(p, chatUri)}`); });
  expect((await chatNow(client, chatUri)).activeTurn).toBeUndefined();
}, BOUND + 20_000);


/*
 * #38695: a turn an open tool call can no longer hold for ever.
 *
 * The live stall: @dev/19's turn stayed open 31.7 minutes behind a tool call
 * the server never finished, and the bound above was disarmed the moment a
 * call was open - `if (ours > 0 || tools.size > 0) continue` skipped every
 * clock. Each call now carries its own, measured from the last thing it said,
 * and its expiry ends the turn naming the call rather than clearing it.
 */

/** The message a turn ended with, as a client reads it back. */
const errorFor = (p: ReturnType<typeof peer>, chatUri: string, turnId: string): string => String((((actions(p, chatUri)
  .map((one) => one.action)
  .find((action) => action.type === 'chat/error' && action.turnId === turnId))?.part as Bag | undefined)?.error as Bag | undefined)?.message ?? '');

/** Whether a turn ended as an error rather than a completion. */
const errored = (p: ReturnType<typeof peer>, chatUri: string, turnId: string): boolean => actions(p, chatUri)
  .some((one) => one.action.type === 'chat/error' && one.action.turnId === turnId);

it.concurrent('ends a turn whose open call is quiet past the call bound, naming the call, its age and the bound', async ({ expect, onTestFinished }) => {
  // The turn's own bound is far away, so only the call's clock can end this.
  const { client, peer: p, chatUri } = await talking({ startAnswerMs: 5 * BOUND, toolCallSilenceMs: BOUND, finished: onTestFinished });
  // The fixture opens the call and then works in silence, the shape a build takes.
  begin(client, chatUri, 't-quiet', 'quietcall');
  await until(() => errored(p, chatUri, 't-quiet'), BOUND + WAIT_MS);
  const message = errorFor(p, chatUri, 't-quiet');
  expect(message).toContain('"Build the thing"');
  expect(message).toContain('has been open');
  expect(message).toContain('silent for');
  expect(message).toContain(`past its ${BOUND} ms bound`);
  expect(message).toContain('so the turn is ended');
  // A reader is not left told a turn runs that nothing will finish.
  expect((await chatNow(client, chatUri)).activeTurn).toBeUndefined();
}, BOUND + 20_000);

it.concurrent('leaves an open call alone while it keeps saying it is working', async ({ expect, onTestFinished }) => {
  // Three of the call's own bounds pass, each restarted by a progress update.
  const { client, peer: p, chatUri } = await talking({ startAnswerMs: 5 * BOUND, toolCallSilenceMs: BOUND, finished: onTestFinished });
  begin(client, chatUri, 't-beat', 'quietcallbeat');
  await new Promise((r) => { setTimeout(r, 3 * BOUND); });
  // A call streaming progress is working, which is the pause this bound must respect.
  expect(types(p, chatUri)).not.toContain('chat/error');
  expect((await chatNow(client, chatUri)).activeTurn?.id).toBe('t-beat');
}, 3 * BOUND + 20_000);

it.concurrent('lets a call that finishes inside its bound end the turn as a complete turn', async ({ expect, onTestFinished }) => {
  const { client, peer: p, chatUri } = await talking({ startAnswerMs: 5 * BOUND, toolCallSilenceMs: BOUND, finished: onTestFinished });
  begin(client, chatUri, 't-done', 'quietcallfinish');
  await until(() => ended(p, chatUri));
  expect(types(p, chatUri)).toContain('chat/turnComplete');
  expect(types(p, chatUri)).not.toContain('chat/error');
  expect(prose(p, chatUri)).toContain('built it');
}, 15_000);

it.concurrent('keeps the turn\'s own bound for a turn with no open call, even when a call bound is set', async ({ expect, onTestFinished }) => {
  // `wait` says nothing after the handshake, so no call is open and only the turn's clock can run. A prompt that
  // has spoken is given ten times its bound (#38786), which is why this one is ten bounds and not one. The call
  // bound is one: were it to time this turn, the turn would end nine bounds sooner, by the call bound's words.
  const { client, peer: p, chatUri } = await talking({ startAnswerMs: BOUND, toolCallSilenceMs: BOUND, finished: onTestFinished });
  begin(client, chatUri, 't-none', 'wait');
  await until(() => errored(p, chatUri, 't-none'), 10 * BOUND + WAIT_MS);
  expect(errorFor(p, chatUri, 't-none')).toContain(`sent nothing for ${10 * BOUND} ms`);
}, 10 * BOUND + 20_000);
