import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { gitSync } from '../../../tools/git.ts';
import { echo } from '../../../examples/echo/agent.js';
import { createHost as openHost } from '../src/host.js';
import { gitWorktrees } from '../src/repo/worktrees.js';
import { localPath, uriOf } from '../src/resources/fileuri.js';
import type { Agent } from '../src/types/agent.js';
import type { Bag } from '../src/types/common.js';
import type { HostOptions } from '../src/types/host.js';
import type { Peer } from '../src/types/rpc.js';
import { clearFolderSoon } from '../../../tools/holders.ts';

/*
 * A repository whose Git LFS filter is missing starts its worktree session
 * with the LFS filters off, so the LFS files stay pointer files, the chat that
 * started it is told once, and the agent is told on its next turn.
 */

let made: string[] = [];

/*
 * A machine with git-lfs installed, as every CI runner is, has
 * `filter.lfs.process` in its system or global git config, which git runs
 * before a repository's own `clean` and `smudge`. Each fixture here stands in
 * its own filter, so the machine's config is kept out of this file: no system
 * config, and an empty global one.
 */
const savedGitConfig = { nosystem: process.env.GIT_CONFIG_NOSYSTEM, global: process.env.GIT_CONFIG_GLOBAL };
beforeAll(() => {
  const empty = join(mkdtempSync(join(tmpdir(), 'ahpd-lfs-config-')), 'gitconfig');
  writeFileSync(empty, '');
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  process.env.GIT_CONFIG_GLOBAL = empty;
});
afterAll(() => {
  for (const [key, value] of [['GIT_CONFIG_NOSYSTEM', savedGitConfig.nosystem], ['GIT_CONFIG_GLOBAL', savedGitConfig.global]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const hosts: ReturnType<typeof openHost>[] = [];
const createHost = (options: HostOptions): ReturnType<typeof openHost> => {
  const host = openHost(options);
  hosts.push(host);
  return host;
};

afterEach(async () => {
  await Promise.all(hosts.splice(0).map((host) => host.close()));
  for (const dir of made) await clearFolderSoon(dir);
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

/** A repository with one LFS pointer file whose LFS filter's commands are missing. */
const lfsRepo = (): { root: string; repo: string } => {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-lfs-'));
  made.push(root);
  const repo = join(root, 'project');
  mkdirSync(repo);
  const run = (...args: string[]): void => { gitSync(['-C', repo, ...args]); };
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'test@example.com');
  run('config', 'user.name', 'Test');
  // A fake LFS filter whose commands are missing, so checking its files out
  // fails; the filter is required so the missing command fails the add. In
  // the person's settings, as `git lfs install` writes it: the host runs no
  // filter the folder's own settings name.
  run('config', '--global', 'filter.lfs.clean', 'git-lfs-ahpd-missing clean -- %f');
  run('config', '--global', 'filter.lfs.smudge', 'git-lfs-ahpd-missing smudge -- %f');
  run('config', '--global', 'filter.lfs.required', 'true');
  writeFileSync(join(repo, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  // The pointer file git-lfs stores, committed with the LFS filter off since
  // its command is missing.
  writeFileSync(join(repo, 'data.bin'), 'version https://git-lfs.github.com/spec/v1\noid sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\nsize 3\n');
  const off = ['-c', 'filter.lfs.clean=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.required=false'];
  gitSync(['-C', repo, ...off, 'add', '-A']);
  gitSync(['-C', repo, ...off, 'commit', '-q', '-m', 'an lfs file']);
  return { root, repo };
};

/**
 * A repository whose LFS smudge filter runs but fails for a reason that is not
 * a missing command, so its stderr names git-lfs without a "not found" phrase.
 */
const failingLfsRepo = (): { root: string; repo: string } => {
  const root = mkdtempSync(join(tmpdir(), 'ahpd-lfs-fail-'));
  made.push(root);
  const repo = join(root, 'project');
  mkdirSync(repo);
  const run = (...args: string[]): void => { gitSync(['-C', repo, ...args]); };
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'test@example.com');
  run('config', 'user.name', 'Test');
  run('config', '--global', 'filter.lfs.clean', 'cat');
  // A filter that is installed but fails on the download, so the stderr names
  // git-lfs without a "not found" phrase: not a missing git-lfs.
  run('config', '--global', 'filter.lfs.smudge', 'echo git-lfs: download failed auth >&2; exit 1');
  run('config', '--global', 'filter.lfs.required', 'true');
  writeFileSync(join(repo, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  writeFileSync(join(repo, 'data.bin'), 'version https://git-lfs.github.com/spec/v1\noid sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\nsize 3\n');
  run('add', '-A');
  run('commit', '-q', '-m', 'an lfs file');
  return { root, repo };
};

/** Start a turn and wait until it has ended. */
const say = async (client: Awaited<ReturnType<ReturnType<typeof openHost>['accept']>>, chat: string, turnId: string): Promise<void> => {
  const turns = async (): Promise<number> => ((await client.handle({ method: 'subscribe', params: { channel: chat } }) as {
    snapshot: { state: { turns: unknown[] } };
  }).snapshot.state.turns.length);
  const before = await turns();
  await client.handle({
    method: 'dispatchAction',
    params: { channel: chat, clientSeq: 0, action: { type: 'chat/turnStarted', turnId, startedAt: new Date().toISOString(), message: { text: 'hello', origin: { kind: 'user' } } } },
  });
  for (const until = Date.now() + WAIT_MS; Date.now() < until && await turns() === before;) {
    await new Promise((r) => { setTimeout(r, 10); });
  }
  if (await turns() === before) throw new Error(`turn ${turnId} on ${chat} did not end in ${WAIT_MS} ms`);
};

/** The default chat of a session, read once it has one. */
const defaultChatOf = async (client: Awaited<ReturnType<ReturnType<typeof openHost>['accept']>>, uri: string): Promise<string> =>
  ((await client.handle({ method: 'subscribe', params: { channel: uri } }) as {
    snapshot: { state: { defaultChat: string } };
  }).snapshot.state.defaultChat);

describe('a missing git-lfs leaves pointer files', () => {
  it('starts the session with a pointer file and a clean tree, notices the chat, and tells the agent next turn', async () => {
    const { root, repo } = lfsRepo();
    const told: string[][] = [];
    const base = echo({ path: repo, pace: 0 });
    const agent: Agent = {
      ...base,
      create: (start) => {
        const session = base.create(start);
        return {
          ...session,
          sendMessage: (turnId, text, from, attachments, options) => {
            told.push(options?.instructions?.() ?? []);
            return session.sendMessage(turnId, text, from, attachments, options);
          },
        };
      },
    };
    const host = createHost({ path: root, agents: [agent], worktrees: gitWorktrees() });
    const client = host.accept(peer());
    await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
    const uri = 'ahp-session:/lfs';
    await client.handle({
      method: 'createSession',
      params: { channel: uri, provider: 'echo', workingDirectories: [uriOf(repo)], config: { isolation: 'worktree', branch: 'main' } },
    });
    const chat = await defaultChatOf(client, uri);
    await say(client, chat, 'first');
    // The session is in a worktree, and the LFS file is the pointer git-lfs
    // stores, with nothing uncommitted.
    const state = (await client.handle({ method: 'subscribe', params: { channel: uri } }) as {
      snapshot: { state: { workingDirectories: string[] } };
    }).snapshot.state;
    const tree = localPath(state.workingDirectories[0] ?? '');
    expect(tree).not.toBe(repo);
    expect(readFileSync(join(tree, 'data.bin'), 'utf8')).toContain('version https://git-lfs.github.com/spec/v1');
    expect(gitSync(['-C', tree, 'status', '--porcelain']).trim()).toBe('');
    // The first turn holds the notice part, under VS Code's `_meta` kind.
    const chatState = (await client.handle({ method: 'subscribe', params: { channel: chat } }) as {
      snapshot: { state: { turns: { responseParts?: Bag[] }[] } };
    }).snapshot.state;
    const first = chatState.turns[0]?.responseParts ?? [];
    const notice = first.find((part) => part.kind === 'systemNotification' && (part._meta as Bag | undefined)?.kind === 'worktreeGitLfsUnavailable');
    expect(notice).toBeDefined();
    expect(notice?._meta).toMatchObject({ kind: 'worktreeGitLfsUnavailable', severity: 'warning' });
    // The starting turn was told nothing of it; the next turn is.
    expect(told[0]).toEqual([]);
    await say(client, chat, 'second');
    expect(told[1]).toEqual(['This worktree was checked out without Git LFS, so files tracked by Git LFS are pointer files here, not their contents. Do not edit or commit those files unless the user asks you to.']);
  });

  it('still ends the start for a failure that is not about git-lfs', async () => {
    const { root, repo } = lfsRepo();
    const host = createHost({ path: root, agents: [echo({ path: repo, pace: 0 })], worktrees: gitWorktrees() });
    const p = peer();
    const client = host.accept(p);
    await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
    const uri = 'ahp-session:/bad';
    await client.handle({
      method: 'createSession',
      params: { channel: uri, provider: 'echo', workingDirectories: [uriOf(repo)], config: { isolation: 'worktree', branch: 'no-such-branch' } },
    });
    const chat = await defaultChatOf(client, uri);
    await say(client, chat, 't1');
    const failed = p.notes
      .map((one) => one.params as { channel?: string; action?: { type?: string; part?: Bag } })
      .find((one) => one.channel === chat && one.action?.type === 'chat/error');
    expect(failed?.action?.part).toMatchObject({ error: { errorType: 'sendFailed', message: expect.stringContaining('no-such-branch') } });
  });
});

describe('a git-lfs failure that is not a missing command', () => {
  it('ends the start rather than keeping pointer files', async () => {
    const { root, repo } = failingLfsRepo();
    const host = createHost({ path: root, agents: [echo({ path: repo, pace: 0 })], worktrees: gitWorktrees() });
    const p = peer();
    const client = host.accept(p);
    await client.handle({ method: 'initialize', params: { clientId: 'probe', protocolVersions: ['0.9.0'] } });
    const uri = 'ahp-session:/lfs-fail';
    await client.handle({
      method: 'createSession',
      params: { channel: uri, provider: 'echo', workingDirectories: [uriOf(repo)], config: { isolation: 'worktree', branch: 'main' } },
    });
    const chat = await defaultChatOf(client, uri);
    await say(client, chat, 't1');
    const failed = p.notes
      .map((one) => one.params as { channel?: string; action?: { type?: string; part?: Bag } })
      .find((one) => one.channel === chat && one.action?.type === 'chat/error');
    expect(failed?.action?.part).toMatchObject({ error: { errorType: 'sendFailed', message: expect.stringContaining('download failed') } });
  });
});
