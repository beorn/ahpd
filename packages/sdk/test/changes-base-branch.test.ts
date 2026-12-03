import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitChanges } from '../src/sessions/changes.js';
import { baseCandidates, gitWorktrees } from '../src/repo/worktrees.js';
import { createHost } from '../src/host.js';
import { echo } from '../../../examples/echo/agent.js';
import { fileSessions, memorySessions } from '../src/sessions/sessions.js';
import { uriOf } from '../src/resources/fileuri.js';
import type { Peer } from '../src/types/rpc.js';
import { gitSync } from '../../../tools/git.ts';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * The base Branch Changes compares against, as a person picks it.
 *
 * `list-base-branches` answers the full refs a picker can offer, and
 * `set-base-branch` records the one chosen, which the rows are then read
 * against. A ref the picker could not have offered is refused, and the choice
 * survives a restart.
 */

let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

const runIn = (dir: string, ...args: string[]): void => { gitSync(['-C', dir, ...args]); };

/** A repository with a pushed commit, then an unpushed one on `main`. */
const repository = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-base-'));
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
  writeFileSync(join(dir, 'unpushed.txt'), 'unpushed\n');
  runIn(dir, 'add', '-A');
  runIn(dir, 'commit', '-qm', 'unpushed');
  return root;
};

const project = (root: string): string => join(root, 'project');

const answerOf = (followUp: { content: { uri: string } } | undefined): { refs: string[]; defaultRef?: string } => {
  const uri = followUp?.content.uri ?? '';
  return JSON.parse(decodeURIComponent(uri.slice('data:application/json,'.length)));
};

describe('what the base-branch picker reads', () => {
  it('lists every local and remote branch as a full ref, newest first, with the default', async () => {
    const dir = project(repository());
    writeFileSync(join(dir, 'second.txt'), 'second\n');
    runIn(dir, 'checkout', '-q', '-b', 'work');
    runIn(dir, 'add', '-A');
    // A later committer date than the commits `repository` made, so the
    // newest-first order is not decided by two commits in the same second.
    gitSync(['-C', dir, 'commit', '-qm', 'second'], { env: { ...process.env, GIT_COMMITTER_DATE: '2030-01-01T00:00:00Z', GIT_AUTHOR_DATE: '2030-01-01T00:00:00Z' } });

    const answer = await baseCandidates(dir);

    expect(answer.refs).toContain('refs/heads/main');
    expect(answer.refs).toContain('refs/heads/work');
    expect(answer.refs).toContain('refs/remotes/origin/main');
    // A remote's HEAD is a symbolic ref, not a branch somebody picks.
    expect(answer.refs.every((one) => !one.endsWith('/HEAD'))).toBe(true);
    // Newest commit first: `work` holds the newest one.
    expect(answer.refs.indexOf('refs/heads/work')).toBeLessThan(answer.refs.indexOf('refs/heads/main'));
    expect(answer.defaultRef).toBe('refs/remotes/origin/main');
  });

  it('answers list-base-branches as the picker reads it', async () => {
    const dir = project(repository());
    const source = gitChanges();
    const result = await source.invoke!({ dir, session: 's1', scope: 'branch', operationId: 'list-base-branches' });

    const answer = answerOf(result.followUp);
    expect(answer.refs).toContain('refs/heads/main');
    expect(answer.refs).toContain('refs/remotes/origin/main');
    expect(answer.defaultRef).toBe('refs/remotes/origin/main');
  });

  it('accepts a ref the picker listed, and refuses one it did not', async () => {
    const dir = project(repository());
    const source = gitChanges();

    const set = await source.invoke!({
      dir, session: 's1', scope: 'branch', operationId: 'set-base-branch', meta: { 'vscode.baseBranchRef': 'refs/remotes/origin/main' },
    });
    expect(set).toEqual({ baseBranchRef: 'refs/remotes/origin/main' });

    await expect(source.invoke!({
      dir, session: 's1', scope: 'branch', operationId: 'set-base-branch', meta: { 'vscode.baseBranchRef': 'refs/heads/never-heard-of-it' },
    })).rejects.toMatchObject({ code: -32602 });
  });

  it('offers the pair on the Branch scope and on no other', async () => {
    const dir = project(repository());
    const source = gitChanges();
    await source.refresh?.(dir);
    const ids = (scope: string) => source.operations?.(dir, 's1', scope, undefined)?.map((one) => one.id) ?? [];
    expect(ids('branch')).toEqual(expect.arrayContaining(['list-base-branches', 'set-base-branch']));
    expect(ids('uncommitted')).not.toContain('list-base-branches');
    expect(ids('session')).not.toContain('set-base-branch');
  });
});

describe('setting the base a session compares against', () => {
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

  type Snapshot = { snapshot: { state: { files: { id: string }[]; operations?: { id: string }[] } } };
  const filesOf = (state: Snapshot['snapshot']['state']): string[] => state.files.map((one) => one.id).sort();
  const opsOf = (state: Snapshot['snapshot']['state']): string[] => (state.operations ?? []).map((one) => one.id);

  /** A host with a worktree session cut from `main`, one finished turn in. */
  const started = async (root: string, store: ReturnType<typeof memorySessions>) => {
    const host = createHost({
      path: root,
      agents: [echo({ path: project(root), pace: 0 })],
      worktrees: gitWorktrees(),
      changes: gitChanges(),
      sessions: store,
    });
    const client = host.accept(peer());
    await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
    const uri = 'ahp-session:/named';
    await client.handle({
      method: 'createSession',
      params: { channel: uri, provider: 'echo', workingDirectories: [uriOf(project(root))], config: { isolation: 'worktree', branch: 'main' } },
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
    return { host, client, uri, changeset: `${uri}/changeset/branch` };
  };

  /** Read the changeset until it answers the predicate, then answer its state. */
  const untilState = async (client: Awaited<ReturnType<typeof started>>['client'], changeset: string, done: (state: Snapshot['snapshot']['state']) => boolean): Promise<Snapshot['snapshot']['state']> => {
    for (let tries = 0; tries < 200; tries++) {
      const state = (await client.handle({ method: 'subscribe', params: { channel: changeset } }) as Snapshot).snapshot.state;
      if (done(state)) return state;
      await new Promise((r) => { setTimeout(r, 20); });
    }
    throw new Error(`${changeset} never got there`);
  };

  it('moves the Branch rows to the chosen base, and keeps the choice', async () => {
    const root = repository();
    const store = memorySessions();
    const { host, client, changeset } = await started(root, store);

    // The session's own commit, ahead of `main`, is what the rows count.
    const where = store.worktree?.('named')?.path as string;
    writeFileSync(join(where, 'session.txt'), 'session\n');
    runIn(where, 'add', '-A');
    runIn(where, 'commit', '-qm', 'session');

    const first = await untilState(client, changeset, (state) => opsOf(state).includes('set-base-branch'));
    // Against the recorded `refs/heads/main`, `unpushed.txt` is already on the
    // base, so it is not the session's work.
    expect(filesOf(first)).toEqual([uriOf(join(where, 'session.txt'))]);

    await client.handle({
      method: 'invokeChangesetOperation',
      params: { channel: changeset, operationId: 'set-base-branch', _meta: { 'vscode.baseBranchRef': 'refs/remotes/origin/main' } },
    });

    const after = await untilState(client, changeset, (state) => filesOf(state).length === 2);
    expect(filesOf(after)).toEqual([
      uriOf(join(where, 'session.txt')),
      uriOf(join(where, 'unpushed.txt')),
    ].sort());
    // And the choice is what the store keeps.
    expect(store.baseRef?.('named')).toBe('refs/remotes/origin/main');

    await host.close();
  });

  it('refuses a ref the picker did not list, and the store keeps the base it had', async () => {
    const root = repository();
    const store = memorySessions();
    const { host, client, changeset } = await started(root, store);
    await untilState(client, changeset, (state) => opsOf(state).includes('set-base-branch'));

    await expect(client.handle({
      method: 'invokeChangesetOperation',
      params: { channel: changeset, operationId: 'set-base-branch', _meta: { 'vscode.baseBranchRef': 'refs/heads/nope' } },
    })).rejects.toMatchObject({ code: -32602 });
    // Nothing was recorded, so the recorded ref stands.
    expect(store.baseRef?.('named')).toBeUndefined();
    expect(store.worktree?.('named')?.baseRef).toBe('refs/heads/main');

    await host.close();
  });

  it('is there after a restart', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ahpd-base-store-')), 'sessions');
    made.push(dir);
    mkdirSync(dir);
    const first = fileSessions({ dir });
    first.setBaseRef?.('a', undefined, 'refs/remotes/origin/main');
    first.flush?.();
    first.close?.();
    const second = fileSessions({ dir });
    try {
      expect(second.baseRef?.('a')).toBe('refs/remotes/origin/main');
    } finally {
      second.close?.();
    }
  });
});
