import { isPullRequestFeedbackAuthor } from '../repo/pullrequestfeedback.js';
import { classifyChecks, listedChecks } from '../repo/requiredchecks.js';
import { pullRequestCheckState } from '../types/github.js';
import type { PullRequestCheck, PullRequestMergeability, PullRequestMergeQueueRemoval, PullRequestReviewThread } from '../types/github.js';
import type {
  ArtifactAuthenticationRequest, ArtifactAvailability, ArtifactContributionView, ArtifactDetails, ArtifactDetailsItem, ArtifactGroupPresentation,
  ArtifactIcon, ArtifactRecord, ArtifactSectionPresentation,
} from '../types/artifactintegrations.js';
import type { Bag } from '../types/common.js';
import type { Owner } from '../types/usage.js';
import type { ArtifactDetailsModel, ArtifactIntegration, ArtifactIntegrationBinding, ArtifactMatch } from './artifactintegrations.js';
import type { FragmentState, PullRequestResources, PullRequestSnapshot } from './pullrequestresource.js';

/**
 * The `github.pullRequest` integration: a recorded pull request, shown with
 * its live state.
 *
 * VS Code's integration, without its actions and automation, which a later
 * plan serves. It offers no action, no automation option and no item action,
 * and lists the same things VS Code lists: the checks, the review threads
 * that count, the merge queue and the merge conflicts.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L453-L593
 */

// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/githubPullRequestArtifact.ts#L16-L18
export const GITHUB_PULL_REQUEST_INTEGRATION_ID = 'github.pullRequest';
/** The runtime that serves it, as the ledger stores it. */
export const GITHUB_PULL_REQUEST_RUNTIME_ID = 'github.pullRequest.v1';

/** How many items one page of a list holds. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L628-L714
const PAGE = 200;

const SIGN_IN = 'Sign in to GitHub to see the state of this pull request.';
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L52-L56
const ssoRequired = (owner: string): string => `Authorize your GitHub account for ${owner}'s single sign-on to see the state of this pull request.`;
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L67
const RESUME = 'Resume this session or reconnect its client to restore access to this pull request.';

const REVIEW_THREAD_ICON: ArtifactIcon = { id: 'comment-discussion', colorId: 'editorWarning.foreground' };
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L44
const CHECK_STATE_ORDER = { pending: 0, failed: 1, skipped: 2, passed: 3 };

type PresentedCheckState = 'passed' | 'pending' | 'failed' | 'skipped';
type DisplayState = 'open' | 'draft' | 'merged' | 'closed';

/** The pull request a link names, or nothing for a link that is not one on this host. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/githubPullRequestArtifact.ts#L68-L86
export function parseGitHubPullRequestArtifact(resource: string): { url: string; owner: string; repo: string; number: number } | undefined {
  let parsed: URL;
  try { parsed = new URL(resource); }
  catch { return undefined; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
  if (parsed.hostname.toLowerCase() !== 'github.com') return undefined;
  const found = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/(?:files|checks|commits))?\/?$/.exec(parsed.pathname);
  if (found === null) return undefined;
  const number = Number(found[3]);
  if (!Number.isSafeInteger(number) || number < 1) return undefined;
  return { url: `https://github.com/${found[1]}/${found[2]}/pull/${number}`, owner: found[1]!, repo: found[2]!, number };
}

/** Retained same-head values stay presentable through a refresh, but are not a current read. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L1409-L1413
function hasPresentationData<T>(fragment: FragmentState<T>, headSha?: string): fragment is FragmentState<T> & { value: T } {
  return fragment.value !== undefined && fragment.error === undefined && (fragment.status === 'ready' || fragment.status === 'loading')
    && (headSha === undefined || fragment.headSha === headSha);
}

/** Whether a fragment is a complete, ready read of the head. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/githubPullRequestArtifact.ts#L94-L97
function isCurrentFragment<T>(fragment: FragmentState<T>): boolean {
  return fragment.status === 'ready' && fragment.complete && fragment.value !== undefined;
}

const checkStateOf = (check: PullRequestCheck): PresentedCheckState => {
  const state = pullRequestCheckState(check);
  return state === 'passed' && check.type === 'checkRun' && check.conclusion?.toUpperCase() === 'SKIPPED' ? 'skipped' : state;
};

// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L1521-L1527
function checkIcon(state: PresentedCheckState): ArtifactIcon {
  return state === 'passed' ? { id: 'pass-filled-compact', colorId: 'charts.green' }
    : state === 'failed' ? { id: 'error-compact', colorId: 'errorForeground' }
      : state === 'skipped' ? { id: 'skip', colorId: 'descriptionForeground' }
        : { id: 'circle-filled-compact', colorId: 'editorWarning.foreground' };
}

/** GitHub keeps `draft` on closed pull requests, so only an open pull request is presented as a draft. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L1540-L1545
const displayStateOf = (core: { state: 'open' | 'closed' | 'merged'; draft: boolean }): DisplayState => (core.state === 'open' && core.draft ? 'draft' : core.state);

// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L1547-L1553
const STATE_ICONS: Readonly<Record<DisplayState, ArtifactIcon>> = {
  open: { id: 'git-pull-request', colorId: 'charts.green' },
  draft: { id: 'git-pull-request-draft', colorId: 'descriptionForeground' },
  merged: { id: 'git-pull-request-done', colorId: 'charts.purple' },
  closed: { id: 'git-pull-request-closed', colorId: 'charts.red' },
};

/** Ranks a pull request in a group: one needing repair first, then an open one with comments, open, draft, merged and closed. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L1555-L1573
export function pullRequestGroupPresentation(core: { state: 'open' | 'closed' | 'merged'; draft: boolean }, status: { needsRepair: boolean; hasComments: boolean }): ArtifactGroupPresentation {
  const state = displayStateOf(core);
  if (state === 'merged' || state === 'closed') return { icon: STATE_ICONS[state], priority: state === 'merged' ? 2 : 1 };
  if (status.needsRepair) return { icon: { id: 'git-pull-request-error', colorId: 'charts.orange' }, priority: 6 };
  if (state === 'draft') return { icon: STATE_ICONS.draft, priority: 3 };
  return status.hasComments
    ? { icon: { id: 'git-pull-request-comment', colorId: 'charts.green' }, priority: 5 }
    : { icon: STATE_ICONS.open, priority: 4 };
}

/** The mergeability of an open pull request whose current head is in a merge queue. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L1418-L1428
function queuedMergeability(snapshot: PullRequestSnapshot): PullRequestMergeability | undefined {
  const core = snapshot.core.value;
  const mergeability = snapshot.mergeability;
  return core?.state === 'open' && hasPresentationData(mergeability, core.headSha) && mergeability.value.mergeQueueEntry !== undefined ? mergeability.value : undefined;
}

/** Why an open pull request that is not queued last left its merge queue, while its head has not changed since. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L1430-L1443
function mergeQueueRemovalOf(snapshot: PullRequestSnapshot): PullRequestMergeQueueRemoval | undefined {
  const core = snapshot.core.value;
  const mergeability = snapshot.mergeability;
  const value = core?.state === 'open' && hasPresentationData(mergeability, core.headSha) ? mergeability.value : undefined;
  return value !== undefined && value.mergeQueueEntry === undefined ? value.mergeQueueRemoval : undefined;
}

interface Presented { icon: ArtifactIcon; label: string; description: string }

/** GitHub does not document a reason for a check timeout, so any reason naming one counts. */
const isMergeQueueTimeout = (reason: string): boolean => /timed?_?out/i.test(reason);

// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L1447-L1488
function removalPresentation(removal: PullRequestMergeQueueRemoval): Presented {
  if (removal.reason === 'failed_checks') {
    const names = removal.failedChecks?.map((check) => check.name);
    return {
      icon: { id: 'error-compact', colorId: 'errorForeground' },
      label: 'Removed: checks failed',
      description: names?.length
        ? `Removed from the merge queue because checks failed on its merge group: ${names.join(', ')}. Fix them, then add the new commit to the queue again.`
        : 'Removed from the merge queue because checks failed on its merge group. Fix them, then add the new commit to the queue again.',
    };
  }
  if (removal.reason === 'merge_conflict') {
    return {
      icon: { id: 'git-compare', colorId: 'editorWarning.foreground' },
      label: 'Removed: conflict',
      description: 'Removed from the merge queue because it conflicts with the base branch or with the pull requests ahead of it. Update the branch, or add it to the queue again once those pull requests have merged.',
    };
  }
  if (isMergeQueueTimeout(removal.reason)) {
    return {
      icon: { id: 'clock', colorId: 'editorWarning.foreground' },
      label: 'Removed: timed out',
      description: 'Removed from the merge queue because its checks did not report in time. Add it to the queue again to retry.',
    };
  }
  if (removal.reason === 'manual') {
    return {
      icon: { id: 'circle-slash', colorId: 'descriptionForeground' },
      label: removal.removedBy ? `Removed by ${removal.removedBy}` : 'Removed from queue',
      description: removal.removedBy
        ? `${removal.removedBy} removed it from the merge queue. It is not added to the queue again automatically until it changes.`
        : 'Someone removed it from the merge queue. It is not added to the queue again automatically until it changes.',
    };
  }
  return {
    icon: { id: 'warning', colorId: 'editorWarning.foreground' },
    label: 'Removed from queue',
    description: `Removed from the merge queue (${removal.reason}). It is not added to the queue again automatically until it changes.`,
  };
}

/** The compact label, icon and plain-text status of a queued pull request's merge queue entry. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L1490-L1536
function queuePresentation(mergeability: PullRequestMergeability): Presented {
  const entry = mergeability.mergeQueueEntry;
  const position = entry?.position;
  const minutes = entry?.estimatedTimeToMerge === undefined ? undefined : Math.max(1, Math.round(entry.estimatedTimeToMerge / 60));
  const progress = position !== undefined && minutes !== undefined ? `Position ${position} in the queue; GitHub estimates that it merges in about ${minutes} min.`
    : position !== undefined ? `Position ${position} in the queue.`
      : minutes !== undefined ? `GitHub estimates that it merges in about ${minutes} min.`
        : undefined;
  const describe = (status: string): string => (progress ? `${status} ${progress}` : status);
  switch (entry?.state) {
    case 'UNMERGEABLE':
      return {
        icon: { id: 'error-compact', colorId: 'errorForeground' },
        label: 'Unmergeable',
        description: describe("In the merge queue, but GitHub currently can't merge it, for example because checks failed or it conflicts with the pull requests ahead of it. GitHub may remove it from the queue."),
      };
    case 'MERGEABLE':
    case 'LOCKED':
      return {
        icon: { id: 'git-merge', colorId: 'charts.purple' },
        label: 'Merging',
        description: describe(entry.state === 'LOCKED'
          ? 'In the merge queue: GitHub is merging it now.'
          : 'In the merge queue: its checks passed, and it merges after the pull requests ahead of it.'),
      };
    default:
      return {
        icon: { id: 'clock', colorId: 'editorWarning.foreground' },
        label: minutes !== undefined ? `Queued, ~${minutes} min` : 'Queued',
        description: describe(entry?.state === 'AWAITING_CHECKS'
          ? 'In the merge queue: waiting for the checks of its merge group.'
          : entry?.state === 'QUEUED'
            ? 'In the merge queue: waiting for its merge group to start.'
            : 'In the merge queue.'),
      };
  }
}

/** The checks listed for a pull request, reported or not, in the order they are shown in the pill's total. */
const checksOf = (snapshot: PullRequestSnapshot): PullRequestCheck[] => (snapshot.checks.value === undefined ? [] : listedChecks(snapshot.checks.value));

/** The threads that count: unresolved, with a comment a maintainer or Copilot wrote. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/githubPullRequestArtifact.ts#L87-L89
const threadsOf = (snapshot: PullRequestSnapshot): PullRequestReviewThread[] =>
  snapshot.reviewThreads.value?.filter((thread) => !thread.isResolved && thread.comments.some((comment) => isPullRequestFeedbackAuthor(comment))) ?? [];

/** What this host asks of the world to read one pull request. */
export interface GitHubPullRequestArtifactDeps {
  resources: PullRequestResources;
  /** The protected resource a token is lent under, which sign-in names. */
  resource: Bag;
  /** Whose pull requests a session's reads are: the session's owner. */
  ownerOf(session: string): Owner | undefined;
  /** A folder in the recording chat's repository. */
  cwdOf(session: string): string;
  /** Whether any client of this owner is connected, who could lend a token. */
  clientOf(owner: Owner | undefined): boolean;
}

/** The integration `github.pullRequest`. */
export function githubPullRequestIntegration(deps: GitHubPullRequestArtifactDeps): ArtifactIntegration {
  return {
    id: GITHUB_PULL_REQUEST_INTEGRATION_ID,
    runtimeId: GITHUB_PULL_REQUEST_RUNTIME_ID,
    label: 'GitHub Pull Request',
    groupLabel: 'Pull Requests',
    description: 'GitHub pull request links recorded as artifacts rather than references',
    options: [],
    // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L225-L240
    match(record: ArtifactRecord): ArtifactMatch | undefined {
      if (record.isArtifact !== true) return undefined;
      const target = parseGitHubPullRequestArtifact(record.resource);
      if (target === undefined) return undefined;
      return {
        key: JSON.stringify(['github.com', target.owner.toLowerCase(), target.repo.toLowerCase(), target.number]),
        credentialScope: JSON.stringify(['github.com']),
      };
    },
    bind(_match, record, context): ArtifactIntegrationBinding {
      const target = parseGitHubPullRequestArtifact(record.resource)!;
      const owner = deps.ownerOf(context.session);
      const hold = deps.resources.hold(target.url, { owner, cwd: deps.cwdOf(context.session), interactive: false })!;
      const resource = hold.resource;
      let leases = 0;

      const authenticationError = (snapshot: PullRequestSnapshot): { message: string; ssoPage?: string; sso: boolean } | undefined => {
        for (const fragment of [snapshot.core, snapshot.reviewThreads, snapshot.checks, snapshot.mergeability] as FragmentState<unknown>[]) {
          const error = fragment.error;
          if (error === undefined) continue;
          if (error.kind === 'sso') return { message: ssoRequired(target.owner), sso: true, ...(error.ssoPage === undefined ? {} : { ssoPage: error.ssoPage }) };
          // With nobody of this owner connected to lend a token, signing in is not on offer: the session has to be resumed.
          if (error.kind === 'credential' && deps.clientOf(owner)) return { message: SIGN_IN, sso: false };
        }
        return undefined;
      };

      /** How the pull request itself stands. */
      // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/githubPullRequestArtifactIntegration.ts#L579-L593
      const availabilityOf = (snapshot: PullRequestSnapshot): ArtifactAvailability => {
        const refused = authenticationError(snapshot);
        if (refused !== undefined) {
          return { kind: 'authenticationRequired', reason: refused.message, ...(refused.ssoPage === undefined ? {} : { authorizationUrl: refused.ssoPage }) };
        }
        const core = snapshot.core;
        if (core.error !== undefined) return { kind: 'error', reason: core.error.kind === 'credential' ? RESUME : core.error.message };
        if (isCurrentFragment(core)) return { kind: 'available', ...(core.observedAt === undefined ? {} : { observedAt: core.observedAt }) };
        return core.value !== undefined
          ? { kind: 'stale', reason: 'Pull request state is being refreshed. Actions are paused.' }
          : { kind: 'loading' };
      };

      const stateLabel = (snapshot: PullRequestSnapshot): string => {
        const core = snapshot.core.value;
        return core?.state === 'merged' ? 'Merged'
          : core?.state === 'closed' ? 'Closed'
            : core?.draft ? 'Draft pull request'
              : queuedMergeability(snapshot) ? 'In merge queue'
                : mergeQueueRemovalOf(snapshot) ? 'Removed from merge queue'
                  : 'Open pull request';
      };

      const view = (): ArtifactContributionView => {
        const snapshot = resource.snapshot();
        const refused = authenticationError(snapshot) !== undefined;
        const core = snapshot.core.value;
        const open = core?.state === 'open';
        const hasCore = !refused && hasPresentationData(snapshot.core);
        const checks = hasCore && open && hasPresentationData(snapshot.checks, core.headSha) ? checksOf(snapshot) : [];
        const threads = hasCore && hasPresentationData(snapshot.reviewThreads, core?.headSha) ? threadsOf(snapshot) : [];
        const states = checks.map(checkStateOf);
        const failed = states.filter((state) => state === 'failed').length;
        const passed = states.filter((state) => state === 'passed').length;
        const skipped = states.filter((state) => state === 'skipped').length;
        const completedWithoutFailure = passed + skipped;
        const checksIcon = checkIcon(failed ? 'failed' : states.includes('pending') ? 'pending' : passed ? 'passed' : 'skipped');
        // Every check is listed, but only the ones that count need a repair.
        const classified = snapshot.checks.value === undefined ? undefined : classifyChecks(snapshot.checks.value);
        const failedRequired = checks.length > 0 && classified?.kind === 'ready' && classified.failed.length > 0;
        const mergeability = snapshot.mergeability;
        const conflicting = hasCore && open && hasPresentationData(mergeability, core.headSha) && mergeability.value.mergeable === 'CONFLICTING';
        const queued = hasCore ? queuedMergeability(snapshot) : undefined;
        const removal = hasCore ? mergeQueueRemovalOf(snapshot) : undefined;
        const queueFailures = removal?.failedChecks ?? [];
        const availability = availabilityOf(snapshot);
        const sections: ArtifactSectionPresentation[] = [
          ...(queued ? [{ id: 'mergeQueue', detailsId: 'main', ...queuePresentation(queued) }]
            : removal ? [{ id: 'mergeQueue', detailsId: queueFailures.length ? 'mergeQueue' : 'main', ...removalPresentation(removal) }] : []),
          ...(checks.length ? [{
            id: 'checks', detailsId: 'checks', icon: checksIcon, label: `${completedWithoutFailure}/${checks.length}`,
            description: skipped
              ? `${completedWithoutFailure} of ${checks.length} checks completed without failure; ${failed} failed; ${skipped} skipped.`
              : `${passed} of ${checks.length} checks passed; ${failed} failed.`,
          }] : []),
          ...(conflicting ? [{
            id: 'conflicts', detailsId: 'main', icon: { id: 'git-compare', colorId: 'editorWarning.foreground' }, label: 'Conflicts',
            description: 'This pull request has merge conflicts.',
          }] : []),
          ...(threads.length ? [{
            id: 'comments', detailsId: 'comments', icon: REVIEW_THREAD_ICON, label: String(threads.length),
            description: `${threads.length} unresolved review threads.`,
          }] : []),
        ];
        return {
          availability,
          main: {
            label: `#${target.number}`,
            icon: STATE_ICONS[core ? displayStateOf(core) : 'open'],
            detailsId: 'main',
            description: core ? `${stateLabel(snapshot)}: ${core.title}` : 'Loading pull request.',
          },
          groupId: GITHUB_PULL_REQUEST_INTEGRATION_ID,
          ...(hasCore && core ? { group: pullRequestGroupPresentation(core, { needsRepair: open && (failedRequired || conflicting || queueFailures.length > 0), hasComments: threads.length > 0 }) } : {}),
          sections,
          lists: hasCore ? [
            { id: 'checks', label: 'Checks', icon: checks.length ? checksIcon : { id: 'checklist' }, detailsId: 'checks' },
            { id: 'comments', label: 'Comments', icon: threads.length ? REVIEW_THREAD_ICON : { id: REVIEW_THREAD_ICON.id }, detailsId: 'comments' },
            ...(queueFailures.length ? [{ id: 'mergeQueue', label: 'Merge Queue', icon: checkIcon('failed'), detailsId: 'mergeQueue' }] : []),
          ] : [],
          // Nothing here acts on a pull request yet, so no action, no automation and no general action is offered.
          stateActions: [],
          generalActions: [],
          automationAvailability: [],
        };
      };

      const checkItem = (check: PullRequestCheck): ArtifactDetailsItem => ({
        id: check.id, label: check.name, icon: checkIcon(checkStateOf(check)),
        ...((check.conclusion ?? check.status) === undefined ? {} : { description: check.conclusion ?? check.status! }),
        resource: check.detailsUrl ?? `${target.url}/checks`,
      });

      return {
        view,
        subscribe: (listener) => resource.subscribe(listener),
        authenticate: (): ArtifactAuthenticationRequest => {
          if (availabilityOf(resource.snapshot()).kind !== 'authenticationRequired') throw new Error('Sign-in is not available for this artifact.');
          const authorizationServers = (deps.resource as { authorization_servers?: unknown }).authorization_servers;
          const scopes = (deps.resource as { scopes_supported?: unknown }).scopes_supported;
          return {
            resource: String((deps.resource as { resource?: unknown }).resource ?? ''),
            ...(Array.isArray(authorizationServers) ? { authorizationServers: authorizationServers.map(String) } : {}),
            ...(Array.isArray(scopes) ? { scopes: scopes.map(String) } : {}),
          };
        },
        details: (detailsId): ArtifactDetailsModel | undefined => {
          if (detailsId !== 'main' && detailsId !== 'checks' && detailsId !== 'comments' && detailsId !== 'mergeQueue') return undefined;
          leases++;
          hold.setInteractive(true);
          let page = { headSha: resource.snapshot().core.value?.headSha, offset: 0 };
          const notify = new Set<() => void>();

          /** The items of this list, and which of them the page starts at. */
          const listed = (snapshot: PullRequestSnapshot): { items: unknown[]; start: number; removal: PullRequestMergeQueueRemoval | undefined; fragment: FragmentState<unknown> } => {
            const main = detailsId === 'main';
            const queue = detailsId === 'mergeQueue';
            const lists = view().lists ?? [];
            const exposed = lists.some((list) => list.detailsId === detailsId);
            const removal = (main || queue) && !authenticationError(snapshot) ? mergeQueueRemovalOf(snapshot) : undefined;
            const items: unknown[] = main ? [] : !exposed ? []
              : queue ? removal?.failedChecks ?? []
                : detailsId === 'checks'
                  ? (hasPresentationData(snapshot.checks, snapshot.core.value?.headSha)
                    ? checksOf(snapshot).sort((a, b) => CHECK_STATE_ORDER[checkStateOf(a)] - CHECK_STATE_ORDER[checkStateOf(b)]) : [])
                  : (hasPresentationData(snapshot.reviewThreads, snapshot.core.value?.headSha) ? threadsOf(snapshot) : []);
            const fragment = (main ? snapshot.core : detailsId === 'checks' ? snapshot.checks : queue ? snapshot.mergeability : snapshot.reviewThreads) as FragmentState<unknown>;
            // A page stays where it is while the head stays, and starts over when the head moves or the list shrinks.
            const start = page.headSha === snapshot.core.value?.headSha && page.offset < items.length ? page.offset : 0;
            return { items, start, removal, fragment };
          };

          const details = (): ArtifactDetails => {
            const snapshot = resource.snapshot();
            const { items, start, removal, fragment } = listed(snapshot);
            const current = view();
            const main = detailsId === 'main';
            const queue = detailsId === 'mergeQueue';
            const total = items.length;
            const checks = detailsId === 'checks' ? items as PullRequestCheck[] : [];
            const completedWithoutFailure = checks.filter((check) => pullRequestCheckState(check) === 'passed').length;
            const description = detailsId === 'checks'
              ? 'Shows required and optional CI checks for the current pull request revision, ordered by running, failing, skipped, then passed.'
              : queue ? `Shows the checks that failed on ${removal?.mergeGroupSha?.slice(0, 7) ?? ''}, the commit that the merge queue tested this pull request in, combined with the base branch and the pull requests ahead of it. Some checks only run in the merge queue, so they are not among the pull request's own checks.`
                : 'Shows unresolved review comments from repository contributors with owner, member, or collaborator access, and from Copilot.';
            const queued = main && current.availability.kind !== 'authenticationRequired' ? queuedMergeability(snapshot) : undefined;
            const availability: ArtifactAvailability = current.availability.kind === 'authenticationRequired' ? current.availability
              : fragment.error !== undefined ? { kind: 'error', reason: fragment.error.message }
                : fragment.status === 'loading' || fragment.status === 'missing'
                  ? (fragment.value !== undefined ? { kind: 'stale', reason: 'Showing the last known state while refreshing.' } : { kind: 'loading' })
                  : current.availability;
            const text = main
              ? (queued ? queuePresentation(queued).description : removal ? removalPresentation(removal).description : undefined)
              : total > PAGE ? `${description}\nShowing ${start + 1}-${Math.min(start + PAGE, total)} of ${total}.` : description;
            const shown = items.slice(start, start + PAGE);
            return {
              availability,
              title: main ? snapshot.core.value?.title ?? `#${target.number}`
                : detailsId === 'checks' ? (checks.length ? `Checks (${completedWithoutFailure}/${checks.length})` : 'Checks')
                  : queue ? `Merge Queue (${total} failed)` : `Comments (${total})`,
              ...(text === undefined ? {} : { description: text }),
              links: [],
              completeness: start + PAGE < total ? 'partial' : 'complete',
              items: main ? []
                : queue || detailsId === 'checks' ? (shown as PullRequestCheck[]).map(checkItem)
                  : (shown as PullRequestReviewThread[]).map((thread): ArtifactDetailsItem => {
                    const comment = thread.comments.find((one) => isPullRequestFeedbackAuthor(one))!;
                    return {
                      id: thread.id, icon: REVIEW_THREAD_ICON,
                      label: comment.body.replace(/\s+/g, ' ').trim() || 'Review thread',
                      description: [comment.author, thread.path, thread.line].filter((value) => value !== undefined).join(' - '),
                      resource: comment.url ?? `${target.url}/files`,
                    };
                  }),
            };
          };

          const stop = resource.subscribe(() => { for (const listener of [...notify]) listener(); });
          let closed = false;
          return {
            details,
            subscribe: (listener) => { notify.add(listener); return () => { notify.delete(listener); }; },
            // Present only while there is more to load, as a model says.
            get loadMore() {
              const { items, start } = listed(resource.snapshot());
              if (start + PAGE >= items.length) return undefined;
              return async (): Promise<void> => {
                const now = listed(resource.snapshot());
                if (now.start + PAGE >= now.items.length) return;
                page = { headSha: resource.snapshot().core.value?.headSha, offset: now.start + PAGE };
                for (const listener of [...notify]) listener();
              };
            },
            dispose: () => {
              if (closed) return;
              closed = true;
              stop();
              notify.clear();
              leases--;
              if (leases === 0) hold.setInteractive(false);
            },
          };
        },
        dispose: () => {
          hold.release();
        },
      };
    },
  };
}
