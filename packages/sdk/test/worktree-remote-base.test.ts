import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { gitSync } from '../../../tools/git.ts';
import { echo } from '../../../examples/echo/agent.js';
import { createHost as openHost } from '../src/host.js';
import { gitWorktrees } from '../src/repo/worktrees.js';
import { localPath, uriOf } from '../src/resources/fileuri.js';
import type { HostOptions } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import type { Worktrees } from '../src/types/worktrees.js';

/*
 * A remote base is fetched before the cut.
 *
 * Against a bare remote and a real clone, because the whole question is what
 * the clone's `refs/remotes/origin/main` points at when `git worktree add`
 * reads it: a clone that has not fetched, and a commit pushed to the remote
 * after it, is the only arrangement that tells a fetch from no fetch.
 */

let made: string[] = [];

const hosts: ReturnType<typeof openHost>[] = [];
const createHost = (options: HostOptions): ReturnType<typeof openHost> => {
  const host = openHost(options);
  hosts.push(host);
  return host;
};

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.close()));
  for (const dir of made) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  made = [];
});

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

/** A commit on a fresh clone, pushed to the remote, with a file the served clone has never fetched. */
const pushedAfter = (origin: string, root: string): void => {
  const other = join(root, 'other');
  gitSync(['clone', '-q', origin, other]);
  gitSync(['-C', other, 'config', 'user.email', 'test@example.com']);
  gitSync(['-C', other, 'config', 'user.name', 'Test']);
  writeFileSync(join(other, 'fresh.txt'), 'from the remote\n');
  gitSync(['-C', other, 'add', '-A']);
  gitSync(['-C', other, 'commit', '-q', '-m', 'fresh']);
  gitSync(['-C', other, 'push', '-q', 'origin', 'main']);
};

/**
 * A bare remote, the clone the host serves, and a commit pushed to the remote
 * after that clone: the file is on the remote and not yet in the clone.
 */
const staleClone = (): { root: string; clone: string; origin: string } => {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-remote-'));
  made.push(root);
  const first = join(root, 'first');
  mkdirSync(first);
  const run = (...args: string[]): string => gitSync(['-C', first, ...args]);
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'test@example.com');
  run('config', 'user.name', 'Test');
  writeFileSync(join(first, 'tracked.txt'), 'tracked\n');
  run('add', '-A');
  run('commit', '-q', '-m', 'first');

  const origin = join(root, 'origin.git');
  gitSync(['clone', '-q', '--bare', first, origin]);
  const clone = join(root, 'clone');
  gitSync(['clone', '-q', origin, clone]);
  pushedAfter(origin, root);
  return { root, clone, origin };
};

/** The git port, with each fetch and its answer on record. */
const observed = () => {
  const base = gitWorktrees();
  const calls: { base: string; answer: string }[] = [];
  const port: Worktrees = {
    ...base,
    fetchBranch: async (repository, on) => {
      try {
        const answer = await base.fetchBranch!(repository, on);
        calls.push({ base: on, answer });
        return answer;
      }
      catch (error) {
        calls.push({ base: on, answer: 'failed' });
        throw error;
      }
    },
  };
  return { port, calls };
};

/** A host serving `root`, in a session on `branch` in a worktree, after its first send. */
const cut = async (
  root: string,
  clone: string,
  branch: string,
  worktrees: Worktrees,
  lines: { line: string; level?: string }[],
) => {
  const host = createHost({
    path: root,
    agents: [echo({ path: clone, pace: 0 })],
    worktrees,
    onEvent: (line, level) => lines.push(level === undefined ? { line } : { line, level }),
  });
  const client = host.accept(peer());
  await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
  const uri = 'ahp-session:/based';
  await client.handle({
    method: 'createSession',
    params: {
      channel: uri,
      provider: 'echo',
      workingDirectories: [uriOf(clone)],
      config: { isolation: 'worktree', branch },
    },
  });
  const { defaultChat } = (await client.handle({ method: 'subscribe', params: { channel: uri } }) as {
    snapshot: { state: { defaultChat: string } };
  }).snapshot.state;
  // The first send, which makes the tree and finishes the turn.
  const turns = async (): Promise<number> => ((await client.handle({ method: 'subscribe', params: { channel: defaultChat } }) as {
    snapshot: { state: { turns: unknown[] } };
  }).snapshot.state.turns.length);
  const before = await turns();
  await client.handle({
    method: 'dispatchAction',
    params: {
      channel: defaultChat,
      clientSeq: 0,
      action: {
        type: 'chat/turnStarted',
        turnId: 'first',
        startedAt: new Date().toISOString(),
        message: { text: 'hello', origin: { kind: 'user' } },
      },
    },
  });
  for (const until = Date.now() + WAIT_MS; Date.now() < until && await turns() === before;) {
    await new Promise((r) => { setTimeout(r, 10); });
  }
  if (await turns() === before) throw new Error(`the first turn on ${uri} did not end in ${WAIT_MS} ms`);
  const state = (await client.handle({ method: 'subscribe', params: { channel: uri } }) as {
    snapshot: { state: { workingDirectories: string[] } };
  }).snapshot.state;
  return localPath(state.workingDirectories[0] ?? '');
};

describe('a session cut from a branch that names a remote', () => {
  it('starts from the commit the remote holds now, not the one the clone last fetched', async () => {
    const { root, clone } = staleClone();
    const { port, calls } = observed();
    const lines: { line: string; level?: string }[] = [];
    const where = await cut(root, clone, 'origin/main', port, lines);
    expect(calls).toEqual([{ base: 'origin/main', answer: 'fetched' }]);
    expect(existsSync(join(where, 'fresh.txt'))).toBe(true);
    expect(lines.filter((one) => one.level === 'warn' && one.line.includes('could not fetch'))).toEqual([]);
  });

  it('starts from a local branch as it stands', async () => {
    const { root, clone } = staleClone();
    const { port, calls } = observed();
    const lines: { line: string; level?: string }[] = [];
    const where = await cut(root, clone, 'main', port, lines);
    expect(calls).toEqual([{ base: 'main', answer: 'local' }]);
    // The local `main` is the clone's own, and the commit stays on the remote.
    expect(existsSync(join(where, 'fresh.txt'))).toBe(false);
    expect(lines.filter((one) => one.level === 'warn' && one.line.includes('could not fetch'))).toEqual([]);
  });

  it('goes on cutting from the ref as it is when the fetch fails, and says so once', async () => {
    const { root, clone, origin } = staleClone();
    // The remote gone, which is a fetch that cannot run rather than one that
    // answers late: the tree is still there to cut from the stale ref.
    rmSync(origin, { recursive: true, force: true });
    const { port, calls } = observed();
    const lines: { line: string; level?: string }[] = [];
    const where = await cut(root, clone, 'origin/main', port, lines);
    expect(calls).toEqual([{ base: 'origin/main', answer: 'failed' }]);
    const warned = lines.filter((one) => one.level === 'warn' && one.line.includes('origin/main'));
    expect(warned).toHaveLength(1);
    expect(existsSync(join(where, 'tracked.txt'))).toBe(true);
    expect(existsSync(join(where, 'fresh.txt'))).toBe(false);
  });
});
