/** What GitHub knows about a branch, for the row a client draws it on. */

import type { Bag } from './common.js';

/** One pull request, as much of it as a session row draws. */
export interface PullRequest {
  /** Its page, which is also its identity. */
  url: string;
  /** Open, closed without merging, or merged. */
  state: 'open' | 'closed' | 'merged';
  /** Its title, when the answer carried one; a port is not required to. */
  title?: string;
  /** When it was opened, ISO 8601, when the answer carried it. */
  createdAt?: string;
  /** Its number in its repository, as `#349` shows it. */
  number?: number;
  /** Its description, as its author wrote it in Markdown. */
  body?: string;
  /** Whether it is a draft. */
  isDraft?: boolean;
  /** Who opened it. */
  author?: PullRequestAuthor;
  /** The branch it merges into. */
  baseRef?: string;
  /** The branch it merges from. */
  headRef?: string;
  /** When it last changed, ISO 8601. */
  updatedAt?: string;
  /** When it was merged, ISO 8601. */
  mergedAt?: string;
  /** When it was closed, merged or not, ISO 8601. */
  closedAt?: string;
}

/** Who opened a pull request, as VS Code's `IGitHubUser` names it. */
export interface PullRequestAuthor {
  /** The GitHub login. */
  login: string;
  /** The picture GitHub shows for the login, when the answer carried it. */
  avatarUrl?: string;
}

/**
 * Asking GitHub about a branch.
 *
 * A port for the reason `DirectoryFacts` is one, and one more: it spawns
 * `gh` or talks to the network, and it may need a token a client lent. A host
 * given none says nothing under `_meta.github` and advertises no GitHub
 * resource, so no client is asked to sign in for a thing that will not be
 * asked. `githubPullRequests()` is the one that ships with this package.
 */
export interface PullRequests extends PullRequestWrites {
  /**
   * The protected resource a token for this is pushed under.
   *
   * Advertised on every backend, the way the reference host advertises it, so
   * a client that has a GitHub session lends it through `authenticate` and
   * the lookups below run as that person. `required: false`: without a token
   * `gh` may answer instead, and a host with neither still runs sessions.
   */
  resource: Bag;
  /**
   * The pull requests whose head is `branch`, most recently updated first.
   *
   * `token` is a client's, when one lent it; without one the implementation
   * may ask however else it can, or answer none. `cwd` is a directory in the
   * repository, for an implementation that asks a tool which reads its own
   * credentials from there.
   *
   * `headOwner` is the owner of the repository the branch was pushed to,
   * where it is not `repo`'s owner: a fork's branch. Absent, the branch is
   * `repo`'s own. An implementation that ignores it answers as before.
   */
  forBranch(repo: { owner: string; repo: string }, branch: string, token: string | undefined, cwd: string, headOwner?: string): Promise<PullRequest[]>;
  /**
   * One pull request, by its page, or undefined when GitHub has no pull
   * request there.
   *
   * The same token rule as `forBranch`. Optional: a host whose port has none
   * asks by branch instead.
   */
  byUrl?(url: string, token: string | undefined, cwd: string): Promise<PullRequest | undefined>;
  /**
   * Open one, from a branch already pushed, answering its page.
   *
   * `head` is the branch on the repository's own remote; a fork is
   * `owner:branch`, the way GitHub spells it. The same token rule as
   * `forBranch`.
   */
  create(repo: { owner: string; repo: string }, wanted: NewPullRequest, token: string | undefined, cwd: string): Promise<PullRequest>;
  /**
   * Everything a repair turn reads of one pull request: its core, the checks
   * on its head, its mergeability, its review threads, its submitted reviews
   * and its conversation comments.
   *
   * The same token rule as `forBranch`, and one answer more: a host with
   * neither a token nor a `gh` answers nothing rather than failing, and no
   * pull request at the page is nothing too. Optional, so a port that only
   * lists and opens pull requests serves the rest of the host as it did.
   */
  detail?(url: string, token: string | undefined, cwd: string): Promise<PullRequestDetail | undefined>;
  /**
   * One fragment of a pull request, read alone, so a surface that shows one
   * part asks for that part. `detail` is these composed.
   *
   * VS Code reads the fragments one by one, each with its own `complete`.
   * A fragment other than `core` takes the core it is read at, and nothing
   * where the page has no pull request or where neither a token nor `gh`
   * can be asked. Each throws `GitHubSsoRefusal` as `detail` does.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestQueryService.ts#L103-L176
   */
  core?(url: string, token: string | undefined, cwd: string): Promise<PullRequestCore | undefined>;
  /** Every review thread with every comment, paged to the end; refused when the head moved while it read. */
  reviewThreads?(url: string, core: PullRequestCore, token: string | undefined, cwd: string): Promise<PullRequestReviewThread[] | undefined>;
  /** Every check on the head, with the required ones that never reported listed as `required:<name>`. */
  checks?(url: string, core: PullRequestCore, token: string | undefined, cwd: string): Promise<PullRequestChecks | undefined>;
  /** What GitHub says about merging, with the review decision, auto-merge and the merge queue. */
  mergeability?(url: string, core: PullRequestCore, token: string | undefined, cwd: string): Promise<PullRequestMergeability | undefined>;
  /** The checks that failed on one merge group commit, read once per commit while they are all finished. */
  mergeGroupFailures?(url: string, sha: string, token: string | undefined, cwd: string): Promise<PullRequestCheck[] | undefined>;
  /** The jobs of one workflow run of a pull request's head, or nothing when it or `gh` is gone. */
  jobs?(url: string, runId: string, token: string | undefined, cwd: string): Promise<PullRequestJob[] | undefined>;
  /**
   * One job's log, capped at what `readAgentMergeCI` keeps: 48,000 characters,
   * with `truncated` saying whether there was more.
   */
  jobLog?(url: string, jobId: string, token: string | undefined, cwd: string): Promise<PullRequestJobLog | undefined>;
}

/** What a pull request is opened with. */
export interface NewPullRequest {
  title: string;
  body: string;
  head: string;
  base: string;
  draft: boolean;
}

/** The pull request itself, as a repair turn reads it. */
export interface PullRequestCore {
  /** Its page, which is also its identity. */
  url: string;
  /** Its number on the repository. */
  number: number;
  /** Open, closed without merging, or merged. */
  state: 'open' | 'closed' | 'merged';
  title: string;
  /** The commit its checks and mergeability are read at. */
  headSha: string;
  /** The branch it merges into. */
  baseRef: string;
  /** The branch it comes from. */
  headRef: string;
  /** Whether it is still a draft. */
  draft: boolean;
}

/**
 * One check on a pull request's head.
 *
 * `type` is which of GitHub's two things reported it: a check run, or a
 * commit status context. `required` is what branch protection says, and it is
 * absent when requiredness could not be read.
 */
export interface PullRequestCheck {
  id: string;
  name: string;
  type: 'checkRun' | 'statusContext';
  status?: string;
  conclusion?: string;
  required?: boolean;
  /** Where GitHub draws the check, which names the workflow run it belongs to. */
  detailsUrl?: string;
  /**
   * The required checks that wait for this one through their workflow's
   * `needs:`, directly or through other jobs.
   */
  requiredBy?: string[];
}

/** One check suite GitHub expects to report on a head. */
export interface PullRequestCheckSuite {
  id: string;
  name: string;
  status?: string;
  conclusion?: string;
  /** Whether the suite has reported a check run yet. */
  checkRunsReported: boolean;
}

/** Every check on a head, and the contexts the base branch requires. */
export interface PullRequestChecks {
  checks: PullRequestCheck[];
  requirednessComplete: boolean;
  /**
   * The contexts the base branch's protection and rulesets require, including
   * those that have not reported yet. Absent when they could not be read.
   */
  requiredContexts?: string[];
  /** The check suites expected to report on the head. */
  expectedSuites: PullRequestCheckSuite[];
  /** Whether GitHub answered the expected check suites read. */
  expectedSuitesComplete: boolean;
}

/** How one check stands: passed, still running, or failed. */
export type PullRequestCheckState = 'passed' | 'pending' | 'failed';

const PASSED_CONCLUSIONS = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);

/**
 * How a check stands, by the one rule every pull request surface judges a
 * check by. A status context that has not reported, or says it is pending or
 * expected, is pending; a check run is pending until it has completed and has
 * a conclusion.
 */
export const pullRequestCheckState = (check: Pick<PullRequestCheck, 'type' | 'status' | 'conclusion'>): PullRequestCheckState => {
  const status = check.status?.toUpperCase();
  if (check.type === 'statusContext') {
    return !status || status === 'PENDING' || status === 'EXPECTED' ? 'pending' : status === 'SUCCESS' ? 'passed' : 'failed';
  }
  if (status !== 'COMPLETED' || !check.conclusion) return 'pending';
  return PASSED_CONCLUSIONS.has(check.conclusion.toUpperCase()) ? 'passed' : 'failed';
};

/** One of the ways GitHub will merge a pull request, as it spells them. */
export type PullRequestMergeMethod = 'MERGE' | 'SQUASH' | 'REBASE';

/** What GitHub says about merging it, at one moment. */
export interface PullRequestMergeability {
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  /** GitHub's finer word, such as `BEHIND` or `BLOCKED`. */
  mergeStateStatus?: string;
  /** Whether the person reading holds write access to the repository. */
  viewerCanMerge: boolean;
  /**
   * The methods the repository permits, as GitHub spells them. Absent when
   * the repository's settings could not be read, which is not the same as a
   * repository that permits none.
   */
  allowedMergeMethods?: PullRequestMergeMethod[];
  /** GitHub's review decision: `APPROVED`, `CHANGES_REQUESTED` or `REVIEW_REQUIRED`. */
  // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/githubPullRequestService.ts#L205-L206
  reviewDecision?: string;
  /** Whether auto-merge is enabled on it. */
  autoMerge?: boolean;
  /** Whether the base branch has a merge queue; absent where that was not read. */
  mergeQueueRequired?: boolean;
  /** Its place in the merge queue, when it is queued. */
  mergeQueueEntry?: PullRequestMergeQueueEntry;
  /** Its last removal from the merge queue, while nothing was pushed after it. */
  mergeQueueRemoval?: PullRequestMergeQueueRemoval;
  /** False where a fragment of this answer came from the REST fallback, which grants no merge permission. */
  complete?: boolean;
}

/** A pull request's entry in a merge queue. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/githubPullRequestService.ts#L188-L190
export interface PullRequestMergeQueueEntry {
  /** GitHub's `MergeQueueEntryState`, such as `QUEUED` or `AWAITING_CHECKS`. */
  state?: string;
  /** 1-based. */
  position?: number;
  /** GitHub's estimate, in seconds. */
  estimatedTimeToMerge?: number;
}

/** Why a pull request last left its merge queue without merging. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/githubPullRequestService.ts#L192-L203
export interface PullRequestMergeQueueRemoval {
  id: string;
  /** GitHub's reason, lower case: `failed_checks`, `merge_conflict`, `manual`. */
  reason: string;
  removedAt: string;
  removedBy?: string;
  mergeGroupSha?: string;
  /** The checks that failed on the merge group, when the reason is `failed_checks` and they could be read. */
  failedChecks?: PullRequestCheck[];
}

/** What GitHub answered to a merge. */
export interface PullRequestMergeResult {
  /** `merged` once GitHub took it, `refused` when GitHub said no, and `indeterminate` when it could not be told. */
  outcome: 'merged' | 'refused' | 'indeterminate';
  /** GitHub's own words, when it gave any. */
  message?: string;
}

/** One comment on a review thread. */
export interface PullRequestFeedbackComment {
  author?: string;
  /** The author's role on the repository: `OWNER`, `MEMBER`, `COLLABORATOR`, `CONTRIBUTOR`, and so on. */
  authorAssociation?: string;
  /** The author's GitHub account id, as text. */
  authorId?: string;
  body: string;
  url?: string;
  createdAt?: string;
}

/** One review thread, with the comments on it oldest first. */
export interface PullRequestReviewThread {
  /** GitHub's node id, which a reply is addressed to. */
  id: string;
  path?: string;
  line?: number;
  isResolved: boolean;
  isOutdated?: boolean;
  diffSide?: string;
  originalLine?: number;
  comments: PullRequestFeedbackComment[];
}

/** One review a person submitted, as the review gate reads it. */
export interface PullRequestReview {
  id: string;
  state: string;
  author?: string;
  authorAssociation?: string;
  authorId?: string;
  body: string;
  submittedAt?: string;
}

/** One conversation comment on the pull request itself. */
export interface PullRequestComment {
  id: string;
  author?: string;
  authorAssociation?: string;
  authorId?: string;
  url?: string;
  body: string;
  createdAt?: string;
}

/** Everything a repair turn reads of one pull request, at one head. */
export interface PullRequestDetail {
  core: PullRequestCore;
  checks: PullRequestChecks;
  mergeability: PullRequestMergeability;
  reviewThreads: PullRequestReviewThread[];
  submittedReviews: PullRequestReview[];
  topLevelComments: PullRequestComment[];
}

/** One step of a workflow job. */
export interface PullRequestJobStep {
  number: number;
  name: string;
  status?: string;
  conclusion?: string;
}

/** One job of a workflow run, as CI diagnostics read it. */
export interface PullRequestJob {
  id: string;
  runId: string;
  name: string;
  status?: string;
  conclusion?: string;
  headSha?: string;
  runAttempt?: number;
  /** The check run this job reports, when it reports one. */
  checkRunId?: string;
  steps?: PullRequestJobStep[];
}

/** A job's log, as much of it as one read keeps. */
export interface PullRequestJobLog {
  text: string;
  /** Whether the log had more than `text` holds. */
  truncated: boolean;
}

/** A review thread reply, once GitHub has taken it. */
export interface PullRequestThreadReply {
  /** The comment's node id, when GitHub named one. */
  commentId: string;
  /** GitHub's word for it: `PUBLISHED`, or `PENDING` when it sits in the person's draft review. */
  state?: string;
}

/** What a repair turn writes back: a reply on a review thread, its resolution, a workflow rerun, and the merge. */
export interface PullRequestWrites {
  /**
   * Merge the pull request with one method, at the head the decision was made
   * on. `headSha` is GitHub's own check: a head that moved is refused rather
   * than merged, so a decision made of a stale read cannot merge new work.
   */
  merge?(url: string, method: PullRequestMergeMethod, headSha: string, token: string | undefined, cwd: string): Promise<PullRequestMergeResult>;
  /** Whether the person has a draft review on the pull request that nothing may submit or discard. */
  pendingReview?(url: string, token: string | undefined, cwd: string): Promise<boolean | undefined>;
  /** Reply on one review thread, answering the comment GitHub made. */
  replyToReviewThread?(threadId: string, body: string, token: string | undefined, cwd: string): Promise<PullRequestThreadReply | undefined>;
  /**
   * Resolve one review thread, answering whether it is resolved now. A reply
   * is published before its thread is resolved; nothing here resolves one the
   * person has not answered.
   */
  resolveReviewThread?(threadId: string, token: string | undefined, cwd: string): Promise<boolean>;
  /** Rerun a workflow run of the pull request, failed jobs only or whole. */
  rerunWorkflow?(url: string, runId: string, failedJobsOnly: boolean, token: string | undefined, cwd: string): Promise<boolean>;
}
