/*
 * Each folder of a session has its own Git state.
 *
 * A session may work in more than one folder, and each folder is its own
 * repository on its own branch. The session's first folder stays under
 * `_meta.git`, and every other chat's folders are read under the scope VS
 * Code's host keys `gitData` by, so a window draws the second folder's branch
 * and not the first's. A folder that is not a repository is named, and each
 * repository one level inside it is listed and read like a folder of its own.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { NON_REPOSITORY_FOLDERS_META, SESSION_REPOSITORIES_META } from '../src/host/facts.js';
import { fileResources } from '../src/resources/resources.js';
import { folderKeyOf, uriOf } from '../src/resources/fileuri.js';
import { shellTerminals } from '../src/machines/terminals.js';
import { gitBranches } from '../src/repo/git.js';
import { gitChanges } from '../src/sessions/changes.js';
import { echo } from '../../../examples/echo/agent.js';
import { hello, settle } from './support/host.js';
import { gitSync } from '../../../tools/git.ts';
import { WAIT_MS } from '../../../tools/wait.ts';
import type { Agent } from '../src/types/agent.js';
import type { Peer } from '../src/types/rpc.js';

const SESSION = 'ahp-session:/folders';
const CHANGESET = `${SESSION}/changeset/uncommitted`;
const SECOND_CHAT = 'ahp-chat:/second';

let made: string[] = [];
let hosts: ReturnType<typeof createHost>[] = [];
afterEach(async () => {
  // Each host first: one left open still watches the case's repositories, and
  // Windows refuses to remove a folder that is watched (EBUSY).
  for (const host of hosts) await host.close();
  hosts = [];
  for (const dir of made) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  made = [];
});

const git = (dir: string, ...args: string[]): string => gitSync(['-C', dir, ...args]).trim();

/** A repository at `dir`, on `branch`, with one commit and nothing uncommitted. */
const makeRepository = (dir: string, branch: string): string => {
  gitSync(['init', '-q', '-b', branch, dir]);
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
  writeFileSync(join(dir, 'tracked.txt'), 'one\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'first');
  return dir;
};

/** A repository in a folder of its own. */
const repository = (name: string, branch: string): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `ahpd-folders-${name}-`)));
  made.push(dir);
  return makeRepository(dir, branch);
};

/** A folder that is not a repository, made now. */
const plainFolder = (name: string): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `ahpd-${name}-`)));
  made.push(dir);
  return dir;
};

function peer(): Peer & { notes: { method: string; params: unknown }[] } {
  const notes: { method: string; params: unknown }[] = [];
  return {
    notes,
    send: () => {},
    notify: (method, params) => notes.push({ method, params }),
    // The window vouches for a folder a chat is moved into, as a window does.
    request: async (method) => (method === 'vscode/requestWorkspaceTrust' ? { trusted: true } : {}),
    answered: () => {},
    close: () => {},
  };
}

/**
 * A host with a session working in `folders`, watched like a client watching
 * one changeset.
 *
 * The changeset subscription is what makes the host read the folders' facts
 * and find their repositories, so it is part of the setup rather than an
 * assertion.
 */
const openedIn = async (folders: string[]): Promise<{
  client: ReturnType<ReturnType<typeof createHost>['accept']>;
  p: ReturnType<typeof peer>;
}> => {
  const base = echo({ path: folders[0] as string, pace: 0 });
  const agent: Agent = { ...base, multipleDirectories: true };
  const host = createHost({
    path: folders[0] as string,
    agents: [agent],
    resources: fileResources(),
    terminals: shellTerminals(),
    directories: gitBranches(),
    changes: gitChanges(),
  });
  hosts.push(host);
  const p = peer();
  const client = host.accept(p);
  await client.handle(hello(['0.9.0']));
  await client.handle({
    method: 'createSession',
    params: { channel: SESSION, provider: 'echo', workingDirectories: folders.map(uriOf) },
  });
  await settle(8);
  await client.handle({ method: 'subscribe', params: { channel: SESSION } });
  await client.handle({ method: 'subscribe', params: { channel: CHANGESET } });
  await settle(8);
  return { client, p };
};

/** A session of two repositories, each its own. */
const opened = async (): Promise<{
  client: ReturnType<ReturnType<typeof createHost>['accept']>;
  p: ReturnType<typeof peer>;
  one: string;
  two: string;
}> => {
  const one = repository('one', 'main');
  const two = repository('two', 'second');
  return { ...(await openedIn([one, two])), one, two };
};

/** A chat started in `two`, which is how a chat's first folder is not the session's. */
const chatInSecond = async (client: ReturnType<ReturnType<typeof createHost>['accept']>, two: string): Promise<void> => {
  await client.handle({
    method: 'createChat',
    params: {
      channel: SESSION,
      chat: SECOND_CHAT,
      _meta: { 'vscode.chatWorkspace': { kind: 'folder', folder: uriOf(two), isolation: 'folder' } },
    },
  });
  await settle(8);
};

/** The parts of a session's `_meta` these cases read. */
interface Meta {
  git?: { branchName?: string; uncommittedChanges?: number };
  gitData?: Record<string, { branchName?: string; uncommittedChanges?: number }>;
  workingDirectoryScopeIds?: Record<string, string>;
  'vscode.nonRepositoryFolders'?: string[];
  'vscode.sessionRepositories'?: Record<string, { root: string; kind: 'folder' | 'nested' }[]>;
}

const stateOf = async (client: ReturnType<ReturnType<typeof createHost>['accept']>): Promise<{ _meta?: Meta }> =>
  ((await client.handle({ method: 'subscribe', params: { channel: SESSION } })) as {
    snapshot: { state: { _meta?: Meta } };
  }).snapshot.state;

/** The scope id of a chat working in one folder, as the reference host derives it. */
const scopeIn = (folder: string): string =>
  createHash('sha1').update(JSON.stringify([folderKeyOf(folder)])).digest('hex');

const waitFor = async (ready: () => boolean, ms = WAIT_MS): Promise<void> => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (ready()) return;
    await new Promise((r) => { setTimeout(r, 25); });
  }
  throw new Error('the change never arrived');
};

it('publishes the second folder\'s branch under its own scope, not the first\'s', async () => {
  const { client, two } = await opened();
  await chatInSecond(client, two);
  const meta = (await stateOf(client))._meta;
  const scope = scopeIn(uriOf(two));
  // The first folder stays the session's own, under the key it has always had.
  expect(meta?.git?.branchName).toBe('main');
  // The second folder's branch is the chat's entry, under the scope of its
  // folders, and `workingDirectoryScopeIds` names that scope.
  expect(meta?.gitData?.[scope]?.branchName).toBe('second');
  expect(meta?.workingDirectoryScopeIds).toEqual({ [JSON.stringify([uriOf(two)])]: scope });
  // And the first folder's branch is not the second's entry.
  expect(meta?.gitData?.[scope]?.branchName).not.toBe(meta?.git?.branchName);
});

it('re-reads only the folder a commit happened in', async () => {
  const one = repository('one', 'main');
  const two = repository('two', 'second');
  writeFileSync(join(one, 'dirty.txt'), 'one\n');
  writeFileSync(join(two, 'dirty.txt'), 'two\n');
  // Both folders start with one uncommitted file, so the move of one count
  // says which folder was read.
  const { client, p } = await openedIn([one, two]);
  await chatInSecond(client, two);
  const scope = scopeIn(uriOf(two));
  const before = (await stateOf(client))._meta;
  expect(before?.git?.uncommittedChanges).toBe(1);
  expect(before?.gitData?.[scope]?.uncommittedChanges).toBe(1);

  // Staged and committed in the second repository alone.
  git(two, 'add', '-A');
  git(two, 'commit', '-q', '-m', 'second');

  const moved = (): { git?: Record<string, unknown>; gitData?: Record<string, Record<string, unknown>> } | undefined => p.notes
    .filter((n) => n.method === 'action')
    .map((n) => n.params as { channel: string; action: Record<string, unknown> })
    .filter((e) => e.channel === SESSION && e.action.type === 'session/metaChanged')
    .map((e) => e.action._meta as { git?: Record<string, unknown>; gitData?: Record<string, Record<string, unknown>> } | undefined)
    .at(-1);
  await waitFor(() => moved()?.gitData?.[scope]?.uncommittedChanges === 0);
  const after = moved();
  // The second folder moved, and the first did not.
  expect(after?.gitData?.[scope]?.branchName).toBe('second');
  expect(after?.gitData?.[scope]?.uncommittedChanges).toBe(0);
  expect(after?.git?.branchName).toBe('main');
  expect(after?.git?.uncommittedChanges).toBe(1);
});

/** The entry of a folder that is its own repository's root. */
const ownIn = (root: string): { root: string; kind: 'folder' } => ({ root: uriOf(root), kind: 'folder' });

/** The entry of a repository found one level inside a folder. */
const nestedAt = (root: string): { root: string; kind: 'nested' } => ({ root: uriOf(root), kind: 'nested' });

it('lists two repository folders as their own roots, not as nested', async () => {
  const { client, one, two } = await opened();
  const meta = (await stateOf(client))._meta;
  expect(meta?.[SESSION_REPOSITORIES_META]).toEqual({
    [folderKeyOf(uriOf(one))]: [ownIn(one)],
    [folderKeyOf(uriOf(two))]: [ownIn(two)],
  });
});

it('lists the repositories found inside a folder that is not one, each with its branch', async () => {
  const first = repository('first', 'main');
  const plain = plainFolder('plain-two');
  const app = join(plain, 'app');
  const lib = join(plain, 'lib');
  mkdirSync(app, { recursive: true });
  mkdirSync(lib, { recursive: true });
  makeRepository(app, 'app-main');
  makeRepository(lib, 'lib-main');
  const { client } = await openedIn([first, plain]);
  const meta = (await stateOf(client))._meta;
  // The repository of the first folder, and one level inside the plain one.
  expect(meta?.[SESSION_REPOSITORIES_META]).toEqual({
    [folderKeyOf(uriOf(first))]: [ownIn(first)],
    [folderKeyOf(uriOf(plain))]: [nestedAt(app), nestedAt(lib)],
  });
  // Each repository has its own Git state, under the scope of its root alone.
  expect(meta?.gitData?.[scopeIn(uriOf(app))]?.branchName).toBe('app-main');
  expect(meta?.gitData?.[scopeIn(uriOf(lib))]?.branchName).toBe('lib-main');
  // The first folder keeps the session's own Git state; the plain folder has
  // none, and is named as a later folder that is not a repository.
  expect(meta?.git?.branchName).toBe('main');
  expect(meta?.[NON_REPOSITORY_FOLDERS_META]).toEqual([folderKeyOf(uriOf(plain))]);
});

it('names the root above a folder that is inside a repository', async () => {
  const parent = repository('parent', 'main');
  const inside = join(parent, 'inside');
  mkdirSync(inside, { recursive: true });
  const { client } = await openedIn([inside]);
  const meta = (await stateOf(client))._meta;
  // The folder is not its repository's root, so the root is named and the map
  // is written although there is one folder.
  expect(meta?.[SESSION_REPOSITORIES_META]).toEqual({
    [folderKeyOf(uriOf(inside))]: [ownIn(parent)],
  });
  expect(meta?.git?.branchName).toBe('main');
  expect(meta?.[NON_REPOSITORY_FOLDERS_META]).toBeUndefined();
});

it('does not list a nested root that is another session folder', async () => {
  const first = repository('first', 'main');
  const parent = plainFolder('parent');
  const child = join(parent, 'child');
  mkdirSync(child, { recursive: true });
  makeRepository(child, 'child-main');
  const { client } = await openedIn([first, parent, child]);
  const meta = (await stateOf(client))._meta;
  // The child is the session's own folder, so the plain folder lists nothing
  // inside it, and the child names its own root.
  expect(meta?.[SESSION_REPOSITORIES_META]).toEqual({
    [folderKeyOf(uriOf(first))]: [ownIn(first)],
    [folderKeyOf(uriOf(parent))]: [],
    [folderKeyOf(uriOf(child))]: [ownIn(child)],
  });
  expect(meta?.[NON_REPOSITORY_FOLDERS_META]).toEqual([folderKeyOf(uriOf(parent))]);
});

it('names a later folder that is not a repository', async () => {
  const one = repository('one', 'main');
  const plain = plainFolder('plain-none');
  const { client } = await openedIn([one, plain]);
  const meta = (await stateOf(client))._meta;
  expect(meta?.[NON_REPOSITORY_FOLDERS_META]).toEqual([folderKeyOf(uriOf(plain))]);
  // It has no repository inside it, so none is listed.
  expect(meta?.[SESSION_REPOSITORIES_META]).toBeUndefined();
});

it('writes neither key for a folder that is a repository', async () => {
  const only = repository('only', 'main');
  const { client } = await openedIn([only]);
  const meta = (await stateOf(client))._meta;
  expect(meta?.git?.branchName).toBe('main');
  expect(meta?.[NON_REPOSITORY_FOLDERS_META]).toBeUndefined();
  expect(meta?.[SESSION_REPOSITORIES_META]).toBeUndefined();
});
