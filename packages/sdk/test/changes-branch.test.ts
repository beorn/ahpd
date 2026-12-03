import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitChanges } from '../src/sessions/changes.js';
import { gitWorktrees } from '../src/repo/worktrees.js';
import { createHost } from '../src/host.js';
import { echo } from '../../../examples/echo/agent.js';
import { memorySessions } from '../src/sessions/sessions.js';
import { uriOf } from '../src/resources/fileuri.js';
import type { Peer } from '../src/types/rpc.js';
import { gitSync } from '../../../tools/git.ts';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * Branch Changes: what the branch of a worktree session has, since it was cut.
 *
 * The scope a session with `isolation: worktree` carries, and where the counts
 * of its row come from. It is not the uncommitted changeset and not Session
 * Changes: a session's work is mostly commits, and `git status` says nothing
 * at all about a file that was committed on the branch. What is counted is
 * everything since the branch and its base parted, committed or not.
 */

let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

/** Git's own answer, which is what the assertions are about. */
const gitIn = (dir: string, ...args: string[]): string =>
  gitSync(['-C', dir, ...args]);

/** One git command, for the ones whose output nobody reads. */
const runIn = (dir: string, ...args: string[]): void => { gitSync(['-C', dir, ...args]); };

/** A repository with a commit on `main`, which is what a worktree is cut from. */
const repository = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-branch-'));
  made.push(dir);
  runIn(dir, 'init', '-q', '-b', 'main');
  runIn(dir, 'config', 'user.email', 'test@example.com');
  runIn(dir, 'config', 'user.name', 'Test');
  return dir;
};

const commitAll = (dir: string, message: string): void => {
  runIn(dir, 'add', '-A');
  runIn(dir, 'commit', '-q', '-m', message);
};

/** A branch off `main` with two commits on it, and a third file not committed. */
const branched = (): string => {
  const dir = repository();
  writeFileSync(join(dir, 'base.txt'), 'base\n');
  commitAll(dir, 'base');
  runIn(dir, 'checkout', '-q', '-b', 'work');
  writeFileSync(join(dir, 'first.txt'), 'first\n');
  commitAll(dir, 'first');
  writeFileSync(join(dir, 'second.txt'), 'second\n');
  commitAll(dir, 'second');
  writeFileSync(join(dir, 'third.txt'), 'third\n');
  return dir;
};

describe('what a branch has since it was cut', () => {
  it('shows the two commits and the file that is not one as one list', async () => {
    const dir = branched();
    const source = gitChanges();
    // The scope is offered for a directory git answered for, which is what the
    // host has read before it asks: `git status` is cached per directory.
    await source.refresh?.(dir);

    const state = await source.state(dir, 's1', 'branch', 'main');

    /*
     * The two committed files are the whole reason this scope exists: they are
     * not in `git status` at all, so the uncommitted changeset has never heard
     * of them, and a row that counted only that would say this session did
     * nothing.
     */
    expect(state?.files.map((one) => one.id)).toEqual([
      uriOf(join(dir, 'first.txt')),
      uriOf(join(dir, 'second.txt')),
      uriOf(join(dir, 'third.txt')),
    ]);
    expect(await source.branchSummary?.(dir, 'main')).toEqual({ files: 3, additions: 3, deletions: 0 });
  });

  it('reads each side from the commit the branch parted from, and counts a rename as one', async () => {
    const dir = repository();
    writeFileSync(join(dir, 'kept.txt'), 'one\n');
    writeFileSync(join(dir, 'gone.txt'), 'gone\n');
    writeFileSync(join(dir, 'moved.txt'), 'moved\n');
    commitAll(dir, 'base');
    runIn(dir, 'checkout', '-q', '-b', 'work');
    writeFileSync(join(dir, 'kept.txt'), 'one\ntwo\n');
    writeFileSync(join(dir, 'added.txt'), 'added\n');
    commitAll(dir, 'first');
    runIn(dir, 'mv', 'moved.txt', 'renamed.txt');
    runIn(dir, 'rm', '-q', 'gone.txt');
    commitAll(dir, 'second');
    // One more line, after the last commit: the branch's work and the working
    // tree's are the same list, and this row is both of them at once.
    writeFileSync(join(dir, 'kept.txt'), 'one\ntwo\nthree\n');
    writeFileSync(join(dir, 'fresh.txt'), 'fresh\nlines\n');

    const source = gitChanges();
    await source.refresh?.(dir);
    const state = await source.state(dir, 's1', 'branch', 'main');
    const rows = new Map((state?.files ?? []).map((one) => [one.id, one]));
    const at = (name: string) => rows.get(uriOf(join(dir, name)));

    expect([...rows.keys()].sort()).toEqual([
      uriOf(join(dir, 'added.txt')),
      uriOf(join(dir, 'fresh.txt')),
      uriOf(join(dir, 'gone.txt')),
      uriOf(join(dir, 'kept.txt')),
      uriOf(join(dir, 'renamed.txt')),
    ]);
    // The committed line and the uncommitted one, counted together.
    expect(at('kept.txt')?.edit.diff).toEqual({ added: 2, removed: 0 });
    // A file the fork point does not have is a creation, and one it has and
    // the tree does not is a deletion: a side is left out rather than emptied.
    expect(at('added.txt')?.edit.before).toBeUndefined();
    expect(at('gone.txt')?.edit.after).toBeUndefined();
    expect(at('gone.txt')?.edit.diff).toEqual({ added: 0, removed: 1 });
    // Everything of a file git was never told about is an addition.
    expect(at('fresh.txt')?.edit.diff).toEqual({ added: 2, removed: 0 });
    // A rename is read under the name it came from, so the row shows a move
    // rather than a file that is all new.
    expect(at('renamed.txt')?.edit.before?.uri).toEqual(uriOf(join(dir, 'moved.txt')));
    expect(await source.read?.(at('renamed.txt')?.edit.before?.content.uri as string))
      .toMatchObject({ data: 'moved\n' });
    /*
     * And the anchored side is the fork point rather than `HEAD`: the file's
     * version at the last commit has two lines, and the one this row is read
     * against has one. Reading the wrong end would show the session's own
     * committed work as if the branch had found it there.
     */
    expect(await source.read?.(at('kept.txt')?.edit.before?.content.uri as string))
      .toMatchObject({ data: 'one\n' });
    expect(gitIn(dir, 'show', 'HEAD:kept.txt')).toBe('one\ntwo\n');
    expect(await source.branchSummary?.(dir, 'main')).toEqual({ files: 5, additions: 5, deletions: 1 });
  });

  it('leaves out a file whose timestamp moved and whose content did not, and leaves the index alone', async () => {
    const dir = repository();
    writeFileSync(join(dir, 'touched.txt'), 'same\n');
    writeFileSync(join(dir, 'edited.txt'), 'one\n');
    writeFileSync(join(dir, 'moved.txt'), 'moved\n');
    writeFileSync(join(dir, 'picture.bin'), Buffer.from([0, 1, 2, 0, 255]));
    commitAll(dir, 'base');
    runIn(dir, 'checkout', '-q', '-b', 'work');
    writeFileSync(join(dir, 'edited.txt'), 'one\ntwo\n');
    writeFileSync(join(dir, 'picture.bin'), Buffer.from([0, 9, 9, 0, 255, 7]));
    runIn(dir, 'mv', 'moved.txt', 'renamed.txt');
    commitAll(dir, 'branch work');
    /*
     * The timestamp moves and the content does not. With the refresh off,
     * `--name-status` names it and `--numstat` has no lines to give it, so a
     * row here would say `M` with nothing changed.
     */
    const bumped = new Date(Date.now() + 5000);
    utimesSync(join(dir, 'touched.txt'), bumped, bumped);

    const source = gitChanges();
    const indexBefore = readFileSync(join(dir, '.git', 'index'));
    const state = await source.state(dir, 's1', 'branch', 'main');
    const indexAfter = readFileSync(join(dir, '.git', 'index'));

    // A real edit, a binary edit and a rename are all still rows: `--numstat`
    // lists them, under the new path for the rename and as `-`/`-` for the
    // binary file.
    expect((state?.files ?? []).map((one) => one.id).sort()).toEqual([
      uriOf(join(dir, 'edited.txt')),
      uriOf(join(dir, 'picture.bin')),
      uriOf(join(dir, 'renamed.txt')),
    ].sort());
    expect(await source.branchSummary?.(dir, 'main')).toEqual({ files: 3, additions: 1, deletions: 0 });
    // And the read leaves the index as it found it.
    expect(indexAfter.equals(indexBefore)).toBe(true);
  });

  it('diffs a recorded local base against the local branch, and a recorded remote base against the remote one', async () => {
    const dir = repository();
    writeFileSync(join(dir, 'base.txt'), 'base\n');
    commitAll(dir, 'base');
    const forked = gitIn(dir, 'rev-parse', 'HEAD').trim();
    writeFileSync(join(dir, 'later.txt'), 'later\n');
    commitAll(dir, 'pushed');
    // The person forked from the pushed commit, and their local `main` is now
    // behind `origin/main`, having never been fetched since.
    runIn(dir, 'update-ref', 'refs/remotes/origin/main', gitIn(dir, 'rev-parse', 'HEAD').trim());
    runIn(dir, 'checkout', '-q', '-b', 'work');
    writeFileSync(join(dir, 'first.txt'), 'first\n');
    commitAll(dir, 'first');
    runIn(dir, 'update-ref', 'refs/heads/main', forked);

    const source = gitChanges();
    // A recorded `main` is the local `main`: `later.txt` is on the branch and
    // not on the local base, so it is the branch's work too.
    expect((await source.state(dir, 's1', 'branch', 'main'))?.files.map((one) => one.id).sort())
      .toEqual([uriOf(join(dir, 'later.txt')), uriOf(join(dir, 'first.txt'))].sort());
    // A recorded `origin/main` is `origin/main`: `later.txt` is on both sides.
    expect((await source.state(dir, 's1', 'branch', 'origin/main'))?.files.map((one) => one.id))
      .toEqual([uriOf(join(dir, 'first.txt'))]);
  });

  it('counts from the commit a tree was cut from, so the local base is not the session\'s work', async () => {
    const dir = repository();
    writeFileSync(join(dir, 'base.txt'), 'base\n');
    commitAll(dir, 'base');
    // What was pushed, and what the person's own `main` did after that.
    runIn(dir, 'update-ref', 'refs/remotes/origin/main', gitIn(dir, 'rev-parse', 'HEAD').trim());
    writeFileSync(join(dir, 'unpushed.txt'), 'unpushed\n');
    commitAll(dir, 'unpushed');
    // A tree cut now starts on the local commit that was never pushed, which
    // is what the host records as its cut commit.
    const place = mkdtempSync(join(tmpdir(), 'ahpd-cut-'));
    made.push(place);
    const tree = join(place, 'tree');
    runIn(dir, 'worktree', 'add', '-q', '-b', 'agents/a1', tree);
    const cut = gitIn(tree, 'rev-parse', 'HEAD').trim();
    writeFileSync(join(tree, 'session.txt'), 'session\n');

    const source = gitChanges();

    /*
     * A recorded `main` is the local `main`, which already holds the commit
     * the tree was cut from: the commit that was on `main` before the cut is
     * not the session's work. `origin/main` is older than the local base, but
     * it is not what the diff is made against.
     */
    expect(await source.branchSummary?.(tree, 'main')).toEqual({ files: 1, additions: 1, deletions: 0 });
    // The cut commit counts the same work, and is what `cut` mode diffs against.
    expect(await source.branchSummary?.(tree, cut)).toEqual({ files: 1, additions: 1, deletions: 0 });
    // And the branch scope's rows are read against that same commit, so what
    // the row counts and what it lists agree.
    const state = await source.state(tree, 's1', 'branch', cut);
    expect(state?.files.map((one) => one.id)).toEqual([uriOf(join(tree, 'session.txt'))]);
  });

  it('falls back to HEAD for a base this repository has never had', async () => {
    const dir = branched();
    const source = gitChanges();

    const state = await source.state(dir, 's1', 'branch', 'never-heard-of-it');

    // Nothing of the branch's own commits, since HEAD is where they are: what
    // is left is the working tree, which is the one side there is.
    expect(state?.files.map((one) => one.id)).toEqual([uriOf(join(dir, 'third.txt'))]);
  });

  it('is offered to a session with a worktree, and to no other', async () => {
    const dir = branched();
    const source = gitChanges();
    await source.refresh?.(dir);

    // A session in a directory rather than in a worktree of its own: the host
    // passes no base, because there is no branch that is this session's.
    expect(source.scopes(dir, 's1').map((one) => one.id)).not.toContain('branch');
    expect(source.scopes(dir, 's1', 'main').find((one) => one.id === 'branch'))
      .toMatchObject({ label: 'Branch Changes', changeKind: 'branch' });
    // And a base is the whole of what it takes to answer one.
    expect(await source.branchSummary?.(dir)).toBeUndefined();
  });
});

describe('commit on the base branch', () => {
  it('offers Commit when the checked-out branch is the local base', async () => {
    const dir = branched();
    const source = gitChanges();
    await source.refresh?.(dir);
    expect(source.operations?.(dir, 's1', 'branch', { base: 'work', branchName: 'work' }).map((one) => one.id))
      .toContain('commit');
  });

  it('offers Commit when the base is the branch\'s upstream with nothing outgoing', async () => {
    const dir = branched();
    const source = gitChanges();
    await source.refresh?.(dir);
    expect(source.operations?.(dir, 's1', 'branch', { base: 'origin/work', branchName: 'work', upstreamBranchName: 'origin/work', outgoingChanges: 0 }).map((one) => one.id))
      .toContain('commit');
  });

  it('does not offer Commit on a branch with an outgoing commit', async () => {
    const dir = branched();
    const source = gitChanges();
    await source.refresh?.(dir);
    expect(source.operations?.(dir, 's1', 'branch', { base: 'origin/work', branchName: 'work', upstreamBranchName: 'origin/work', outgoingChanges: 1 }).map((one) => one.id))
      .not.toContain('commit');
  });
});

describe('a folder session\'s branch', () => {
  const peer = (): Peer & { notes: { method: string; params: unknown }[] } => {
    const notes: { method: string; params: unknown }[] = [];
    return {
      notes,
      send: () => {},
      notify: (method, params) => notes.push({ method, params }),
      request: async () => ({}),
      answered: () => {},
      close: () => {},
    };
  };

  /** A repository with `main` pushed to `origin`, and `feature` one commit ahead of it. */
  const folderRepository = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'ahpd-folder-'));
    made.push(root);
    const dir = join(root, 'project');
    mkdirSync(dir);
    runIn(dir, 'init', '-q', '-b', 'main');
    runIn(dir, 'config', 'user.email', 'test@example.com');
    runIn(dir, 'config', 'user.name', 'Test');
    writeFileSync(join(dir, 'base.txt'), 'base\n');
    runIn(dir, 'add', '-A');
    runIn(dir, 'commit', '-qm', 'base');
    runIn(dir, 'clone', '-q', '--bare', dir, join(root, 'remote.git'));
    runIn(dir, 'remote', 'add', 'origin', join(root, 'remote.git'));
    runIn(dir, 'fetch', '-q', 'origin');
    runIn(dir, 'remote', 'set-head', 'origin', 'main');
    runIn(dir, 'branch', '--set-upstream-to=origin/main', 'main');
    runIn(dir, 'checkout', '-q', '-b', 'feature');
    writeFileSync(join(dir, 'feature.txt'), 'feature\n');
    runIn(dir, 'add', '-A');
    runIn(dir, 'commit', '-qm', 'feature');
    return root;
  };

  type Snapshot = { snapshot: { state: { files: { id: string }[]; operations?: { id: string }[] } } };
  const filesOf = (state: Snapshot['snapshot']['state']): string[] => state.files.map((one) => one.id).sort();
  const opsOf = (state: Snapshot['snapshot']['state']): string[] => (state.operations ?? []).map((one) => one.id);

  const startFolder = async (root: string, gitFacts: Record<string, unknown> | undefined) => {
    const store = memorySessions();
    const host = createHost({
      path: root,
      agents: [echo({ path: join(root, 'project'), pace: 0 })],
      worktrees: gitWorktrees(),
      changes: gitChanges(),
      sessions: store,
      directories: { meta: () => (gitFacts === undefined ? undefined : { git: gitFacts }) },
    });
    const client = host.accept(peer());
    await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
    const uri = 'ahp-session:/folder';
    await client.handle({
      method: 'createSession',
      params: { channel: uri, provider: 'echo', workingDirectories: [uriOf(join(root, 'project'))] },
    });
    const { defaultChat } = (await client.handle({ method: 'subscribe', params: { channel: uri } }) as {
      snapshot: { state: { defaultChat: string } };
    }).snapshot.state;
    const turns = async (): Promise<number> => ((await client.handle({ method: 'subscribe', params: { channel: defaultChat } }) as {
      snapshot: { state: { turns: unknown[] } };
    }).snapshot.state.turns.length);
    const before = await turns();
    await client.handle({
      method: 'dispatchAction',
      params: { channel: defaultChat, clientSeq: 0, action: { type: 'chat/turnStarted', turnId: 'first', startedAt: new Date().toISOString(), message: { text: 'hello', origin: { kind: 'user' } } } },
    });
    for (const until = Date.now() + 5000; Date.now() < until && await turns() === before;) await new Promise((r) => { setTimeout(r, 10); });
    return { host, client, store, uri, changeset: `${uri}/changeset/branch` };
  };

  const untilState = async (client: Awaited<ReturnType<typeof startFolder>>['client'], changeset: string, done: (state: Snapshot['snapshot']['state']) => boolean): Promise<Snapshot['snapshot']['state']> => {
    for (let tries = 0; tries < 200; tries++) {
      const state = (await client.handle({ method: 'subscribe', params: { channel: changeset } }) as Snapshot).snapshot.state;
      if (done(state)) return state;
      await new Promise((r) => { setTimeout(r, 20); });
    }
    throw new Error(`${changeset} never got there`);
  };

  it('lists the files a feature branch has since the default\'s remote', async () => {
    const root = folderRepository();
    const { host, client, store, changeset } = await startFolder(root, undefined);

    // The recorded base is the default branch's remote, not the branch the
    // folder is on.
    expect(store.baseRef?.('folder')).toBe('refs/remotes/origin/main');
    const state = await untilState(client, changeset, (one) => filesOf(one).length === 1);
    expect(filesOf(state)).toEqual([uriOf(join(root, 'project', 'feature.txt'))]);
    await host.close();
  });

  it('lists the uncommitted files on the default branch, and offers Commit', async () => {
    const root = folderRepository();
    const dir = join(root, 'project');
    runIn(dir, 'checkout', '-q', 'main');
    writeFileSync(join(dir, 'draft.txt'), 'draft\n');
    const { host, client, store, changeset } = await startFolder(root, { branchName: 'main', upstreamBranchName: 'origin/main', outgoingChanges: 0, hasGitHubRemote: false });

    expect(store.baseRef?.('folder')).toBe('refs/remotes/origin/main');
    const state = await untilState(client, changeset, (one) => filesOf(one).length === 1 && opsOf(one).includes('commit'));
    expect(filesOf(state)).toEqual([uriOf(join(dir, 'draft.txt'))]);
    await host.close();
  });
});
