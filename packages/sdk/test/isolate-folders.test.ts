import { WAIT_MS } from '../../../tools/wait.ts';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { localPath, uriOf } from '../src/resources/fileuri.js';
import { gitWorktrees, worktreesOf } from '../src/repo/worktrees.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { gitSync } from '../../../tools/git.ts';
import {
  actions, builtServer, claude, createHost, defaultChatOf, emit, firstMessage, hello, hostTools, machine, peer, resetSdk, sdk, sessionQueries, settle, wrote,
} from './support/host.js';
import type { HostOptions } from '../src/types/host.js';
import type { SessionStore } from '../src/types/sessions.js';

/*
 * `isolate_session` with folders other than the chat's own: after the turn
 * ends, each folder gets a worktree of its checkout, the chat keeps the folders
 * it did not pass, and a folder whose tree fails stays where it was.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2051-L2125
 */

vi.mock('@anthropic-ai/claude-agent-sdk', async () => (await import('./support/claude-sdk.js')).fake);

beforeEach(resetSdk);

/** Every host and folder a case made, closed and removed after it. */
const hosts: ReturnType<typeof createHost>[] = [];
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.close()));
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

type Client = ReturnType<ReturnType<typeof createHost>['accept']>;

/** A fresh folder for one case. */
const fresh = (name: string): string => {
  const root = mkdtempSync(join(tmpdir(), `ahpd-${name}-`));
  dirs.push(root);
  return root;
};

/** A repository with one commit, and a folder per name, each with a file in it. */
const makeRepo = (root: string, name: string, folders: string[] = []): string => {
  const dir = join(root, name);
  mkdirSync(dir);
  const run = (...args: string[]): void => { gitSync(['-C', dir, ...args]); };
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'test@example.com');
  run('config', 'user.name', 'Test');
  writeFileSync(join(dir, 'tracked.txt'), 'tracked\n');
  for (const folder of folders) {
    mkdirSync(join(dir, folder), { recursive: true });
    writeFileSync(join(dir, folder, 'inside.txt'), `${folder}\n`);
  }
  run('add', '-A');
  run('commit', '-q', '-m', 'first');
  return dir;
};

/** A repository with no commit, so a worktree cannot be cut from it. */
const makeUnborn = (root: string, name: string): string => {
  const dir = join(root, name);
  mkdirSync(dir);
  gitSync(['-C', dir, 'init', '-q', '-b', 'main']);
  return dir;
};

/** A host with one session working in `folders`, its default chat at rest. */
const opened = async (
  folders: string[],
  path: string,
  sessions?: SessionStore,
  config: Record<string, unknown> = {},
): Promise<{ client: Client; p: ReturnType<typeof peer>; uri: string; chat: string }> => {
  const over: Partial<HostOptions> = { tools: hostTools(), worktrees: gitWorktrees(), ...(sessions === undefined ? {} : { sessions }) };
  const host = createHost({ path, agents: [claude({ paths: folders })], ...machine(), ...over });
  hosts.push(host);
  const p = peer();
  p.request = async (method) => (method === 'vscode/requestWorkspaceTrust' ? { trusted: true } : {});
  const client = host.accept(p);
  await client.handle(hello(['0.9.0']));
  const uri = 'ahp-session:/isolated';
  await client.handle({
    method: 'createSession',
    params: {
      channel: uri, provider: 'claude', workingDirectories: folders.map(uriOf),
      ...(Object.keys(config).length === 0 ? {} : { config }),
    },
  });
  const chat = await defaultChatOf(client, uri);
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  // One turn, ended, so the session's backend is running and it is at rest.
  // Its result is said once the CLI has read its prompt: one said before that
  // ends nothing, and the turn stays open.
  const before = sdk.said.length;
  await firstMessage(client, chat);
  await until(() => sdk.said.length > before, 'handed the first prompt to the CLI');
  /*
   * A worktree session's tree is cut at its first send, and the turn goes to
   * the backend that restart starts in it: the answer is said once the session
   * says it moved, which is after that backend is up.
   */
  if (config.isolation === 'worktree') {
    await until(async () => {
      const at = (await sessionDirs(client, uri))[0];
      return at !== undefined && at !== path;
    }, 'started the session in its tree');
  }
  await emit({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1 });
  /*
   * Waited for until the chat holds no turn: a result read after a count of
   * ticks, on a Windows runner, ended the case's own turn instead. A worktree
   * session's first turn went to the backend its restart started, which this
   * result does not end, and its cases send no turn of their own.
   */
  if (config.isolation === 'worktree') await settle(8);
  else await held(client, chat, undefined, 'ended the first turn');
  return { client, p, uri, chat };
};

/**
 * Waits, by the clock, until the chat's state holds `id` as its active turn,
 * or holds none for `undefined`. A wait that runs out says what the chat held.
 */
const held = async (client: Client, chat: string, id: string | undefined, what: string): Promise<void> => {
  let seen: unknown;
  for (const end = Date.now() + WAIT_MS; Date.now() < end;) {
    const state = (await client.handle({ method: 'subscribe', params: { channel: chat } }) as {
      snapshot: { state: { activeTurn?: { id?: unknown }; pendingMessages?: unknown[] } };
    }).snapshot.state;
    seen = { activeTurn: state.activeTurn?.id, pending: state.pendingMessages?.length ?? 0, said: sdk.said.length };
    if (state.activeTurn?.id === id) return;
    await new Promise((r) => { setTimeout(r, 20); });
  }
  throw new Error(`the host never ${what}: ${JSON.stringify(seen)}`);
};

/** The host's `isolate_session`, called as the model calls it. */
const call = async (name: string, input: unknown): Promise<string> => {
  const server = builtServer('host') as { tools: { name: string; handler: (input: unknown) => Promise<{ content: { text: string }[] }> }[] } | undefined;
  const tool = server?.tools.find((one) => one.name === name);
  if (!tool) throw new Error(`no ${name}`);
  return (await tool.handler(input)).content[0]?.text ?? '';
};

/*
 * A turn on the chat, running.
 *
 * Waited for until the chat's state holds it as its active turn, which is
 * what the tool checks: a count of ticks ran out on a Windows runner before
 * the turn was the chat's, and the tool answered that it needs an active turn.
 */
const startTurn = async (client: Client, chat: string, id: string, text = 'isolate this chat'): Promise<void> => {
  client.handle({
    method: 'dispatchAction',
    params: {
      channel: chat, action: { type: 'chat/turnStarted', turnId: id, startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text } },
    },
  });
  await held(client, chat, id, `started turn ${id}`);
};

/** Ends the turn the way the backend does, so the move the tool kept runs. */
const endTurn = async (): Promise<void> => {
  await emit({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1 });
  await settle(8);
};

/** The folders a chat works in, as the chat's state holds them. */
const chatDirs = async (client: Client, chat: string): Promise<string[]> => {
  const state = (await client.handle({ method: 'subscribe', params: { channel: chat } }) as {
    snapshot: { state: { workingDirectories?: string[] } };
  }).snapshot.state;
  return (state.workingDirectories ?? []).map(localPath);
};

/** The folders a session works in, as the session's state holds them. */
const sessionDirs = async (client: Client, uri: string): Promise<string[]> => {
  const state = (await client.handle({ method: 'subscribe', params: { channel: uri } }) as {
    snapshot: { state: { workingDirectories?: string[] } };
  }).snapshot.state;
  return (state.workingDirectories ?? []).map(localPath);
};

/** Waits for `check`, or fails saying the host never got there. */
const until = async (check: () => Promise<boolean> | boolean, what: string): Promise<void> => {
  for (const end = Date.now() + WAIT_MS; Date.now() < end;) {
    if (await check()) return;
    await new Promise((r) => { setTimeout(r, 20); });
  }
  throw new Error(`the host never ${what}`);
};

/** The turn that continues the task after a move, once it has started. */
const continuation = async (p: ReturnType<typeof peer>, chat: string): Promise<string> => {
  const noticed = (): { message?: { text?: string } } | undefined => actions(p, chat)
    .filter((one) => one.action.type === 'chat/turnStarted')
    .map((one) => one.action as { message?: { text?: string; _meta?: Record<string, unknown> } })
    .filter((one) => one.message?._meta?.['vscode.chat.systemInitiatedLabel'] === 'Workspace Set')
    .at(-1);
  await until(() => noticed() !== undefined, 'continued the task');
  return noticed()?.message?.text ?? '';
};

it('gives each checkout the call names a worktree of its own', async () => {
  const root = fresh('isolate-folders');
  const one = makeRepo(root, 'one');
  const two = makeRepo(root, 'two');
  const { client, p, chat } = await opened([one, two], one);

  await startTurn(client, chat, 't1');
  expect(await call('isolate_session', { folders: [one, two] })).toContain(
    `Moving this chat to a new worktree of ${JSON.stringify(one)}, and ${JSON.stringify(two)} into worktrees of their own, is scheduled`,
  );
  // Nothing is cut while the turn runs.
  expect(existsSync(worktreesOf(two))).toBe(false);
  await endTurn();

  await until(async () => (await chatDirs(client, chat)).some((one) => one.startsWith(worktreesOf(two))), 'reached the second checkout');
  const folders = await chatDirs(client, chat);
  const tree = folders.find((folder) => folder.startsWith(worktreesOf(one)));
  const other = folders.find((folder) => folder.startsWith(worktreesOf(two)));
  expect(tree).toBeDefined();
  expect(other).toBeDefined();
  expect(sessionQueries().at(-1)?.options.cwd).toBe(tree);
  // One tree per checkout, the chat in each one's root.
  expect(readdirSync(worktreesOf(one))).toHaveLength(1);
  expect(readdirSync(worktreesOf(two))).toHaveLength(1);
  // The second checkout's tree was shown while it was cut.
  const activities = actions(p, chat)
    .map((one) => one.action)
    .filter((one) => one.type === 'chat/activityChanged')
    .map((one) => one.activity);
  expect(activities).toContain('Creating a worktree for two (1 of 1)');
  // And the turn that continues the task names both trees.
  expect(await continuation(p, chat)).toBe(
    `Only this chat now uses the worktree at ${tree}; the other folders now have worktrees of their own: ${two} at ${other}. Other chats and their folders are unchanged. The session workspace includes these worktrees. Continue the user's original task here without requesting another worktree.`,
  );
});

it('shares one tree between two folders of the same checkout', async () => {
  const root = fresh('isolate-shared');
  const one = makeRepo(root, 'one', ['src']);
  const inside = join(one, 'src');
  const { client, chat } = await opened([one, inside], one);

  await startTurn(client, chat, 't1');
  await call('isolate_session', { folders: [one, inside] });
  await endTurn();

  await until(async () => (await chatDirs(client, chat))[0]?.startsWith(worktreesOf(one)) === true, 'moved the chat');
  const folders = await chatDirs(client, chat);
  const tree = folders[0];
  expect(tree?.startsWith(worktreesOf(one))).toBe(true);
  // The folder inside the checkout is the same tree, at its path inside it.
  expect(folders[1]).toBe(join(tree ?? '', 'src'));
  expect(readdirSync(worktreesOf(one))).toHaveLength(1);
});

it('keeps a folder whose tree could not be cut', async () => {
  const root = fresh('isolate-failed');
  const one = makeRepo(root, 'one');
  const broken = makeUnborn(root, 'broken');
  const { client, p, chat } = await opened([one, broken], one);

  await startTurn(client, chat, 't1');
  expect(await call('isolate_session', { folders: [one, broken] })).toContain(
    `Moving this chat to a new worktree of ${JSON.stringify(one)}, and ${JSON.stringify(broken)} into worktrees of their own, is scheduled`,
  );
  await endTurn();

  await until(async () => (await chatDirs(client, chat)).some((folder) => folder.startsWith(worktreesOf(one))), 'moved the chat');
  const folders = await chatDirs(client, chat);
  const tree = folders.find((folder) => folder.startsWith(worktreesOf(one)));
  expect(tree).toBeDefined();
  // The folder whose tree failed is still where it was, and its checkout has no tree.
  expect(folders).toContain(broken);
  expect(existsSync(worktreesOf(broken)) ? readdirSync(worktreesOf(broken)) : []).toEqual([]);
  // The continuation says only what changed.
  expect(await continuation(p, chat)).toBe(
    `Only this chat now uses the worktree at ${tree}. Other chats and their folders are unchanged. The session workspace includes this worktree. Continue the user's original task here without requesting another worktree.`,
  );
});

it('keeps a folder the call did not name where it was', async () => {
  const root = fresh('isolate-kept');
  const one = makeRepo(root, 'one');
  const two = makeRepo(root, 'two');
  const plain = join(root, 'plain');
  mkdirSync(plain);
  const { client, p, chat } = await opened([one, two, plain], one);

  await startTurn(client, chat, 't1');
  await call('isolate_session', { folders: [one, two] });
  await endTurn();

  await until(async () => (await chatDirs(client, chat)).some((folder) => folder.startsWith(worktreesOf(one))), 'moved the first checkout');
  const folders = await chatDirs(client, chat);
  const tree = folders.find((folder) => folder.startsWith(worktreesOf(one)));
  const other = folders.find((folder) => folder.startsWith(worktreesOf(two)));
  expect(tree).toBeDefined();
  expect(other).toBeDefined();
  // The backend runs in the first folder's tree; the third folder was not
  // named and still works where it was.
  expect(sessionQueries().at(-1)?.options.cwd).toBe(tree);
  expect(folders).toContain(plain);
  expect(existsSync(plain)).toBe(true);
});

/** The `_meta` a session's state publishes, as its summary composes it. */
const metaOf = async (client: Client, uri: string): Promise<Record<string, unknown> | undefined> => {
  const state = (await client.handle({ method: 'subscribe', params: { channel: uri } }) as {
    snapshot: { state: { _meta?: Record<string, unknown> } };
  }).snapshot.state;
  return state._meta;
};

it('lists the chat\'s tree in the session summary, and not the session\'s own', async () => {
  const root = fresh('isolate-summary');
  const one = makeRepo(root, 'one');
  const two = makeRepo(root, 'two');
  const sessions = memorySessions();
  const { client, chat, uri } = await opened([one, two], one, sessions);
  // A tree of the session's own, which is not a chat's and is not listed.
  const own = join(worktreesOf(one), 'session-own');
  sessions.setWorktree?.('isolated', { repository: one, path: own, base: 'main' });

  await startTurn(client, chat, 't1');
  await call('isolate_session', { folders: [one, two] });
  await endTurn();
  await until(async () => (await chatDirs(client, chat)).some((folder) => folder.startsWith(worktreesOf(two))), 'moved both checkouts');

  const folders = await chatDirs(client, chat);
  const tree = folders.find((folder) => folder.startsWith(worktreesOf(one)));
  const other = folders.find((folder) => folder.startsWith(worktreesOf(two)));
  expect(tree).toBeDefined();
  expect(other).toBeDefined();
  const listed = async (): Promise<unknown> => (await metaOf(client, uri))?.['vscode.isolatedChatWorktrees'];
  await until(async () => Array.isArray(await listed()), 'listed the trees');
  expect(await listed()).toEqual([uriOf(tree as string), uriOf(other as string)]);
  expect(await listed()).not.toContain(uriOf(own));
});

it('moves a tree\'s listing with its chat to another session', async () => {
  const root = fresh('isolate-carried');
  const one = makeRepo(root, 'one');
  const { client, p, uri } = await opened([one], one);
  const peerChat = 'ahp-chat:/carried';
  await client.handle({ method: 'createChat', params: { channel: uri, chat: peerChat } });
  await settle(8);
  await client.handle({ method: 'subscribe', params: { channel: peerChat } });
  await firstMessage(client, peerChat);
  // The chat's backend names its conversation, which a move starts again by.
  await emit({ type: 'system', subtype: 'init', session_id: 'sdk-carried' });
  await emit({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, session_id: 'sdk-carried' });
  await settle(8);
  // The conversation is one the SDK holds, so a restarted backend resumes it
  // under the same id instead of starting a new one.
  wrote('sdk-carried', String(sessionQueries().at(-1)?.options.cwd));

  await startTurn(client, peerChat, 'p1');
  await call('isolate_session', { folders: [one] });
  await endTurn();
  await until(async () => (await chatDirs(client, peerChat))[0]?.startsWith(worktreesOf(one)) === true, 'moved the chat');
  const tree = (await chatDirs(client, peerChat))[0] as string;
  expect((await metaOf(client, uri))?.['vscode.isolatedChatWorktrees']).toEqual([uriOf(tree)]);
  // The turn the move continues the task in ends before the chat can move again.
  await continuation(p, peerChat);
  // The continued turn starts before its backend is ready to be answered.
  await settle(8);
  await endTurn();

  // A second session, ready, and the move the chat makes into it.
  const elsewhere = 'ahp-session:/elsewhere';
  await client.handle({ method: 'createSession', params: { channel: elsewhere, provider: 'claude', workingDirectories: [uriOf(one)] } });
  const otherChat = await defaultChatOf(client, elsewhere);
  await firstMessage(client, otherChat);
  await emit({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1 });
  await settle(8);
  await client.handle({
    method: 'dispatchAction',
    params: { channel: 'ahp-root://', action: { type: 'root/configChanged', config: { 'chatMoves.enabled': true } } },
  });
  await settle();
  await client.handle({ method: 'moveChat', params: { channel: peerChat, destination: { kind: 'session', session: elsewhere } } });
  await settle(8);

  await until(async () => (await metaOf(client, elsewhere))?.['vscode.isolatedChatWorktrees'] !== undefined, 'listed the tree where the chat went');
  expect((await metaOf(client, elsewhere))?.['vscode.isolatedChatWorktrees']).toEqual([uriOf(tree)]);
  await until(async () => (await metaOf(client, uri))?.['vscode.isolatedChatWorktrees'] === undefined, 'dropped the tree where it came from');
});

it('removes every tree the move made when the session goes', async () => {
  const root = fresh('isolate-dispose');
  const one = makeRepo(root, 'one');
  const two = makeRepo(root, 'two');
  const { client, uri, chat } = await opened([one, two], one);

  await startTurn(client, chat, 't1');
  await call('isolate_session', { folders: [one, two] });
  await endTurn();
  await until(async () => (await chatDirs(client, chat)).some((one) => one.startsWith(worktreesOf(two))), 'reached the second checkout');
  const folders = await chatDirs(client, chat);

  await client.handle({ method: 'disposeSession', params: { channel: uri } });

  // A worktree is removed only when nothing is uncommitted in it, which the
  // two just cut are not: both go, and the checkouts stay.
  await until(() => folders.every((one) => !existsSync(one)), 'removed both trees');
  expect(existsSync(one)).toBe(true);
  expect(existsSync(two)).toBe(true);
});

/*
 * The folders key the session is created with: `all` cuts a tree for every
 * other Git checkout at the first send, and `primary`, the default, cuts only
 * the first folder's.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/worktreeIsolation.ts#L1145-L1163
 */
it('gives every other checkout a tree at the first send when the session asks for all folders', async () => {
  const root = fresh('all-folders');
  const one = makeRepo(root, 'one');
  const two = makeRepo(root, 'two');
  const plain = join(root, 'plain');
  mkdirSync(plain);
  const { client, p, uri, chat } = await opened([one, two, plain], one, undefined, {
    isolation: 'worktree', worktreeFolders: 'all',
  });

  // The session's own checkout was cut, the second checkout with it, and the
  // plain folder stayed where it was.
  const folders = await sessionDirs(client, uri);
  expect(folders).toHaveLength(3);
  expect(folders[0]?.startsWith(worktreesOf(one))).toBe(true);
  expect(folders[1]?.startsWith(worktreesOf(two))).toBe(true);
  expect(folders[2]).toBe(plain);
  expect(existsSync(plain)).toBe(true);
  expect(readdirSync(worktreesOf(one))).toHaveLength(1);
  expect(readdirSync(worktreesOf(two))).toHaveLength(1);
  // One tree per checkout, and the backend runs in the first with the other
  // tree and the folder beside it.
  expect(sessionQueries().at(-1)?.options.cwd).toBe(folders[0]);
  expect(sessionQueries().at(-1)?.options.additionalDirectories).toEqual([folders[1], plain]);
  // The second checkout's tree was shown while it was cut.
  const activities = actions(p, chat)
    .map((one) => one.action)
    .filter((one) => one.type === 'chat/activityChanged')
    .map((one) => one.activity);
  expect(activities).toContain('Creating a worktree for two (1 of 1)');
});

it('cuts only the first checkout\'s tree when the session asks for the main folder', async () => {
  const root = fresh('primary-folders');
  const one = makeRepo(root, 'one');
  const two = makeRepo(root, 'two');
  const plain = join(root, 'plain');
  mkdirSync(plain);
  const { client, uri } = await opened([one, two, plain], one, undefined, {
    isolation: 'worktree', worktreeFolders: 'primary',
  });

  const folders = await sessionDirs(client, uri);
  expect(folders).toHaveLength(3);
  expect(folders[0]?.startsWith(worktreesOf(one))).toBe(true);
  // The other checkout and the plain folder are where the session named them.
  expect(folders[1]).toBe(two);
  expect(folders[2]).toBe(plain);
  // The second checkout was never cut from.
  expect(existsSync(worktreesOf(two)) ? readdirSync(worktreesOf(two)) : []).toEqual([]);
});

it('offers the folders key to a session of two folders, and not to one', async () => {
  const root = fresh('offers-folders');
  const one = makeRepo(root, 'one');
  const two = makeRepo(root, 'two');
  const { client } = await opened([one, two], one);
  const offered = async (folders: string[]): Promise<{ schema: { properties?: Record<string, Record<string, unknown>> }; values: Record<string, unknown> }> =>
    client.handle({
      method: 'resolveSessionConfig',
      params: { channel: 'ahp-root://', provider: 'claude', workingDirectories: folders.map(uriOf) },
    }) as Promise<{ schema: { properties?: Record<string, Record<string, unknown>> }; values: Record<string, unknown> }>;

  const many = await offered([one, two]);
  expect(many.schema.properties?.worktreeFolders).toMatchObject({
    type: 'string',
    title: 'Worktree Folders',
    description: 'Which folders of the session get a Git worktree of their own',
    enum: ['primary', 'all'],
    enumLabels: ['Main Folder', 'All Folders'],
    default: 'primary',
    sessionMutable: false,
  });
  expect(many.values.worktreeFolders).toBe('primary');
  // A session known to start with one folder has nothing to choose.
  expect((await offered([one])).schema.properties?.worktreeFolders).toBeUndefined();
});
