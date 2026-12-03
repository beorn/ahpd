/*
 * A changeset lists every repository's changes, not the first folder's alone.
 *
 * A session may work in more than one folder, and each folder is its own
 * repository. Uncommitted Changes reads every repository of the session and
 * merges the rows by file URI, at most 16 repositories and five Git reads at a
 * time. A repository that cannot be read is left out and named under
 * `vscode.changesetFolderFailures`, keyed by the changeset URI that could not
 * read it, and the changeset fails only when every repository failed.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentChangesetFolderFailuresMeta.ts#L6-L50
 */

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { clearFolder } from '../../../tools/holders.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { CHANGESET_FOLDER_FAILURES_META } from '../src/host/facts.js';
import { fileResources } from '../src/resources/resources.js';
import { uriOf } from '../src/resources/fileuri.js';
import { shellTerminals } from '../src/machines/terminals.js';
import { gitBranches } from '../src/repo/git.js';
import { gitChanges } from '../src/sessions/changes.js';
import { echo } from '../../../examples/echo/agent.js';
import { hello, settle } from './support/host.js';
import { gitSync } from '../../../tools/git.ts';
import type { ChangesetFile, ChangesetSource } from '../src/types/changes.js';
import type { Agent } from '../src/types/agent.js';
import type { Peer } from '../src/types/rpc.js';

const SESSION = 'ahp-session:/repositories';
const CHANGESET = `${SESSION}/changeset/uncommitted`;

let made: string[] = [];
let hosts: ReturnType<typeof createHost>[] = [];
afterEach(async () => {
  // Each host first: one left open still watches the case's repositories, and
  // Windows refuses to remove a folder that is watched (EBUSY).
  for (const host of hosts) await host.close();
  hosts = [];
  for (const dir of made) clearFolder(dir);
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
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `ahpd-repos-${name}-`)));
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
    request: async () => ({}),
    answered: () => {},
    close: () => {},
  };
}

type Client = ReturnType<ReturnType<typeof createHost>['accept']>;

/**
 * A host with a session working in `folders`, watched like a client watching
 * the uncommitted changeset.
 *
 * The changeset subscription is what makes the host find the folders'
 * repositories and read each of them, so it is part of the setup rather than
 * an assertion.
 */
const openedIn = async (folders: string[], changes: ChangesetSource = gitChanges()): Promise<{ client: Client }> => {
  const base = echo({ path: folders[0] as string, pace: 0 });
  const agent: Agent = { ...base, multipleDirectories: true };
  const host = createHost({
    path: folders[0] as string,
    agents: [agent],
    resources: fileResources(),
    terminals: shellTerminals(),
    directories: gitBranches(),
    changes,
  });
  hosts.push(host);
  const client = host.accept(peer());
  await client.handle(hello(['0.9.0']));
  await client.handle({
    method: 'createSession',
    params: { channel: SESSION, provider: 'echo', workingDirectories: folders.map(uriOf) },
  });
  await settle(8);
  await client.handle({ method: 'subscribe', params: { channel: SESSION } });
  await client.handle({ method: 'subscribe', params: { channel: CHANGESET } });
  await settle(8);
  return { client };
};

/** What a client subscribed to the uncommitted changeset is looking at. */
const filesOf = async (client: Client): Promise<ChangesetFile[]> =>
  ((await client.handle({ method: 'subscribe', params: { channel: CHANGESET } })) as {
    snapshot: { state: { files: ChangesetFile[] } };
  }).snapshot.state.files;

/** The parts of a session's `_meta` these cases read. */
interface Meta {
  'vscode.changesetFolderFailures'?: Record<string, { folder: string; message: string; detail?: string }[]>;
}

const metaOf = async (client: Client): Promise<Meta | undefined> =>
  ((await client.handle({ method: 'subscribe', params: { channel: SESSION } })) as {
    snapshot: { state: { _meta?: Meta } };
  }).snapshot.state._meta;

it('lists the uncommitted files of every repository the session works in', async () => {
  const one = repository('one', 'main');
  const two = repository('two', 'second');
  const first = join(one, 'first.txt');
  const second = join(two, 'second.txt');
  writeFileSync(first, 'one\n');
  writeFileSync(second, 'two\n');
  const { client } = await openedIn([one, two]);
  // Both repositories' rows, in the order their folders were given.
  expect((await filesOf(client)).map((file) => file.id)).toEqual([uriOf(first), uriOf(second)]);
});

it('names a repository it could not read, and shows the other\'s rows', async () => {
  const good = repository('good', 'main');
  const dirty = join(good, 'dirty.txt');
  writeFileSync(dirty, 'good\n');
  const plain = plainFolder('plain-broken');
  const broken = join(plain, 'broken');
  // A `.git` is what discovery reads as a repository one level inside the
  // plain folder; git then refuses it, so the read fails rather than never
  // running.
  mkdirSync(join(broken, '.git'), { recursive: true });
  const { client } = await openedIn([good, plain]);
  // The repository that answered still shows its rows.
  expect((await filesOf(client)).map((file) => file.id)).toEqual([uriOf(dirty)]);
  // The one that did not is named, by the changeset that could not read it.
  expect((await metaOf(client))?.[CHANGESET_FOLDER_FAILURES_META]).toEqual({
    [CHANGESET]: [{ folder: uriOf(broken), message: 'The changes of this folder could not be computed.' }],
  });
});

/*
 * Seventeen repositories, each made and read through git: more than 20 s on a
 * busy Windows runner, where every git call is a process of its own.
 */
const MANY_REPOSITORIES_MS = process.platform === 'win32' ? 60_000 : 20_000;

it('reads at most 16 repositories', { timeout: MANY_REPOSITORIES_MS }, async () => {
  const folders = Array.from({ length: 17 }, (_, at) => repository(`many-${at}`, 'main'));
  const dirty = folders.map((dir, at) => {
    const path = join(dir, `dirty-${at}.txt`);
    writeFileSync(path, `${at}\n`);
    return path;
  });
  const source = gitChanges();
  const read: string[] = [];
  const counted: ChangesetSource = {
    ...source,
    state: (dir, session, scope, base) => {
      read.push(dir);
      return source.state(dir, session, scope, base);
    },
  };
  const { client } = await openedIn(folders, counted);
  // The first 16 repositories' rows, and nothing of the seventeenth.
  expect((await filesOf(client)).map((file) => file.id)).toEqual(dirty.slice(0, 16).map(uriOf));
  // It was not read either, so the bound is on the reads and not only on the
  // rows.
  const looked = [...new Set(read)];
  expect(looked).toHaveLength(16);
  expect(looked).not.toContain(folders[16]);
});
