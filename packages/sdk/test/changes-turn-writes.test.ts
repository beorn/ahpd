import { WAIT_MS } from '../../../tools/wait.ts';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { clearFolderSoon } from '../../../tools/holders.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { gitChanges } from '../src/sessions/changes.js';
import { createHost as makeHost } from '../src/host.js';
import { fileResources, uriOf } from '../src/resources/resources.js';
import { shellTerminals } from '../src/machines/terminals.js';
import { echo } from '../../../examples/echo/agent.js';
import type { Agent, Start } from '../src/types/agent.js';
import type { ChangesetSource } from '../src/types/changes.js';
import type { Peer, Request } from '../src/types/rpc.js';
import type { Session } from '../src/types/session.js';
import { gitSync } from '../../../tools/git.ts';

/*
 * A command an agent runs writes files itself, and the host hears nothing of
 * them until the turn ends. Under `turnWrites: poll` each folder of a session
 * with a running turn is read again every 2 s; under `watch` a recursive watch
 * on the working tree does it at once. Both end at the turn's end.
 */

const CHANGESET = 'ahp-session:/s/changeset/uncommitted';
const URI = 'ahp-session:/s';

let made: string[] = [];
/** The hosts a case made, closed before its folders are removed. */
let hosts: ReturnType<typeof makeHost>[] = [];
const createHost = (...args: Parameters<typeof makeHost>): ReturnType<typeof makeHost> => {
  const host = makeHost(...args);
  hosts.push(host);
  return host;
};
afterEach(async () => {
  // A poll timer is a fake one, and a read it began belongs to this case.
  vi.useRealTimers();
  // Each host first: one left open still watches the case's repository, and
  // Windows refuses to remove a folder that is watched (EBUSY).
  for (const host of hosts) await host.close();
  hosts = [];
  for (const dir of made) await clearFolderSoon(dir);
  made = [];
});

const git = (dir: string, ...args: string[]): string =>
  gitSync(['-C', dir, ...args]).trim();

const repository = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-writes-'));
  made.push(dir);
  gitSync(['init', '-q', '-b', 'main', dir]);
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
  writeFileSync(join(dir, 'tracked.txt'), 'one\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'first');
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

const settle = async (times = 10): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => { setTimeout(r, 0); });
};

const waitFor = async (ready: () => Promise<boolean> | boolean, ms = WAIT_MS): Promise<void> => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await ready()) return;
    await new Promise((r) => { setTimeout(r, 25); });
  }
  throw new Error('the change never arrived');
};

const channelActions = (p: ReturnType<typeof peer>, channel: string): Record<string, unknown>[] => p.notes
  .filter((n) => n.method === 'action')
  .map((n) => n.params as { channel: string; action: Record<string, unknown> })
  .filter((n) => n.channel === channel)
  .map((n) => n.action);

const carriedFiles = (p: ReturnType<typeof peer>, channel: string, name: string): boolean =>
  channelActions(p, channel).some((one) => JSON.stringify(one.files ?? '').includes(name));

/** The chat the host minted for the session, read off its state as a client reads it. */
const mintedChat = async (client: { handle(request: unknown): Promise<unknown> }): Promise<string> =>
  ((await client.handle({ method: 'subscribe', params: { channel: URI } })) as { snapshot: { state: { defaultChat: string } } }).snapshot.state.defaultChat;

/** A client on one session in `dir`, watching the session and nothing else. */
const open = async (dir: string, changes: ChangesetSource, agent: Agent, turnWrites?: 'poll' | 'watch') => {
  const host = createHost({
    path: dir,
    agents: [agent],
    resources: fileResources(),
    terminals: shellTerminals(),
    changes,
    ...(turnWrites === undefined ? {} : { turnWrites }),
  });
  const p = peer();
  const client = host.accept(p);
  await client.handle({
    method: 'initialize',
    params: { clientId: 'probe', protocolVersions: ['0.9.0'], initialSubscriptions: ['ahp-root://'] },
  });
  await client.handle({
    method: 'createSession',
    params: { channel: URI, provider: 'echo', workingDirectories: [uriOf(dir)] },
  });
  await client.handle({ method: 'subscribe', params: { channel: URI } });
  await settle(8);
  return { client, peer: p };
};

const started = (chat: string, turnId = 't1'): Request => ({
  method: 'dispatchAction',
  params: {
    channel: chat,
    action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'hi', origin: { kind: 'user' } } },
  },
});

/**
 * An echo backend whose turns never end by themselves, and whose emitter the
 * test holds by session, so the case ends a turn when it means to.
 */
const heldTurns = (dir: string): { emitOf: (uri?: string) => Start['emit'] | undefined; agent: Agent } => {
  const emits = new Map<string, Start['emit']>();
  const base = echo({ path: dir });
  return {
    emitOf: (uri = URI) => emits.get(uri),
    agent: {
      ...base,
      create: (start: Start) => {
        emits.set(start.uri, start.emit);
        const session = base.create(start) as Session;
        return { ...session, sendMessage: () => {} };
      },
    },
  };
};

/** What the host asks of a changes source, and the triggers the case fires. */
interface Calls {
  /** Re-reads begun. */
  refresh: number;
  /** Re-reads that have answered. */
  finished: number;
  /** The Git-directory watch the host opened, which never fires here. */
  watched: (() => void) | undefined;
  watches: number;
  treeWatches: number;
  treeStopped: number;
  /** The working-tree watch the host opened, fired by the case. */
  treeChanged: (() => void) | undefined;
}

/**
 * The git source with both watches replaced by ones the test fires, counting
 * what the host asks of it. `openTree` false is a watch that cannot open.
 */
const watching = (openTree = true): { calls: Calls; source: ChangesetSource } => {
  const base = gitChanges();
  const calls: Calls = { refresh: 0, finished: 0, watched: undefined, watches: 0, treeWatches: 0, treeStopped: 0, treeChanged: undefined };
  return {
    calls,
    source: {
      ...base,
      refresh: async (dir) => {
        calls.refresh += 1;
        try {
          return await base.refresh?.(dir) ?? false;
        }
        finally {
          calls.finished += 1;
        }
      },
      // A Git-directory watch that never fires, so only what the case does reads.
      watch: (_dir, onChange) => {
        calls.watches += 1;
        calls.watched = onChange;
        return () => { calls.watched = undefined; };
      },
      watchTree: (dir, onChange) => {
        calls.treeWatches += 1;
        if (!openTree) return undefined;
        calls.treeChanged = onChange;
        return () => {
          calls.treeStopped += 1;
          calls.treeChanged = undefined;
        };
      },
    },
  };
};

/**
 * Let whatever the last action queued finish, and wait for the folder to go
 * quiet: a turn's end pushes the changeset, which is a read of its own.
 */
/** Wait until no read has started for a while, and every read started has finished. */
const quiet = async (calls: { readonly refresh: number; readonly finished: number }): Promise<void> => {
  let last = -1;
  while (last !== calls.refresh) {
    last = calls.refresh;
    // Long enough for a read a turn's start left late on a slow Windows runner.
    await new Promise((r) => { setTimeout(r, 300); });
    await waitFor(() => calls.finished === calls.refresh);
  }
};

it('shows a file a command writes mid-turn after two seconds, before the turn ends', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const dir = repository();
  const { calls, source } = watching();
  const { emitOf, agent } = heldTurns(dir);
  const { client, peer: p } = await open(dir, source, agent);
  await client.handle({ method: 'subscribe', params: { channel: CHANGESET } });
  await waitFor(() => calls.watches === 1 && calls.finished === calls.refresh);

  const chat = await mintedChat(client);
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  await client.handle(started(chat));
  await waitFor(() => channelActions(p, chat).some((one) => one.type === 'chat/turnStarted'));
  await quiet(calls);
  const before = calls.refresh;

  // The timer is what is counted, as in the case below: a read the turn's
  // start left late can land after `quiet` on a slow Windows runner, so the
  // reads are not.
  expect(vi.getTimerCount()).toBe(1);
  writeFileSync(join(dir, 'from-command.txt'), 'made\n');
  await vi.advanceTimersByTimeAsync(2000);
  await waitFor(() => carriedFiles(p, CHANGESET, 'from-command.txt'));
  await waitFor(() => calls.finished === calls.refresh && calls.refresh > before);
  // The turn is still running, which is what used to hide this file.
  expect(channelActions(p, chat).some((one) => one.type === 'chat/turnComplete')).toBe(false);

  emitOf()?.('chat', { type: 'chat/turnComplete', turnId: 't1', duration: 1 });
  await waitFor(() => channelActions(p, chat).some((one) => one.type === 'chat/turnComplete'));
  // No turn runs, so the timer is gone. The turn's end reads the folder once
  // more of its own accord, which is the one read that is not this timer's.
  await waitFor(() => vi.getTimerCount() === 0);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps one timer for two sessions whose turns run in one folder, and stops it after the last', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const dir = repository();
  const second = 'ahp-session:/t';
  const { calls, source } = watching();
  const { emitOf, agent } = heldTurns(dir);
  const { client, peer: p } = await open(dir, source, agent);
  await client.handle({ method: 'subscribe', params: { channel: CHANGESET } });
  await client.handle({ method: 'createSession', params: { channel: second, provider: 'echo', workingDirectories: [uriOf(dir)] } });
  await client.handle({ method: 'subscribe', params: { channel: second } });
  await waitFor(() => calls.watches === 1 && calls.finished === calls.refresh);

  const chat = await mintedChat(client);
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  await client.handle(started(chat));
  const secondChat = ((await client.handle({ method: 'subscribe', params: { channel: second } })) as {
    snapshot: { state: { defaultChat: string } };
  }).snapshot.state.defaultChat;
  await client.handle({ method: 'subscribe', params: { channel: secondChat } });
  await client.handle(started(secondChat, 't2'));
  await waitFor(() => channelActions(p, chat).some((one) => one.type === 'chat/turnStarted')
    && channelActions(p, secondChat).some((one) => one.type === 'chat/turnStarted'));
  await quiet(calls);
  const before = calls.refresh;

  // Both turns read the folder on one timer between them, not one each. The
  // timer is what is counted: a read the turns' starts left late can land in
  // the same window on a slow Windows runner, so the reads are not.
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(2000);
  await waitFor(() => calls.finished === calls.refresh && calls.refresh > before);

  // One turn ends; the other still reads this folder on the same timer.
  emitOf(URI)?.('chat', { type: 'chat/turnComplete', turnId: 't1', duration: 1 });
  await waitFor(() => channelActions(p, chat).some((one) => one.type === 'chat/turnComplete'));
  await waitFor(() => vi.getTimerCount() === 1);
  const oneLeft = calls.refresh;
  await vi.advanceTimersByTimeAsync(2000);
  await waitFor(() => calls.finished === calls.refresh && calls.refresh > oneLeft);

  // The last turn ends, and the one timer goes with it.
  emitOf(second)?.('chat', { type: 'chat/turnComplete', turnId: 't2', duration: 1 });
  await waitFor(() => channelActions(p, secondChat).some((one) => one.type === 'chat/turnComplete'));
  await waitFor(() => vi.getTimerCount() === 0);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(vi.getTimerCount()).toBe(0);
});

it('skips a tick while the read before it is still running', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const dir = repository();
  const base = gitChanges();
  const reads = { started: 0, finished: 0 };
  let gated = false;
  let release: () => void = () => {};
  const source: ChangesetSource = {
    ...base,
    refresh: async (at) => {
      reads.started += 1;
      try {
        if (gated) return await new Promise<boolean>((resolve) => { release = () => { resolve(false); }; });
        return await base.refresh?.(at) ?? false;
      }
      finally {
        reads.finished += 1;
      }
    },
    // A Git-directory watch that never fires, so the tick is the only trigger.
    watch: () => () => {},
  };
  const { emitOf, agent } = heldTurns(dir);
  const { client, peer: p } = await open(dir, source, agent);
  await client.handle({ method: 'subscribe', params: { channel: CHANGESET } });

  const chat = await mintedChat(client);
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  await client.handle(started(chat));
  await waitFor(() => channelActions(p, chat).some((one) => one.type === 'chat/turnStarted'));
  // The reads the subscribe and the turn's start began end first: one still
  // running when the counts start again would end inside the case's own count,
  // which is what a slow Windows runner did.
  await settle(20);
  await quiet({ get refresh() { return reads.started; }, get finished() { return reads.finished; } });
  reads.started = 0;
  reads.finished = 0;

  gated = true;
  writeFileSync(join(dir, 'from-command.txt'), 'made\n');
  await vi.advanceTimersByTimeAsync(2000);
  await waitFor(() => reads.started === 1);
  // The read is still in flight, so the next tick asks for nothing.
  await vi.advanceTimersByTimeAsync(2000);
  await settle(20);
  expect(reads.started).toBe(1);

  release();
  await waitFor(() => reads.finished === 1);
  gated = false;
  await vi.advanceTimersByTimeAsync(2000);
  await waitFor(() => reads.finished === 2);

  emitOf()?.('chat', { type: 'chat/turnComplete', turnId: 't1', duration: 1 });
  await settle(20);
});

it('shows a file a command writes at once under watch, before the turn ends', async () => {
  // A poll could not fire here: it is never advanced. Only the watch can read.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const dir = repository();
  const { calls, source } = watching();
  const { emitOf, agent } = heldTurns(dir);
  const { client, peer: p } = await open(dir, source, agent, 'watch');
  await client.handle({ method: 'subscribe', params: { channel: CHANGESET } });
  await waitFor(() => calls.watches === 1 && calls.finished === calls.refresh);

  const chat = await mintedChat(client);
  await client.handle({ method: 'subscribe', params: { channel: chat } });
  await client.handle(started(chat));
  await waitFor(() => calls.treeWatches === 1);
  await quiet(calls);

  writeFileSync(join(dir, 'from-command.txt'), 'made\n');
  calls.treeChanged?.();
  await waitFor(() => carriedFiles(p, CHANGESET, 'from-command.txt'));
  expect(channelActions(p, chat).some((one) => one.type === 'chat/turnComplete')).toBe(false);

  emitOf()?.('chat', { type: 'chat/turnComplete', turnId: 't1', duration: 1 });
  await waitFor(() => calls.treeStopped === 1);
});

it('tries a failed watch again at each turn start and end, and leaves the turn-end read working', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const dir = repository();
  const second = 'ahp-session:/t';
  const { calls, source } = watching(false);
  const { emitOf, agent } = heldTurns(dir);
  const { client, peer: p } = await open(dir, source, agent, 'watch');
  await client.handle({ method: 'subscribe', params: { channel: CHANGESET } });
  await client.handle({ method: 'createSession', params: { channel: second, provider: 'echo', workingDirectories: [uriOf(dir)] } });
  await client.handle({ method: 'subscribe', params: { channel: second } });
  await quiet(calls);

  await client.handle(started(await mintedChat(client)));
  await waitFor(() => calls.treeWatches === 1);
  const secondChat = ((await client.handle({ method: 'subscribe', params: { channel: second } })) as {
    snapshot: { state: { defaultChat: string } };
  }).snapshot.state.defaultChat;
  await client.handle(started(secondChat, 't2'));
  // The first watch failed, so the second turn's start tries it again.
  await waitFor(() => calls.treeWatches === 2);

  writeFileSync(join(dir, 'from-command.txt'), 'made\n');
  await settle(20);
  // No watch read it, and no poll runs, so nothing has shown it yet.
  expect(carriedFiles(p, CHANGESET, 'from-command.txt')).toBe(false);

  // One turn ends, which tries the failed watch once more while the other runs.
  emitOf(URI)?.('chat', { type: 'chat/turnComplete', turnId: 't1', duration: 1 });
  await waitFor(() => calls.treeWatches === 3);

  // The last turn ends, and its end reads the folder with no watch at all.
  emitOf(second)?.('chat', { type: 'chat/turnComplete', turnId: 't2', duration: 1 });
  await waitFor(() => carriedFiles(p, CHANGESET, 'from-command.txt'));
});

it('reads nothing for a checkpoint written under .git/refs/agents, and reads a working-tree write', async () => {
  const dir = repository();
  const fired = vi.fn();
  const stop = gitChanges().watchTree?.(dir, fired);
  expect(stop).toBeDefined();
  // The recursive handle arms synchronously; this lets a queued event land.
  await new Promise((r) => { setTimeout(r, 50); });

  const checkpoints = join(dir, '.git', 'refs', 'agents', 's', 'checkpoints', 'turn');
  mkdirSync(checkpoints, { recursive: true });
  writeFileSync(join(checkpoints, '1'), 'checkpoint\n');
  // Nor for what VS Code's watch leaves out of `.git`: objects and a lock file.
  mkdirSync(join(dir, '.git', 'objects', 'ab'), { recursive: true });
  writeFileSync(join(dir, '.git', 'objects', 'ab', 'cdef'), 'object\n');
  writeFileSync(join(dir, '.git', 'index.lock'), '');
  await new Promise((r) => { setTimeout(r, 400); });
  expect(fired).not.toHaveBeenCalled();

  // A command's writes under the tree are read, coalesced into one.
  writeFileSync(join(dir, 'one.txt'), 'one\n');
  writeFileSync(join(dir, 'two.txt'), 'two\n');
  await waitFor(() => fired.mock.calls.length > 0, 2000);
  await new Promise((r) => { setTimeout(r, 300); });
  expect(fired.mock.calls.length).toBe(1);
  stop?.();
});

it('answers no watch for a tree that cannot be watched', () => {
  const dir = repository();
  expect(gitChanges().watchTree?.(join(dir, 'gone'), () => {})).toBeUndefined();
});
