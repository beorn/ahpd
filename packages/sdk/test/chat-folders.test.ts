import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { uriOf } from '../src/resources/resources.js';
import { fileSessions } from '../src/sessions/sessions.js';
import { gitWorktrees } from '../src/repo/worktrees.js';
import { gitSync } from '../../../tools/git.ts';
import {
  actions, echo, emit, flushed, hello, peer, resetSdk, sdk, serving, sessionQueries, settle, startedBySend, wrote,
} from './support/host.js';
import type { HostOptions } from '../src/types/host.js';
import { WORK } from './support/work.js';
import { clearFolderSoon } from '../../../tools/holders.ts';

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/*
 * A chat's own folders.
 *
 * A chat's set is a subset of its session's: an addition has to be a folder
 * the session has, the chat never loses the folder its agent runs in, and it
 * keeps at least one. A chat that inherits the session's set takes the whole
 * of it as its own before its first change, so it does not follow the session
 * afterwards.
 */

const ONE = join(tmpdir(), 'ahpd-chat-folders-one');
const TWO = join(tmpdir(), 'ahpd-chat-folders-two');
const THREE = join(tmpdir(), 'ahpd-chat-folders-three');
const FOUR = join(tmpdir(), 'ahpd-chat-folders-four');
const ELSEWHERE = join(tmpdir(), 'ahpd-chat-folders-elsewhere');

const SESSION = 'ahp-session:/folders';

const MULTI_ROOT = { multiRoot: { workspaceFile: uriOf(join(tmpdir(), 'ahpd-chat-folders.code-workspace')) } };

/*
 * A VS Code editor window, by the name it gives itself: the client a session's
 * own folder change is taken from, so a case that changes both the session and
 * a chat is one a window could be doing.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/common/agentHostClientInfo.ts#L8-L35
 */
const EDITOR_WINDOW = {
  clientInfo: { name: 'vscode-editor-window', version: '1.0.0' },
  _meta: { 'vscode.ahpSessionUris': true, 'vscode.ahpChatUris': true },
};

/*
 * The Agents window, by the name it gives itself: a client that may change a
 * session's folders on any session with a workspace, where an editor window is
 * held to its multi-root, one-chat, no-worktree rule.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13508-L13525
 */
const AGENTS_WINDOW = {
  clientInfo: { name: 'vscode-agents-window', version: '1.0.0' },
  _meta: { 'vscode.ahpSessionUris': true, 'vscode.ahpChatUris': true },
};

/**
 * A host with one session in three folders, made from a multi-root workspace,
 * and its default chat. Each backend starts at its first send, so a case
 * counts the ones its sends start.
 */
const wide = async (over: Partial<HostOptions> = {}) => {
  const host = serving(WORK, [], { ...startedBySend(), ...over });
  const p = peer();
  p.request = async () => ({ trusted: true });
  const client = host.accept(p);
  await client.handle(hello(['0.9.0'], EDITOR_WINDOW));
  await client.handle({
    method: 'createSession',
    params: {
      channel: SESSION, provider: 'claude',
      workingDirectories: [uriOf(ONE), uriOf(TWO), uriOf(THREE)],
      _meta: MULTI_ROOT,
    },
  });
  const chat = (await client.handle({ method: 'subscribe', params: { channel: SESSION } }) as {
    snapshot: { state: { defaultChat: string } };
  }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  return { host, client, peer: p, uri: SESSION, chat };
};

/** A chat of the session, opened in `folders`, and the client watching it. */
const chatNamed = async (
  client: { handle(r: { method: string; params: unknown }): unknown },
  uri: string,
  chat: string,
  folders: string[],
): Promise<void> => {
  await client.handle({
    method: 'createChat',
    params: { channel: uri, chat, workingDirectories: folders.map(uriOf) },
  });
  await client.handle({ method: 'subscribe', params: { channel: chat } });
};

/**
 * A first turn on a chat, run to its end: what makes the session ready for a
 * folder change. The CLI names the conversation as it starts, which is the
 * name a resume asks for once the CLI has written it.
 */
const spoken = async (
  client: { handle(r: { method: string; params: unknown }): unknown },
  chatUri: string,
  id = 'sdk-spoken',
): Promise<void> => {
  await client.handle({
    method: 'dispatchAction',
    params: {
      channel: chatUri,
      action: {
        type: 'chat/turnStarted', turnId: 'first', startedAt: new Date().toISOString(),
        message: { origin: { kind: 'user' }, text: 'hello' },
      },
    },
  });
  await settle();
  await emit({ type: 'system', subtype: 'init', session_id: id });
  await emit({ type: 'result', subtype: 'success', is_error: false, duration_ms: 4 });
  await settle(8);
};

/** One more turn on a chat, the one a relaunch waits for. */
const turn = async (
  client: { handle(r: { method: string; params: unknown }): unknown },
  chatUri: string,
  turnId: string,
): Promise<void> => {
  await client.handle({
    method: 'dispatchAction',
    params: {
      channel: chatUri,
      action: {
        type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(),
        message: { origin: { kind: 'user' }, text: 'go on' },
      },
    },
  });
  await settle(8);
  // The turn ends, as `spoken`'s does: a start while it runs would be queued
  // under a host turn id, not relaunch the session (#41279).
  await emit({ type: 'result', subtype: 'success', is_error: false, duration_ms: 4 });
  await settle(8);
};

/** One client action on `channel`, under `clientSeq`. */
const send = (
  client: { handle(r: { method: string; params: unknown }): unknown },
  channel: string,
  clientSeq: number,
  action: Record<string, unknown>,
) => client.handle({ method: 'dispatchAction', params: { channel, clientSeq, action } });

/** One more client of the host, under `extra` at `initialize`, trusting what it is asked. */
const second = async (host: ReturnType<typeof serving>, extra: Record<string, unknown>) => {
  const p = peer();
  p.request = async () => ({ trusted: true });
  const client = host.accept(p);
  await client.handle(hello(['0.9.0'], extra));
  return { client, peer: p };
};

/** A turn on an echo session, run to its end. */
const ran = async (
  client: { handle(r: { method: string; params: unknown }): unknown },
  chatUri: string,
  turnId: string,
): Promise<void> => {
  const turns = async (): Promise<number> => (await client.handle({ method: 'subscribe', params: { channel: chatUri } }) as {
    snapshot: { state: { turns: unknown[] } };
  }).snapshot.state.turns.length;
  const before = await turns();
  await send(client, chatUri, 0, {
    type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(),
    message: { origin: { kind: 'user' }, text: 'hello' },
  });
  for (let tries = 0; tries < 200 && await turns() === before; tries++) await new Promise((r) => { setTimeout(r, 10); });
  if (await turns() === before) throw new Error(`${turnId} on ${chatUri} did not end`);
};

/** Wait until the session says it is ready for a folder change. */
const ready = async (
  client: { handle(r: { method: string; params: unknown }): unknown },
  channel: string,
): Promise<void> => {
  for (let tries = 0; tries < 200; tries++) {
    const state = (await client.handle({ method: 'subscribe', params: { channel } }) as {
      snapshot: { state: { lifecycle?: string } };
    }).snapshot.state;
    if (state.lifecycle === 'ready') return;
    await new Promise((r) => { setTimeout(r, 10); });
  }
  throw new Error(`${channel} never became ready`);
};

/** A repository with one commit, under a folder of its own. */
const repository = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-chat-folders-repo-'));
  onTestFinished(async () => { await clearFolderSoon(root); });
  const dir = join(root, 'project');
  mkdirSync(dir);
  const run = (...args: string[]) => gitSync(['-C', dir, ...args]);
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'test@example.com');
  run('config', 'user.name', 'Test');
  writeFileSync(join(dir, 'tracked.txt'), 'tracked\n');
  run('add', '.');
  run('commit', '-q', '-m', 'start');
  return root;
};

/** What `channel` was told of the session folder actions, with the sender's number and any refusal. */
const sessionFolderActions = (p: ReturnType<typeof peer>, channel: string) => actions(p, channel)
  .filter((one) => String(one.action.type).startsWith('session/workingDirectory') && one.origin?.clientSeq !== undefined)
  .map((one) => [one.action.type, one.origin?.clientSeq, one.rejectionReason]);

/** What `channel` was told of the chat folder actions, with the sender's number and any refusal. */
const folderActions = (p: ReturnType<typeof peer>, channel: string) => actions(p, channel)
  .filter((one) => String(one.action.type).startsWith('chat/workingDirectory'))
  .map((one) => [one.action.type, one.origin?.clientSeq, one.rejectionReason]);

/** A channel's folders, as a client reading its state sees them. */
const foldersOf = async (
  client: { handle(r: { method: string; params: unknown }): unknown },
  channel: string,
): Promise<string[] | undefined> => (await client.handle({ method: 'subscribe', params: { channel } }) as {
  snapshot: { state: { workingDirectories?: string[] } };
}).snapshot.state.workingDirectories;

/** What the session's state was told of `chat`'s folders, each change it said. */
const toldOf = (p: ReturnType<typeof peer>, uri: string, chat: string) => actions(p, uri)
  .filter((one) => one.action.type === 'session/chatUpdated' && one.action.chat === chat)
  .map((one) => one.action.changes as { workingDirectories?: string[] })
  .filter((changes) => changes.workingDirectories !== undefined)
  .map((changes) => ({ workingDirectories: changes.workingDirectories }));

describe('a chat\'s own folders', () => {
  it('starts the chat again in a folder it is given, as an extra folder, at its next turn', async () => {
    const { client, peer: p, uri } = await wide();
    const chat = 'ahp-chat:/narrow';
    await chatNamed(client, uri, chat, [ONE, THREE]);
    await spoken(client, chat);
    // The CLI wrote the conversation where the next start looks for it.
    wrote('sdk-spoken', ONE);
    // What a chat chooses among is the peers: its root is the session's.
    expect(sessionQueries().at(-1)?.options.cwd).toBe(ONE);
    expect(sessionQueries().at(-1)?.options.additionalDirectories).toEqual([THREE]);
    const before = sessionQueries().length;

    await send(client, chat, 1, { type: 'chat/workingDirectorySet', directory: uriOf(TWO) });
    await settle(8);

    // Said at once, and on the session as well as the chat.
    expect(folderActions(p, chat)).toEqual([['chat/workingDirectorySet', 1, undefined]]);
    expect(await foldersOf(client, chat)).toEqual([ONE, THREE, TWO].map(uriOf));
    expect(toldOf(p, uri, chat)).toEqual([{ workingDirectories: [ONE, THREE, TWO].map(uriOf) }]);
    expect(sessionQueries().length).toBe(before);

    await turn(client, chat, 'second');
    // A new CLI on the same conversation, in the folders the chat now works
    // in: the SDK takes its folders when the process starts.
    expect(sessionQueries().length).toBe(before + 1);
    expect(sessionQueries().at(-1)?.options.cwd).toBe(ONE);
    expect(sessionQueries().at(-1)?.options.additionalDirectories).toEqual([THREE, TWO]);
    expect(sessionQueries().at(-1)?.options.resume).toBe('sdk-spoken');
  });

  it('takes a folder away from the chat, and starts it again without it', async () => {
    const { client, peer: p, uri } = await wide();
    const chat = 'ahp-chat:/narrow';
    await chatNamed(client, uri, chat, [ONE, THREE]);
    await spoken(client, chat);
    wrote('sdk-spoken', ONE);
    const before = sessionQueries().length;

    await send(client, chat, 2, { type: 'chat/workingDirectoryRemoved', directory: uriOf(THREE) });
    await settle(8);

    expect(folderActions(p, chat)).toEqual([['chat/workingDirectoryRemoved', 2, undefined]]);
    expect(await foldersOf(client, chat)).toEqual([uriOf(ONE)]);
    expect(toldOf(p, uri, chat)).toEqual([{ workingDirectories: [uriOf(ONE)] }]);
    expect(sessionQueries().length).toBe(before);

    await turn(client, chat, 'second');
    expect(sessionQueries().length).toBe(before + 1);
    expect(sessionQueries().at(-1)?.options.cwd).toBe(ONE);
    // No peers: the CLI is handed no `additionalDirectories` at all.
    expect(sessionQueries().at(-1)?.options.additionalDirectories).toBeUndefined();
    expect(sessionQueries().at(-1)?.options.resume).toBe('sdk-spoken');
  });

  it('refuses a folder the session is not in, saying which, and changes nothing', async () => {
    const { client, peer: p, uri } = await wide();
    const chat = 'ahp-chat:/narrow';
    await chatNamed(client, uri, chat, [ONE, THREE]);
    await spoken(client, chat);
    const before = sessionQueries().length;

    await send(client, chat, 3, { type: 'chat/workingDirectorySet', directory: uriOf(ELSEWHERE) });
    await settle(8);

    expect(folderActions(p, chat)).toEqual([
      ['chat/workingDirectorySet', 3, `Cannot add ${uriOf(ELSEWHERE)} to chat ${chat}: it is not a folder of the session.`],
    ]);
    expect(await foldersOf(client, chat)).toEqual([ONE, THREE].map(uriOf));
    // Nothing is said on the session and nothing starts again.
    expect(toldOf(p, uri, chat)).toEqual([]);
    expect(sessionQueries().length).toBe(before);

    // The chat goes on where it was.
    await turn(client, chat, 'second');
    expect(sessionQueries().length).toBe(before);
    expect(sessionQueries().at(-1)?.options.additionalDirectories).toEqual([THREE]);
  });

  it('refuses to remove the folder the chat\'s agent runs in', async () => {
    const { client, peer: p, uri } = await wide();
    const chat = 'ahp-chat:/narrow';
    await chatNamed(client, uri, chat, [ONE, THREE]);
    await spoken(client, chat);
    const before = sessionQueries().length;

    await send(client, chat, 4, { type: 'chat/workingDirectoryRemoved', directory: uriOf(ONE) });
    await settle(8);

    expect(folderActions(p, chat)).toEqual([
      ['chat/workingDirectoryRemoved', 4, `Cannot remove the primary folder of chat ${chat}.`],
    ]);
    expect(await foldersOf(client, chat)).toEqual([ONE, THREE].map(uriOf));
    expect(toldOf(p, uri, chat)).toEqual([]);

    await turn(client, chat, 'second');
    expect(sessionQueries().length).toBe(before);
    expect(sessionQueries().at(-1)?.options.cwd).toBe(ONE);
  });

  it('refuses to take the last folder from a chat', async () => {
    const { client, peer: p, uri } = await wide();
    const chat = 'ahp-chat:/only';
    await chatNamed(client, uri, chat, [ONE]);
    await spoken(client, chat);
    const before = sessionQueries().length;

    await send(client, chat, 5, { type: 'chat/workingDirectoryRemoved', directory: uriOf(ONE) });
    await settle(8);

    expect(folderActions(p, chat)).toEqual([
      ['chat/workingDirectoryRemoved', 5, `Cannot remove the primary folder of chat ${chat}.`],
    ]);
    expect(await foldersOf(client, chat)).toEqual([uriOf(ONE)]);
    expect(toldOf(p, uri, chat)).toEqual([]);

    await turn(client, chat, 'second');
    expect(sessionQueries().length).toBe(before);
    expect(sessionQueries().at(-1)?.options.cwd).toBe(ONE);
  });

  /*
   * The list a chat changes is its own from the first change: a chat that
   * inherited the session's folders pins them where they were, so a folder
   * added to the session afterwards is not one the chat's agent can reach.
   */
  it('pins the folders a chat inherited, and does not widen with the session', async () => {
    const { client, peer: p, uri, chat } = await wide();
    await spoken(client, chat);
    wrote('sdk-spoken', ONE);
    const before = sessionQueries().length;

    // The chat takes TWO away from the three it inherited.
    await send(client, chat, 6, { type: 'chat/workingDirectoryRemoved', directory: uriOf(TWO) });
    await settle(8);
    expect(folderActions(p, chat)).toEqual([['chat/workingDirectoryRemoved', 6, undefined]]);
    expect(await foldersOf(client, chat)).toEqual([ONE, THREE].map(uriOf));

    // Its next turn starts it again in the list it now holds.
    await turn(client, chat, 'second');
    expect(sessionQueries().length).toBe(before + 1);
    expect(sessionQueries().at(-1)?.options.additionalDirectories).toEqual([THREE]);

    // The session gains a folder. The chat is a subset of its own and does
    // not follow it.
    await send(client, uri, 7, { type: 'session/workingDirectorySet', directory: uriOf(FOUR) });
    await settle(8);
    expect(await foldersOf(client, uri)).toEqual([ONE, TWO, THREE, FOUR].map(uriOf));
    expect(await foldersOf(client, chat)).toEqual([ONE, THREE].map(uriOf));

    // The session's relaunch is the default chat's, and it comes back in the
    // folders the chat pinned rather than the session's wider set.
    await turn(client, chat, 'third');
    expect(sessionQueries().length).toBe(before + 2);
    expect(sessionQueries().at(-1)?.options.cwd).toBe(ONE);
    expect(sessionQueries().at(-1)?.options.additionalDirectories).toEqual([THREE]);
  });

  it('keeps a chat\'s folders across a restart on the same store', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ahpd-chat-folders-'));
    onTestFinished(async () => { await clearFolderSoon(dir); });
    const first = await wide({ sessions: fileSessions({ dir }) });
    const chat = 'ahp-chat:/narrow';
    await chatNamed(first.client, first.uri, chat, [ONE, THREE]);
    await spoken(first.client, chat);
    await send(first.client, chat, 8, { type: 'chat/workingDirectoryRemoved', directory: uriOf(THREE) });
    await settle(8);
    expect(await foldersOf(first.client, chat)).toEqual([uriOf(ONE)]);
    // The write is coalesced onto a later tick.
    await flushed();
    await first.host.close();

    // A second host on the same store, which is what a restart is. The chat's
    // record is what answers, and it says the subset the chat was left in.
    sdk.sessions.push({ sessionId: 'folders', summary: 'Folders', lastModified: Date.now(), cwd: ONE });
    const again = serving(WORK, [], { sessions: fileSessions({ dir }) });
    try {
      const second = again.accept(peer());
      await second.handle(hello(['0.9.0']));
      await second.handle({ method: 'listSessions', params: { channel: 'ahp-root://' } });
      expect(await foldersOf(second, chat)).toEqual([uriOf(ONE)]);
    }
    finally {
      await again.close();
    }
  });
});

/*
 * A session's folders from any client.
 *
 * An editor window is held to VS Code's rule for its own window: a session
 * made from a multi-root workspace, of one chat, in no worktree. Any other
 * client gets the Agents window's rule, which asks only that the session have
 * a workspace. A worktree's primary folder stays pinned either way.
 */
describe('a session\'s folders from any client', () => {
  it('takes a folder from an Agents window on a session of two chats', async () => {
    const { host, client, uri, chat } = await wide();
    await spoken(client, chat);
    await ready(client, uri);
    await chatNamed(client, uri, 'ahp-chat:/second', [ONE, THREE]);
    const { client: agents, peer: p } = await second(host, { ...AGENTS_WINDOW, clientId: 'agents' });
    await agents.handle({ method: 'subscribe', params: { channel: uri } });

    await send(agents, uri, 1, { type: 'session/workingDirectorySet', directory: uriOf(FOUR) });
    await settle(8);

    expect(sessionFolderActions(p, uri)).toEqual([['session/workingDirectorySet', 1, undefined]]);
    expect(await foldersOf(agents, uri)).toEqual([ONE, TWO, THREE, FOUR].map(uriOf));
  });

  it('keeps an editor window to its own rule on a session of two chats', async () => {
    const { client, uri, peer: p, chat } = await wide();
    await spoken(client, chat);
    await ready(client, uri);
    await chatNamed(client, uri, 'ahp-chat:/second', [ONE, THREE]);

    await send(client, uri, 2, { type: 'session/workingDirectorySet', directory: uriOf(FOUR) });
    await settle(8);

    expect(sessionFolderActions(p, uri)).toEqual([
      ['session/workingDirectorySet', 2, `Session does not support dynamic working-directory changes: ${uri}`],
    ]);
    expect(await foldersOf(client, uri)).toEqual([ONE, TWO, THREE].map(uriOf));
  });

  it('takes a folder from a plain client on a session of two chats', async () => {
    const { host, client, uri, chat } = await wide();
    await spoken(client, chat);
    await ready(client, uri);
    await chatNamed(client, uri, 'ahp-chat:/second', [ONE, THREE]);
    const { client: plain, peer: p } = await second(host, { clientId: 'plain' });
    await plain.handle({ method: 'subscribe', params: { channel: uri } });

    await send(plain, uri, 3, { type: 'session/workingDirectorySet', directory: uriOf(FOUR) });
    await settle(8);

    expect(sessionFolderActions(p, uri)).toEqual([['session/workingDirectorySet', 3, undefined]]);
    expect(await foldersOf(plain, uri)).toEqual([ONE, TWO, THREE, FOUR].map(uriOf));
  });

  it('takes a folder on a worktree session from an Agents window and a plain client, and pins its primary', async () => {
    const root = repository();
    const host = serving(root, [], {
      agents: [{ ...echo({ path: join(root, 'project'), pace: 0 }), multipleDirectories: true }],
      worktrees: gitWorktrees(),
    });
    const editorPeer = peer();
    editorPeer.request = async () => ({ trusted: true });
    const editor = host.accept(editorPeer);
    await editor.handle(hello(['0.9.0'], { ...EDITOR_WINDOW, clientId: 'editor' }));
    const uri = 'ahp-session:/worktree-folders';
    await editor.handle({
      method: 'createSession',
      params: {
        channel: uri, provider: 'echo',
        workingDirectories: [uriOf(join(root, 'project'))],
        config: { isolation: 'worktree', branch: 'main' },
      },
    });
    const chat = (await editor.handle({ method: 'subscribe', params: { channel: uri } }) as {
      snapshot: { state: { defaultChat: string } };
    }).snapshot.state.defaultChat;
    await editor.handle({ method: 'subscribe', params: { channel: chat } });
    await ran(editor, chat, 'first');
    await ready(editor, uri);
    const held = (await editor.handle({ method: 'subscribe', params: { channel: uri } }) as {
      snapshot: { state: { config: { values: Record<string, unknown> }; workingDirectories?: string[] } };
    }).snapshot.state;
    expect(held.config.values.isolation).toBe('worktree');
    const primary = held.workingDirectories?.[0] ?? '';
    // The session runs in its own tree, which is what an editor window's rule
    // names a worktree for.
    expect(primary).not.toBe(uriOf(join(root, 'project')));

    await send(editor, uri, 1, { type: 'session/workingDirectorySet', directory: uriOf(FOUR) });
    await settle(8);
    expect(sessionFolderActions(editorPeer, uri)).toEqual([
      ['session/workingDirectorySet', 1, `Session does not support dynamic working-directory changes: ${uri}`],
    ]);

    // An Agents window takes the session as it is.
    const { client: agents, peer: ap } = await second(host, { ...AGENTS_WINDOW, clientId: 'agents' });
    await agents.handle({ method: 'subscribe', params: { channel: uri } });
    await send(agents, uri, 2, { type: 'session/workingDirectorySet', directory: uriOf(FOUR) });
    await settle(8);
    expect(sessionFolderActions(ap, uri)).toEqual([['session/workingDirectorySet', 2, undefined]]);
    expect(await foldersOf(agents, uri)).toEqual([primary, uriOf(FOUR)]);

    // A plain client too, and the worktree's primary folder stays pinned.
    const { client: plain, peer: pp } = await second(host, { clientId: 'plain' });
    await plain.handle({ method: 'subscribe', params: { channel: uri } });
    await send(plain, uri, 3, { type: 'session/workingDirectoryRemoved', directory: primary });
    await settle(8);
    expect(sessionFolderActions(pp, uri).at(-1)).toEqual([
      'session/workingDirectoryRemoved', 3, 'The primary working directory cannot be removed.',
    ]);
    await send(plain, uri, 4, { type: 'session/workingDirectoryRemoved', directory: uriOf(FOUR) });
    await settle(8);
    expect(await foldersOf(plain, uri)).toEqual([primary]);
  });
});
