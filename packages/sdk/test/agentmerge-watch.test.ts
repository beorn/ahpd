import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgentMerge } from '../src/host/agentmerge.js';
import {
  agentMergeTools, readAgentMergeCIToolName, replyToAgentMergeReviewThreadToolName, rerunAgentMergeWorkflowToolName,
  setAgentMergeEnabledToolName,
} from '../src/tools/agentmerge.js';
import type { HostContext } from '../src/host/context.js';
import { GitHubSsoRefusal } from '../src/repo/github.js';
import type { PullRequestDetail, PullRequestJob, PullRequestMergeResult } from '../src/types/github.js';
import type { ToolCall } from '../src/types/host.js';
import type { Owner } from '../src/types/usage.js';
import { gitSync } from '../../../tools/git.ts';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * The watch behind Agent Merge.
 *
 * One folder with its pull request read: a failed required check, a review
 * thread and a conflict each ask the chat for one repair turn. A key turned off
 * asks for none, and a merge that is asked for is never the host's to do.
 */

const SESSION = 'ahp-session:/repair';
const CHAT = 'ahp-chat:/repair/main';
const FOLDER = '/work/repair';
const PAGE = 'https://github.com/softov/ahpd/pull/9';

/** The folders a test made, removed with it. */
let made: string[] = [];
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
});

const git = (dir: string, ...args: string[]): string =>
  gitSync(['-C', dir, '-c', 'user.name=Agent Merge', '-c', 'user.email=agent@example.com', ...args]);

/** A folder with one commit, so the watch can read a local HEAD there. */
const repository = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-agent-merge-'));
  made.push(dir);
  git(dir, 'init', '-q');
  git(dir, 'commit', '--allow-empty', '-q', '-m', 'first');
  return dir;
};

/** One more commit in a folder, as a repair turn's work would make. */
const commit = (dir: string, message: string): void => {
  writeFileSync(join(dir, `${message}.txt`), message);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
};

const core: PullRequestDetail['core'] = {
  url: PAGE, number: 9, state: 'open', title: 'Repair the merge', headSha: 'abc123',
  baseRef: 'main', headRef: 'fix/x', draft: false,
};

/** A pull request with nothing wrong with it. */
const clean = (): PullRequestDetail => ({
  core,
  checks: {
    checks: [{ id: '1', name: 'build', type: 'checkRun', status: 'completed', conclusion: 'success', required: true }],
    requirednessComplete: true,
    expectedSuites: [],
    expectedSuitesComplete: true,
  },
  mergeability: { mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', viewerCanMerge: true, allowedMergeMethods: ['SQUASH', 'MERGE', 'REBASE'] },
  reviewThreads: [],
  submittedReviews: [],
  topLevelComments: [],
});

/** The same pull request with one failed required check. */
const failedCheck = (): PullRequestDetail => ({
  ...clean(),
  checks: {
    checks: [{ id: '1', name: 'build', type: 'checkRun', status: 'completed', conclusion: 'failure', required: true }],
    requirednessComplete: true,
    expectedSuites: [],
    expectedSuitesComplete: true,
  },
});

/** The same pull request with one failed required check, on a workflow run the turn may read. */
const failedRun = (): PullRequestDetail => ({
  ...clean(),
  checks: {
    checks: [{
      id: '1', name: 'build', type: 'checkRun', status: 'completed', conclusion: 'failure', required: true,
      detailsUrl: 'https://github.com/softov/ahpd/actions/runs/77/job/12',
    }],
    requirednessComplete: true,
    expectedSuites: [],
    expectedSuitesComplete: true,
  },
});

/** The same pull request with one unresolved review thread. */
const reviewThread = (): PullRequestDetail => ({
  ...clean(),
  reviewThreads: [{
    id: 'PRRT_1', path: 'src/a.ts', line: 12, isResolved: false,
    comments: [{ author: 'reviewer', authorAssociation: 'MEMBER', body: 'This leaks.', createdAt: '2026-11-01T00:00:00Z' }],
  }],
});

/** The same pull request with a conflict against its base. */
const conflict = (): PullRequestDetail => ({
  ...clean(),
  mergeability: { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY', viewerCanMerge: true },
});

interface WatchTest {
  merge: ReturnType<typeof createAgentMerge>;
  wake: ReturnType<typeof vi.fn>;
  timer: { fire(): void; cancelled: number };
  setDetail(detail: PullRequestDetail | undefined): void;
  setDetailFailure(error: unknown): void;
  setConfig(key: string, value: unknown): void;
  setJobs(jobs: PullRequestJob[]): void;
  setPending(pending: boolean): void;
  setMergeResult(result: PullRequestMergeResult): void;
  setNow(iso: string): void;
  setBranch(branch: string): void;
  setPullRequestUrls(urls: string[]): void;
  setActiveTurn(on: boolean): void;
  log: { warn: ReturnType<typeof vi.fn>; info: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
  mergeCalls: { method: string; headSha: string }[];
  writes: string[];
  dispatched: Record<string, unknown>[];
  recordLocalTurn: ReturnType<typeof vi.fn>;
}

/** One watch over a fake host: a read of the pull request, a turn that records itself, and a timer that waits for its fire. */
const watch = (folder = FOLDER): WatchTest => {
  let detail: PullRequestDetail | undefined = clean();
  let detailFailure: unknown;
  const config: Record<string, unknown> = {};
  const wake = vi.fn(async (_session: string, _chat: string, _prompt: string, _sender: Owner | undefined) => {});
  let armed: (() => void) | undefined;
  let jobs: PullRequestJob[] = [];
  let pending = false;
  let mergeResult: PullRequestMergeResult = { outcome: 'merged' };
  let nowMs = Date.parse('2026-11-10T08:00:00Z');
  let branchName = 'fix/x';
  let pullRequestUrls = [PAGE];
  let activeTurn = false;
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const mergeCalls: { method: string; headSha: string }[] = [];
  const writes: string[] = [];
  const dispatched: Record<string, unknown>[] = [];
  const recordLocalTurn = vi.fn();
  const timer = {
    cancelled: 0,
    fire: () => { const fire = armed; armed = undefined; fire?.(); },
  };
  const ctx = {
    options: {
      now: () => new Date(nowMs),
      timer: (fire: () => void): { cancel(): void } => {
        armed = fire;
        return { cancel: () => { timer.cancelled += 1; } };
      },
      github: {
        resource: { resource: 'https://github.com', scopes_supported: [] },
        detail: async () => { if (detailFailure !== undefined) throw detailFailure; return detail; },
        jobs: async () => jobs,
        jobLog: async () => ({ text: 'setup\nsome error here\ncleanup', truncated: false }),
        pendingReview: async () => pending,
        replyToReviewThread: async () => { writes.push('reply'); return { commentId: 'C1', state: 'PUBLISHED' }; },
        resolveReviewThread: async () => { writes.push('resolve'); return true; },
        rerunWorkflow: async () => { writes.push('rerun'); return true; },
        merge: async (_url: string, method: string, headSha: string) => {
          mergeCalls.push({ method, headSha });
          return mergeResult;
        },
      },
    },
    rootConfig: config,
    log,
    closed: false,
    byChat: new Map([[CHAT, { uri: CHAT, chat: { workingDirectories: () => [folder], chatState: () => ({ ...(activeTurn ? { activeTurn: { id: 'turning' } } : {}) }) } }]]),
    sessions: new Map(),
    kept: { config: () => undefined, setConfig: () => undefined },
    getChatOrigin: () => ({ kind: 'user' }),
    sessionOfChat: () => SESSION,
    dirOf: () => folder,
    describes: () => ({ _meta: { git: { branchName }, github: { pullRequestUrls } } }),
    refreshPullRequests: async () => false,
    getAuthToken: () => 'gho_x',
    beginWakeTurn: wake,
    dispatch: (_channel: string, action: Record<string, unknown>) => { dispatched.push(action); },
    stateOf: (chat: string) => (chat === CHAT ? { ...(activeTurn ? { activeTurn: { id: 'turning' } } : {}) } : undefined),
    recordLocalTurn,
    defaultChatFor: () => CHAT,
  } as unknown as HostContext;
  return {
    merge: createAgentMerge(ctx),
    wake,
    timer,
    setDetail: (one) => { detail = one; },
    setDetailFailure: (error) => { detailFailure = error; },
    setConfig: (key, value) => { config[key] = value; },
    setJobs: (list) => { jobs = list; },
    setPending: (value) => { pending = value; },
    setMergeResult: (result) => { mergeResult = result; },
    setNow: (iso) => { nowMs = Date.parse(iso); },
    setBranch: (branch) => { branchName = branch; },
    setPullRequestUrls: (urls) => { pullRequestUrls = urls; },
    setActiveTurn: (on) => { activeTurn = on; },
    log,
    mergeCalls,
    writes,
    dispatched,
    recordLocalTurn,
  };
};

const promptOf = (wake: ReturnType<typeof vi.fn>): string => String((wake.mock.calls[0] as unknown[] | undefined)?.[2] ?? '');

/** The actions of one type the host dispatched, in order. */
const dispatchedOf = (host: WatchTest, type: string): Record<string, unknown>[] =>
  host.dispatched.filter((one) => one.type === type);

/** The one notice part the host wrote, or nothing. */
const noticePart = (host: WatchTest): Record<string, unknown> | undefined =>
  dispatchedOf(host, 'chat/responsePart')[0]?.part as Record<string, unknown> | undefined;

/** The message of the one notice turn the host wrote, or nothing. */
const noticeMessage = (host: WatchTest): Record<string, unknown> | undefined =>
  dispatchedOf(host, 'chat/turnStarted')[0]?.message as Record<string, unknown> | undefined;

/** VS Code's single sign-on notice without a page, for the `softov` organization. */
const SSO_WITHOUT_LINK = "Agent Merge can't read pull requests in softov because your GitHub sign-in isn't authorized for the organization's single sign-on. Authorize it for softov on GitHub, and Agent Merge continues on its own.";

/** VS Code's single sign-on notice with the page linked, for the `softov` organization. */
const SSO_LINK = (target: string): string =>
  `Agent Merge can't read pull requests in softov because your GitHub sign-in isn't authorized for the organization's single sign-on. [Sign in to softov](${target}) to authorize it, and Agent Merge continues on its own.`;

/** VS Code's missing pull request notice, the branch as inline code. */
const MISSING_PULL_REQUEST = (branch: string): string =>
  `Agent Merge hasn't found a pull request for \`${branch}\`, so it isn't monitoring one yet. It starts as soon as GitHub reports a pull request for this branch. If this branch is a local copy of a pull request, make it track the pull request's branch.`;

describe('a folder with Agent Merge on', () => {
  it('starts one repair turn for a failed required check', async () => {
    const host = watch();
    host.setDetail(failedCheck());
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
    expect(promptOf(host.wake)).toContain('fix failed required CI checks');
    expect(promptOf(host.wake)).toContain('Authorized actions this run: fix failed required CI checks');
    // The check's name is in the state, and the pull request is on the turn.
    expect(promptOf(host.wake)).toContain('build');
    expect(host.merge.turnOf(CHAT)?.actions).toEqual(['fixCI']);
    expect(host.merge.turnOf(CHAT)?.pullRequestUrl).toBe(PAGE);
  });

  it('starts one repair turn for a new review thread, naming the thread', async () => {
    const host = watch();
    host.setDetail(reviewThread());
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
    expect(promptOf(host.wake)).toContain('address review feedback');
    expect(promptOf(host.wake)).toContain('PRRT_1');
    expect(promptOf(host.wake)).toContain('> reviewer: This leaks.');
    expect(host.merge.turnOf(CHAT)?.actions).toEqual(['addressReviews']);
  });

  // VS Code's rule: a Copilot review counts without a role, a contributor's does not.
  // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestFeedback.ts#L8-L19
  it('a Copilot review thread starts a repair', async () => {
    const host = watch();
    const detail = reviewThread();
    detail.reviewThreads = [{ id: 'PRRT_2', isResolved: false, comments: [{ author: 'copilot-pull-request-reviewer[bot]', body: 'Check this.' }] }];
    host.setDetail(detail);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
    expect(promptOf(host.wake)).toContain('PRRT_2');
  });

  it('a comment from a contributor without a role does not', async () => {
    const host = watch();
    const detail = reviewThread();
    detail.reviewThreads = [{ id: 'PRRT_3', isResolved: false, comments: [{ author: 'stranger', authorAssociation: 'CONTRIBUTOR', body: 'Do this instead.' }] }];
    host.setDetail(detail);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).not.toHaveBeenCalled();
  });

  it('starts one repair turn for a conflict', async () => {
    const host = watch();
    host.setDetail(conflict());
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
    expect(promptOf(host.wake)).toContain('resolve conflicts');
    expect(host.merge.turnOf(CHAT)?.actions).toEqual(['resolveConflicts']);
  });

  it('starts none where the key is turned off', async () => {
    const host = watch();
    host.setDetail(failedCheck());
    host.setConfig('agentMerge.fixCI', false);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).not.toHaveBeenCalled();
    expect(host.merge.turnOf(CHAT)).toBeUndefined();
  });

  it('starts none where the folder turned the action off, even with the key on', async () => {
    const host = watch();
    host.setDetail(reviewThread());
    await host.merge.enable(CHAT, undefined, { addressReviews: false });
    await host.merge.refresh(CHAT);
    expect(host.wake).not.toHaveBeenCalled();
  });

  it('does not merge a failed check when the base requires none', async () => {
    const host = watch();
    host.setConfig('agentMerge.mergePullRequest', 'always');
    host.setDetail({
      ...clean(),
      checks: {
        checks: [{ id: '1', name: 'build', type: 'checkRun', status: 'completed', conclusion: 'failure', required: false }],
        requirednessComplete: true,
        requiredContexts: [],
        expectedSuites: [],
        expectedSuitesComplete: true,
      },
    });
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
    expect(promptOf(host.wake)).toContain('build');
    expect(host.mergeCalls).toEqual([]);
  });

  it('counts a suite that has not reported when the base requires none', async () => {
    const host = watch();
    host.setConfig('agentMerge.mergePullRequest', 'always');
    host.setDetail({
      ...clean(),
      checks: {
        checks: [{ id: '1', name: 'build', type: 'checkRun', status: 'completed', conclusion: 'success', required: false }],
        requirednessComplete: true,
        requiredContexts: [],
        expectedSuites: [{ id: '5', name: 'CI', status: 'queued', checkRunsReported: false }],
        expectedSuitesComplete: true,
      },
    });
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).not.toHaveBeenCalled();
    expect(host.mergeCalls).toEqual([]);
    expect(host.merge.stateOf(CHAT)).toBeDefined();
  });

  it('counts a failed job a required gate still needs', async () => {
    const host = watch();
    host.setDetail({
      ...clean(),
      checks: {
        checks: [
          { id: '1', name: 'gate', type: 'checkRun', status: 'in_progress', required: true },
          { id: '2', name: 'build', type: 'checkRun', status: 'completed', conclusion: 'failure', required: false, requiredBy: ['gate'] },
        ],
        requirednessComplete: true,
        requiredContexts: ['gate'],
        expectedSuites: [],
        expectedSuitesComplete: true,
      },
    });
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
    expect(promptOf(host.wake)).toContain('build');
    expect(host.merge.turnOf(CHAT)?.actions).toEqual(['fixCI']);
    expect(host.mergeCalls).toEqual([]);
  });

  it('lets a finished gate decide by its own result, even with a failed job', async () => {
    const host = watch();
    host.setConfig('agentMerge.mergePullRequest', 'always');
    host.setDetail({
      ...clean(),
      checks: {
        checks: [
          { id: '1', name: 'gate', type: 'checkRun', status: 'completed', conclusion: 'success', required: true },
          { id: '2', name: 'build', type: 'checkRun', status: 'completed', conclusion: 'failure', required: false },
        ],
        requirednessComplete: true,
        requiredContexts: ['gate'],
        expectedSuites: [],
        expectedSuitesComplete: true,
      },
    });
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).not.toHaveBeenCalled();
    expect(host.mergeCalls).toEqual([{ method: 'SQUASH', headSha: 'abc123' }]);
  });

  it('waits while a required context has not reported', async () => {
    const host = watch();
    host.setConfig('agentMerge.mergePullRequest', 'always');
    host.setDetail({
      ...clean(),
      checks: {
        checks: [],
        requirednessComplete: true,
        requiredContexts: ['gate'],
        expectedSuites: [],
        expectedSuitesComplete: true,
      },
    });
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).not.toHaveBeenCalled();
    expect(host.mergeCalls).toEqual([]);
    expect(host.merge.stateOf(CHAT)).toBeDefined();
  });

  it('stays pending without the suites, and still repairs a known failure', async () => {
    const host = watch();
    host.setConfig('agentMerge.mergePullRequest', 'always');
    host.setDetail({
      ...clean(),
      checks: {
        checks: [{ id: '1', name: 'build', type: 'checkRun', status: 'completed', conclusion: 'failure', required: false }],
        requirednessComplete: true,
        requiredContexts: [],
        expectedSuites: [],
        expectedSuitesComplete: false,
      },
    });
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
    expect(promptOf(host.wake)).toContain('build');
    expect(host.mergeCalls).toEqual([]);
  });

  it('never merges, whatever else the pull request would allow', async () => {
    const host = watch();
    host.setConfig('agentMerge.mergePullRequest', 'never');
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).not.toHaveBeenCalled();
    expect(host.mergeCalls).toEqual([]);
    expect(host.merge.stateOf(CHAT)).toBeDefined();
  });

  it('merges a ready pull request with the method it chose, and stops watching', async () => {
    const host = watch();
    host.setConfig('agentMerge.mergePullRequest', 'always');
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    // `auto` prefers squash, and the merge is pinned to the head it read.
    expect(host.mergeCalls).toEqual([{ method: 'SQUASH', headSha: 'abc123' }]);
    expect(host.wake).not.toHaveBeenCalled();
    expect(host.merge.stateOf(CHAT)).toBeUndefined();
  });

  it('uses an explicit merge method the repository allows', async () => {
    const host = watch();
    host.setConfig('agentMerge.mergePullRequest', 'always');
    host.setConfig('agentMerge.mergeMethod', 'merge');
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.mergeCalls).toEqual([{ method: 'MERGE', headSha: 'abc123' }]);
  });

  it('does not merge with a method the repository does not allow', async () => {
    const host = watch();
    host.setConfig('agentMerge.mergePullRequest', 'always');
    host.setConfig('agentMerge.mergeMethod', 'rebase');
    host.setDetail({ ...clean(), mergeability: { ...clean().mergeability, allowedMergeMethods: ['SQUASH'] } });
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.mergeCalls).toEqual([]);
    expect(host.merge.stateOf(CHAT)).toBeDefined();
  });

  it('keeps watching when GitHub refuses the merge', async () => {
    const host = watch();
    host.setConfig('agentMerge.mergePullRequest', 'always');
    host.setMergeResult({ outcome: 'refused', message: 'Pull request is not mergeable' });
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.mergeCalls).toHaveLength(1);
    expect(host.merge.stateOf(CHAT)).toBeDefined();
  });

  it('merges while unchanged when no repair turn has run', async () => {
    const host = watch(repository());
    host.setConfig('agentMerge.mergePullRequest', 'ifUnchanged');
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.mergeCalls).toEqual([{ method: 'SQUASH', headSha: 'abc123' }]);
  });

  it('merges while unchanged when the repair turn committed nothing', async () => {
    const dir = repository();
    const host = watch(dir);
    host.setConfig('agentMerge.mergePullRequest', 'ifUnchanged');
    host.setDetail(failedCheck());
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
    // The baseline is the worktree the turn started on.
    expect(host.merge.stateOf(CHAT)?.repairBaseCommit).toMatch(/^[0-9a-f]{40}$/);
    host.setDetail(clean());
    host.merge.turnEnded(CHAT);
    await vi.waitFor(() => { expect(host.mergeCalls).toHaveLength(1); });
    expect(host.mergeCalls[0]).toEqual({ method: 'SQUASH', headSha: 'abc123' });
    expect(host.merge.stateOf(CHAT)).toBeUndefined();
  });

  it('turns ifUnchanged off once a repair turn commits, and merges nothing', async () => {
    const dir = repository();
    const host = watch(dir);
    host.setConfig('agentMerge.mergePullRequest', 'ifUnchanged');
    host.setDetail(failedCheck());
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
    commit(dir, 'repair');
    host.setDetail(clean());
    host.merge.turnEnded(CHAT);
    await vi.waitFor(() => { expect(host.merge.stateOf(CHAT)?.overrides?.mergePullRequest).toBe('never'); });
    // The choice says what will happen, and the baseline is gone with it.
    expect(host.merge.stateOf(CHAT)?.repairBaseCommit).toBeUndefined();
    expect(host.mergeCalls).toEqual([]);
    await host.merge.refresh(CHAT);
    expect(host.mergeCalls).toEqual([]);
    expect(host.merge.stateOf(CHAT)).toBeDefined();
  });

  it('starts a fresh baseline when ifUnchanged is selected again', async () => {
    const dir = repository();
    const host = watch(dir);
    host.setConfig('agentMerge.mergePullRequest', 'ifUnchanged');
    host.setDetail(failedCheck());
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    commit(dir, 'repair');
    host.setDetail(clean());
    host.merge.turnEnded(CHAT);
    await vi.waitFor(() => { expect(host.merge.stateOf(CHAT)?.overrides?.mergePullRequest).toBe('never'); });
    // Selecting it afresh does not hold the earlier repair work against it.
    const answer = JSON.parse(await call(setAgentMergeEnabledToolName, { enabled: true, mergePullRequest: 'ifUnchanged' }, host.merge)) as Record<string, unknown>;
    expect((answer.configuration as Record<string, unknown>).mergePullRequest).toBe('ifUnchanged');
    expect(host.merge.stateOf(CHAT)?.repairBaseCommit).toBeUndefined();
    await host.merge.refresh(CHAT);
    expect(host.mergeCalls).toHaveLength(1);
  });

  it('stops the folder\'s watch when a review reply waits at the turn\'s end', async () => {
    const host = watch();
    host.setDetail(reviewThread());
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
    host.merge.replyPending(CHAT);
    host.merge.turnEnded(CHAT);
    expect(host.merge.stateOf(CHAT)).toBeUndefined();
    expect(host.merge.turnOf(CHAT)).toBeUndefined();
    // And a read after it asks no more turns.
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
  });

  it('asks the pull request again at the turn\'s end, and keeps waiting between reads', async () => {
    const host = watch();
    host.setDetail(failedCheck());
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.wake).toHaveBeenCalledTimes(1);
    // The same blockers within the cooldown are not asked again.
    host.merge.turnEnded(CHAT);
    await Promise.resolve();
    expect(host.wake).toHaveBeenCalledTimes(1);
    expect(host.merge.stateOf(CHAT)?.totalPromptCount).toBe(1);
  });

  it('forgets a session\'s watches when the session goes', async () => {
    const host = watch();
    host.setDetail(conflict());
    await host.merge.enable(CHAT, undefined);
    host.merge.forgetSession(SESSION);
    expect(host.merge.stateOf(CHAT)).toBeUndefined();
    expect(host.timer.cancelled).toBeGreaterThan(0);
  });

  it('answers the state it was turned on with, and keeps the branch it watches', async () => {
    const host = watch();
    await host.merge.enable(CHAT, undefined);
    const state = host.merge.stateOf(CHAT);
    expect(state?.enabled).toBe(true);
    expect(state?.target?.branchName).toBe('fix/x');
    expect(state?.target?.pullRequestUrl).toBe(PAGE);
  });

  it('watches the branch and page an operation names, not the facts the folder had before it', () => {
    const host = watch();
    // The session still says `fix/x` and the old page; the create that asked
    // for Agent Merge just opened a different branch off the base.
    const state = host.merge.enableFor(CHAT, {
      branchName: 'agent/port-the-kqueue-build',
      pullRequestUrl: 'https://github.com/softov/ahpd/pull/10',
    });
    expect(state.enabled).toBe(true);
    expect(state.target?.branchName).toBe('agent/port-the-kqueue-build');
    expect(state.target?.pullRequestUrl).toBe('https://github.com/softov/ahpd/pull/10');
    expect(host.merge.stateOf(CHAT)).toBe(state);
  });

  it('posts one single sign-on notice with the link, and again after an hour', async () => {
    const host = watch();
    const page = 'https://github.com/orgs/softov/sso?authorization_request=1';
    host.setDetailFailure(new GitHubSsoRefusal('softov', page));
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    // The watch survives the refusal, and asks no client to sign in again.
    expect(host.merge.stateOf(CHAT)).toBeDefined();
    expect(host.log.warn).toHaveBeenCalledWith(`Agent Merge needs single sign-on for softov: authorize the token at ${page}`);
    // The chat notice, in VS Code's words, as an `agentMergeBlocked` turn.
    expect(noticePart(host)).toEqual({ kind: 'systemNotification', content: SSO_LINK(page), _meta: { kind: 'agentMergeBlocked' } });
    expect(noticeMessage(host)).toEqual({
      text: `<!-- vscode-request-hidden-from-transcript -->\n${SSO_LINK(page)}`,
      origin: { kind: 'systemNotification' },
      _meta: { 'vscode.chat.requestHiddenFromTranscript': true },
    });
    const completed = dispatchedOf(host, 'chat/turnComplete');
    expect(completed).toHaveLength(1);
    expect(completed[0]?.duration).toBe(0);
    expect(host.recordLocalTurn).toHaveBeenCalledTimes(1);
    // A second refusal within the hour posts nothing more.
    await host.merge.refresh(CHAT);
    expect(host.log.warn).toHaveBeenCalledTimes(1);
    expect(dispatchedOf(host, 'chat/responsePart')).toHaveLength(1);
    // After an hour, it posts again.
    host.setNow('2026-11-10T09:00:00Z');
    await host.merge.refresh(CHAT);
    expect(host.log.warn).toHaveBeenCalledTimes(2);
    expect(dispatchedOf(host, 'chat/responsePart')).toHaveLength(2);
  });

  it('posts the single sign-on notice without a page', async () => {
    const host = watch();
    host.setDetailFailure(new GitHubSsoRefusal('softov', undefined as unknown as string));
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(noticePart(host)).toEqual({ kind: 'systemNotification', content: SSO_WITHOUT_LINK, _meta: { kind: 'agentMergeBlocked' } });
    expect(SSO_WITHOUT_LINK).not.toContain('[');
  });

  it('escapes the parentheses in the linked single sign-on page', async () => {
    const host = watch();
    const page = 'https://github.com/orgs/softov/sso?authorization_request=(1)';
    host.setDetailFailure(new GitHubSsoRefusal('softov', page));
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(noticePart(host)?.content).toBe(SSO_LINK('https://github.com/orgs/softov/sso?authorization_request=%281%29'));
  });

  it('posts one missing pull request notice as a hidden turn after five minutes', async () => {
    const host = watch();
    host.setPullRequestUrls([]);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    expect(host.log.warn).not.toHaveBeenCalled();
    host.setNow('2026-11-10T08:04:00Z');
    await host.merge.refresh(CHAT);
    expect(host.log.warn).not.toHaveBeenCalled();
    host.setNow('2026-11-10T08:05:00Z');
    await host.merge.refresh(CHAT);
    expect(host.log.warn).toHaveBeenCalledWith('Agent Merge is watching branch fix/x, but no pull request was found for it.');
    // One hidden-request turn with the notice part, in VS Code's words.
    expect(noticePart(host)).toEqual({ kind: 'systemNotification', content: MISSING_PULL_REQUEST('fix/x'), _meta: { kind: 'agentMergeBlocked' } });
    expect(noticeMessage(host)).toEqual({
      text: `<!-- vscode-request-hidden-from-transcript -->\n${MISSING_PULL_REQUEST('fix/x')}`,
      origin: { kind: 'systemNotification' },
      _meta: { 'vscode.chat.requestHiddenFromTranscript': true },
    });
    const completed = dispatchedOf(host, 'chat/turnComplete');
    expect(completed).toHaveLength(1);
    expect(completed[0]?.duration).toBe(0);
    expect(host.recordLocalTurn).toHaveBeenCalledTimes(1);
    // Posted once, and not again while the absence continues.
    host.setNow('2026-11-10T08:10:00Z');
    await host.merge.refresh(CHAT);
    expect(host.log.warn).toHaveBeenCalledTimes(1);
    expect(dispatchedOf(host, 'chat/responsePart')).toHaveLength(1);
  });

  it('posts nothing when a pull request turns up before five minutes', async () => {
    const host = watch();
    host.setPullRequestUrls([]);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    host.setNow('2026-11-10T08:04:00Z');
    await host.merge.refresh(CHAT);
    host.setPullRequestUrls([PAGE]);
    await host.merge.refresh(CHAT);
    expect(host.log.warn).not.toHaveBeenCalled();
    expect(dispatchedOf(host, 'chat/responsePart')).toEqual([]);
  });

  it('writes a notice deferred while a turn runs once that turn ends', async () => {
    const host = watch();
    host.setPullRequestUrls([]);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    host.setNow('2026-11-10T08:05:00Z');
    host.setActiveTurn(true);
    await host.merge.refresh(CHAT);
    // The notice waits for the turn's end.
    expect(dispatchedOf(host, 'chat/responsePart')).toEqual([]);
    host.setActiveTurn(false);
    host.merge.turnEnded(CHAT);
    expect(dispatchedOf(host, 'chat/responsePart')).toHaveLength(1);
    expect(noticePart(host)?.content).toBe(MISSING_PULL_REQUEST('fix/x'));
  });
});

/** One of the four tools, as the model calls it. */
const toolNamed = (name: string): { definition: { name: string }; run(input: Record<string, unknown>, at: ToolCall): Promise<string> | string } => {
  const found = agentMergeTools().find((one) => one.definition.name === name) as unknown as
    { definition: { name: string }; run(input: Record<string, unknown>, at: ToolCall): Promise<string> | string } | undefined;
  if (found === undefined) throw new Error(`No Agent Merge tool named ${name}.`);
  return found;
};

/** The bind the host gives a tool call: the accessor of the chat the call runs in. */
const at = (merge: ReturnType<typeof createAgentMerge>): ToolCall =>
  ({ agentMerge: () => merge.accessor(CHAT, undefined) }) as unknown as ToolCall;

const call = async (name: string, input: Record<string, unknown>, merge: ReturnType<typeof createAgentMerge>): Promise<string> =>
  await toolNamed(name).run(input, at(merge));

const failure = (overrides: Partial<PullRequestJob> = {}): PullRequestJob => ({
  id: '12', runId: '77', name: 'build', status: 'completed', conclusion: 'failure',
  steps: [{ number: 1, name: 'compile', conclusion: 'failure' }], ...overrides,
});

describe('the Agent Merge tools', () => {
  it('turns monitoring on and answers the configuration it will use', async () => {
    const host = watch();
    const answer = JSON.parse(await call(setAgentMergeEnabledToolName, { enabled: true }, host.merge)) as Record<string, unknown>;
    expect(answer.enabled).toBe(true);
    expect((answer.configuration as Record<string, unknown>).mergePullRequest).toBe('never');
    expect((answer.target as Record<string, unknown>).branchName).toBe('fix/x');
    expect(answer.monitoring).toBe('pending');
  });

  it('refuses the three repair tools outside a turn Agent Merge started', async () => {
    const host = watch();
    await expect(call(readAgentMergeCIToolName, {}, host.merge)).rejects.toThrow(/only available in a turn Agent Merge started/);
    await expect(call(replyToAgentMergeReviewThreadToolName, { threadId: 'PRRT_1', body: 'Fixed.' }, host.merge)).rejects.toThrow(/only available in a turn Agent Merge started/);
    await expect(call(rerunAgentMergeWorkflowToolName, { runId: '77' }, host.merge)).rejects.toThrow(/only available in a turn Agent Merge started/);
  });

  it('reads the failed job of the repair turn, then a numbered search of its log', async () => {
    const host = watch();
    host.setDetail(failedRun());
    host.setJobs([failure()]);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    const summary = JSON.parse(await call(readAgentMergeCIToolName, {}, host.merge)) as Record<string, unknown>;
    expect(summary.pullRequest).toBe(PAGE);
    expect(summary.headSha).toBe('abc123');
    expect(summary.complete).toBe(true);
    const jobs = summary.jobs as Record<string, unknown>[];
    expect(jobs[0]?.jobId).toBe('12');
    expect(jobs[0]?.evidenceId).toBe('12');
    expect(String(jobs[0]?.excerpt)).toContain('some error here');
    const searched = JSON.parse(await call(readAgentMergeCIToolName, { mode: 'search', evidenceId: '12', query: 'error', contextLines: 0 }, host.merge)) as Record<string, unknown>;
    expect(searched.matches).toBe(1);
    expect((searched.lines as string[])[0]).toBe('2: some error here');
  });

  it('refuses a job or a cursor the turn never handed out', async () => {
    const host = watch();
    host.setDetail(failedRun());
    host.setJobs([failure()]);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    await expect(call(readAgentMergeCIToolName, { jobId: '99' }, host.merge)).rejects.toThrow(/not a failed job authorized/);
    await expect(call(readAgentMergeCIToolName, { cursor: 'page:2' }, host.merge)).rejects.toThrow(/cursor is not one this tool returned/);
  });

  it('publishes a review reply before it resolves the thread', async () => {
    const host = watch();
    host.setDetail(reviewThread());
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    const answer = JSON.parse(await call(replyToAgentMergeReviewThreadToolName, { threadId: 'PRRT_1', body: 'Fixed in abc.' }, host.merge)) as Record<string, unknown>;
    expect(answer.reply).toBe('succeeded');
    expect(answer.published).toBe(true);
    expect(answer.resolved).toBe(true);
    expect(host.writes).toEqual(['reply', 'resolve']);
  });

  it('refuses a thread the turn was not asked about', async () => {
    const host = watch();
    host.setDetail(reviewThread());
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    await expect(call(replyToAgentMergeReviewThreadToolName, { threadId: 'PRRT_9', body: 'Fixed.' }, host.merge)).rejects.toThrow(/not an unresolved thread authorized/);
  });

  it('does not publish into the person\'s pending review, and stops monitoring at the turn\'s end', async () => {
    const host = watch();
    host.setDetail(reviewThread());
    host.setPending(true);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    const answer = JSON.parse(await call(replyToAgentMergeReviewThreadToolName, { threadId: 'PRRT_1', body: 'Fixed.' }, host.merge)) as Record<string, unknown>;
    expect(answer).toEqual({ reply: 'pending', threadId: 'PRRT_1', published: false });
    // Nothing was written, and the turn's end stops the folder's watch.
    expect(host.writes).toEqual([]);
    host.merge.turnEnded(CHAT);
    expect(host.merge.stateOf(CHAT)).toBeUndefined();
  });

  it('defers a rerun while the attempt runs, and asks once', async () => {
    const host = watch();
    host.setDetail(failedRun());
    host.setJobs([failure({ status: 'in_progress' })]);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    const answer = JSON.parse(await call(rerunAgentMergeWorkflowToolName, { runId: '77' }, host.merge)) as Record<string, unknown>;
    expect(answer.outcome).toBe('deferred');
    expect(answer.headSha).toBe('abc123');
    await expect(call(rerunAgentMergeWorkflowToolName, { runId: '77' }, host.merge)).rejects.toThrow(/already asked/);
    expect(host.writes).toEqual([]);
  });

  it('runs a rerun deferred while its attempt ran, once the attempt ends', async () => {
    const host = watch();
    host.setDetail(failedRun());
    host.setJobs([failure({ status: 'in_progress' })]);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    const answer = JSON.parse(await call(rerunAgentMergeWorkflowToolName, { runId: '77' }, host.merge)) as Record<string, unknown>;
    expect(answer.outcome).toBe('deferred');
    expect(host.writes).toEqual([]);
    host.setJobs([failure()]);
    await host.merge.refresh(CHAT);
    expect(host.writes).toEqual(['rerun']);
  });

  it('does not rerun a deferred rerun after the head moved', async () => {
    const host = watch();
    host.setDetail(failedRun());
    host.setJobs([failure({ status: 'in_progress' })]);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    await call(rerunAgentMergeWorkflowToolName, { runId: '77' }, host.merge);
    host.setJobs([failure()]);
    host.setDetail({ ...failedRun(), core: { ...core, headSha: 'def456' } });
    await host.merge.refresh(CHAT);
    expect(host.writes).toEqual([]);
  });

  it('does not rerun a deferred rerun with CI repair off', async () => {
    const host = watch();
    host.setDetail(failedRun());
    host.setJobs([failure({ status: 'in_progress' })]);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    await call(rerunAgentMergeWorkflowToolName, { runId: '77' }, host.merge);
    host.setJobs([failure()]);
    host.setConfig('agentMerge.fixCI', false);
    await host.merge.refresh(CHAT);
    expect(host.writes).toEqual([]);
  });

  it('reruns a finished workflow run once', async () => {
    const host = watch();
    host.setDetail(failedRun());
    host.setJobs([failure()]);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    const answer = JSON.parse(await call(rerunAgentMergeWorkflowToolName, { runId: '77', failedJobsOnly: true }, host.merge)) as Record<string, unknown>;
    expect(answer.outcome).toBe('requested');
    expect(host.writes).toEqual(['rerun']);
  });

  it('refuses a run the turn\'s failed checks did not name', async () => {
    const host = watch();
    host.setDetail(failedRun());
    host.setJobs([failure()]);
    await host.merge.enable(CHAT, undefined);
    await host.merge.refresh(CHAT);
    await expect(call(rerunAgentMergeWorkflowToolName, { runId: '78' }, host.merge)).rejects.toThrow(/not one of this turn's failed required checks/);
  });
});
