import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgentMerge } from '../src/host/agentmerge.js';
import type { HostContext } from '../src/host/context.js';
import { folderKeyOf, uriOf } from '../src/resources/fileuri.js';
import type { PullRequestDetail } from '../src/types/github.js';
import { agentMergeTools, setAgentMergeEnabledToolName } from '../src/tools/agentmerge.js';
import { gitSync } from '../../../tools/git.ts';
import { clearFolder } from '../../../tools/holders.ts';
import { WAIT_MS } from '../../../tools/wait.ts';

/*
 * Agent Merge per folder.
 *
 * A session of two folders on two branches, each with its own pull request. A
 * window's `agentMerge.folders` entry turns one folder on, the host keeps one
 * watch per folder, and a repair runs in the chat VS Code's order picks.
 */

const SESSION = 'ahp-session:/folders';
const MAIN = 'ahp-chat:/folders/main';
const SIDE = 'ahp-chat:/folders/side';
const TOOL = 'ahp-chat:/folders/tool';
const PAGE_A = 'https://github.com/softov/ahpd/pull/1';
const PAGE_B = 'https://github.com/softov/ahpd/pull/2';

let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

/** A folder with one commit on a branch of its own. */
const repository = (branch: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-agent-merge-folders-'));
  made.push(dir);
  const git = (...args: string[]): string => gitSync(['-C', dir, '-c', 'user.name=Agent Merge', '-c', 'user.email=agent@example.com', ...args]);
  git('init', '-q');
  git('commit', '--allow-empty', '-q', '-m', 'first');
  git('checkout', '-q', '-b', branch);
  return dir;
};

/** A pull request with one failed required check, so a read asks for a repair. */
const failing = (url: string): PullRequestDetail => ({
  core: { url, number: 1, state: 'open', title: 'Repair', headSha: 'abc123', baseRef: 'main', headRef: 'fix/x', draft: false },
  checks: {
    checks: [{ id: '1', name: 'build', type: 'checkRun', status: 'completed', conclusion: 'failure', required: true }],
    requirednessComplete: true,
    expectedSuites: [],
    expectedSuitesComplete: true,
  },
  mergeability: { mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', viewerCanMerge: true, allowedMergeMethods: ['SQUASH'] },
  reviewThreads: [],
  submittedReviews: [],
  topLevelComments: [],
});

/** One session of two folders: the first the session's own, the second an additional one. */
const harness = () => {
  const one = repository('one');
  const two = repository('two');
  const keyOne = folderKeyOf(uriOf(one));
  const keyTwo = folderKeyOf(uriOf(two));
  const rootConfig: Record<string, unknown> = {};
  const wake = vi.fn(async (_session: string, _chat: string, _prompt: string) => {});
  const read: string[] = [];
  const dispatched: Record<string, unknown>[] = [];
  const cancelled = { count: 0 };
  const kept = new Map<string, Record<string, unknown>>();
  const chat = (folder: string) => ({ workingDirectories: () => [uriOf(folder)], chatState: () => ({}) });
  const chats = new Map([[MAIN, chat(one)], [SIDE, chat(two)], [TOOL, chat(two)]]);
  const origins: Record<string, { kind: string }> = { [MAIN]: { kind: 'user' }, [SIDE]: { kind: 'user' }, [TOOL]: { kind: 'tool' } };
  const held = { chats, defaultChat: MAIN, config: {} as Record<string, unknown>, workingDirectory: one, additional: [two] };
  const ctx = {
    options: {
      now: () => new Date('2026-11-10T08:00:00Z'),
      timer: () => ({ cancel: () => { cancelled.count += 1; } }),
      github: {
        resource: { resource: 'https://github.com', scopes_supported: [] },
        detail: async (url: string) => { read.push(url); return failing(url); },
      },
    },
    rootConfig,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    sessions: new Map([[SESSION, held]]),
    byChat: new Map([...chats].map(([uri, one]) => [uri, { uri, chat: one }])),
    kept: { config: (id: string) => kept.get(id), setConfig: (id: string, values: Record<string, unknown>) => { kept.set(id, values); } },
    getChatOrigin: (uri: string) => origins[uri] ?? { kind: 'user' },
    sessionOfChat: () => SESSION,
    defaultChatFor: () => MAIN,
    dirOf: () => one,
    describes: () => ({
      _meta: {
        git: { branchName: 'one' },
        github: { pullRequestUrls: [PAGE_A] },
        githubData: { [keyOne]: { pullRequestUrls: [PAGE_A] }, [keyTwo]: { pullRequestUrls: [PAGE_B] } },
      },
    }),
    refreshPullRequests: async () => false,
    getAuthToken: () => 'gho_x',
    beginWakeTurn: wake,
    dispatch: (_channel: string, action: Record<string, unknown>) => { dispatched.push(action); },
    stateOf: () => undefined,
    recordLocalTurn: vi.fn(),
  } as unknown as HostContext;
  return { merge: createAgentMerge(ctx), wake, read, held, keyOne, keyTwo, rootConfig, kept, dispatched, cancelled, one, two };
};

const entries = (host: ReturnType<typeof harness>): Record<string, Record<string, unknown>> =>
  (host.held.config['agentMerge.folders'] ?? {}) as Record<string, Record<string, unknown>>;

describe("Agent Merge's folder entries", () => {
  it("turns on only the folder a window's entry names", async () => {
    const host = harness();
    host.held.config['agentMerge.folders'] = host.merge.mergeClientFolders(SESSION, { [uriOf(host.two)]: { enabled: true } });
    host.merge.sync(SESSION);
    await vi.waitFor(() => { expect(host.read).toEqual([PAGE_B]); }, { timeout: WAIT_MS });
    expect(host.merge.stateOf(SIDE)?.enabled).toBe(true);
    expect(host.merge.stateOf(MAIN)).toBeUndefined();
    host.merge.stop();
  });

  it('reads a legacy agentMerge value as the session folder until an entry exists', async () => {
    const host = harness();
    host.held.config.agentMerge = { enabled: true, overrides: { fixCI: false } };
    host.merge.sync(SESSION);
    await vi.waitFor(() => { expect(host.merge.stateOf(MAIN)?.overrides).toEqual({ fixCI: false }); }, { timeout: WAIT_MS });
    expect(host.merge.stateOf(SIDE)).toBeUndefined();
    host.merge.stop();
  });

  it("lets a folder entry win over the legacy value", () => {
    const host = harness();
    host.held.config.agentMerge = { enabled: true };
    host.held.config['agentMerge.folders'] = { [host.keyOne]: { enabled: false } };
    host.merge.sync(SESSION);
    expect(host.merge.stateOf(MAIN)).toBeUndefined();
    host.merge.stop();
  });

  it("lays a window's write over the folders held, and drops a folder or a chat that is not the session's", () => {
    const host = harness();
    host.held.config['agentMerge.folders'] = { [host.keyOne]: { enabled: true } };
    const merged = host.merge.mergeClientFolders(SESSION, {
      [uriOf(host.two)]: { enabled: true, chat: SIDE, overrides: { mergePullRequest: false } },
      'file:///elsewhere': { enabled: true },
    });
    expect(merged).toEqual({
      [host.keyOne]: { enabled: true },
      [host.keyTwo]: { enabled: true, chat: SIDE, overrides: { mergePullRequest: 'never' } },
    });
    const stranger = host.merge.mergeClientFolders(SESSION, { [uriOf(host.two)]: { enabled: true, chat: 'ahp-chat:/other/main' } });
    expect(stranger[host.keyTwo]).toEqual({ enabled: true });
  });

  it("writes the tool's choice as the folder entry of the chat's folder", async () => {
    const host = harness();
    await host.merge.enable(SIDE, undefined, { fixCI: false });
    expect(entries(host)[host.keyTwo]).toEqual({ enabled: true, chat: SIDE, overrides: { fixCI: false } });
    expect(entries(host)[host.keyOne]).toBeUndefined();
    // Kept for a restart as well as said.
    expect([...host.kept.values()][0]?.['agentMerge.folders']).toEqual(entries(host));
    expect(host.dispatched.some((action) => action.type === 'session/configChanged')).toBe(true);
    expect(host.merge.disable(SIDE)).toBe(true);
    expect(entries(host)[host.keyTwo]).toMatchObject({ enabled: false, overrides: { fixCI: false } });
    expect(host.merge.stateOf(SIDE)).toBeUndefined();
    host.merge.stop();
  });
});

describe('Agent Merge in each folder', () => {
  it('keeps two watches on two pull requests', async () => {
    const host = harness();
    host.held.config['agentMerge.folders'] = { [host.keyOne]: { enabled: true }, [host.keyTwo]: { enabled: true } };
    host.merge.sync(SESSION);
    await vi.waitFor(() => { expect(host.wake).toHaveBeenCalledTimes(2); }, { timeout: WAIT_MS });
    expect([...host.read].sort()).toEqual([PAGE_A, PAGE_B]);
    expect(host.merge.stateOf(MAIN)?.target?.pullRequestUrl).toBe(PAGE_A);
    expect(host.merge.stateOf(SIDE)?.target).toMatchObject({ branchName: 'two', pullRequestUrl: PAGE_B });
    host.merge.stop();
  });

  it('stops the watch of a folder whose entry is turned off, and only that one', async () => {
    const host = harness();
    host.held.config['agentMerge.folders'] = { [host.keyOne]: { enabled: true }, [host.keyTwo]: { enabled: true } };
    host.merge.sync(SESSION);
    await vi.waitFor(() => { expect(host.wake).toHaveBeenCalledTimes(2); }, { timeout: WAIT_MS });
    host.held.config['agentMerge.folders'] = { [host.keyOne]: { enabled: true }, [host.keyTwo]: { enabled: false } };
    host.merge.sync(SESSION);
    expect(host.merge.stateOf(SIDE)).toBeUndefined();
    expect(host.merge.stateOf(MAIN)?.enabled).toBe(true);
    host.merge.stop();
  });

  it("repairs in the entry's chat when it has one", async () => {
    const host = harness();
    host.held.config['agentMerge.folders'] = { [host.keyTwo]: { enabled: true, chat: SIDE } };
    host.merge.sync(SESSION);
    await vi.waitFor(() => { expect(host.wake).toHaveBeenCalledTimes(1); }, { timeout: WAIT_MS });
    expect(host.wake.mock.calls[0]?.[1]).toBe(SIDE);
    host.merge.stop();
  });

  it('repairs in the default chat when the entry records none', async () => {
    const host = harness();
    host.held.config['agentMerge.folders'] = { [host.keyTwo]: { enabled: true } };
    host.merge.sync(SESSION);
    await vi.waitFor(() => { expect(host.wake).toHaveBeenCalledTimes(1); }, { timeout: WAIT_MS });
    expect(host.wake.mock.calls[0]?.[1]).toBe(MAIN);
    host.merge.stop();
  });

  it('never repairs in a tool chat', async () => {
    const host = harness();
    host.held.config['agentMerge.folders'] = { [host.keyTwo]: { enabled: true, chat: TOOL } };
    host.merge.sync(SESSION);
    await vi.waitFor(() => { expect(host.wake).toHaveBeenCalledTimes(1); }, { timeout: WAIT_MS });
    expect(host.wake.mock.calls[0]?.[1]).toBe(MAIN);
    host.merge.stop();
  });
});

describe('Agent Merge and artifact integrations', () => {
  it('pauses every watch while the root key is on, leaves the entries, and resumes the enabled folders', async () => {
    const host = harness();
    host.held.config['agentMerge.folders'] = { [host.keyOne]: { enabled: true }, [host.keyTwo]: { enabled: true } };
    host.merge.sync(SESSION);
    await vi.waitFor(() => { expect(host.merge.stateOf(MAIN)).toBeDefined(); }, { timeout: WAIT_MS });
    const before = structuredClone(host.held.config['agentMerge.folders']);
    host.rootConfig.artifactIntegrations = true;
    host.merge.rootConfigChanged();
    expect(host.merge.stateOf(MAIN)).toBeUndefined();
    expect(host.merge.stateOf(SIDE)).toBeUndefined();
    expect(host.held.config['agentMerge.folders']).toEqual(before);
    // A window's write while paused starts nothing.
    host.merge.sync(SESSION);
    expect(host.merge.stateOf(MAIN)).toBeUndefined();
    host.rootConfig.artifactIntegrations = false;
    host.merge.rootConfigChanged();
    expect(host.merge.stateOf(MAIN)?.enabled).toBe(true);
    expect(host.merge.stateOf(SIDE)?.enabled).toBe(true);
    host.merge.stop();
  });

  it('hides the tools while the root key is on', () => {
    const [tool] = agentMergeTools().filter((one) => one.definition.name === setAgentMergeEnabledToolName);
    const session = (rootConfig: Record<string, unknown>) => ({ titleStrategy: 'deferred', rootConfig }) as never;
    expect(tool?.isEnabledForSession?.(session({}))).toBe(true);
    expect(tool?.isEnabledForSession?.(session({ artifactIntegrations: true }))).toBe(false);
  });
});
