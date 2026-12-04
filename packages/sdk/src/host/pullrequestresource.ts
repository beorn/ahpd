import { GitHubSsoRefusal } from '../repo/github.js';
import { classifyChecks } from '../repo/requiredchecks.js';
import type { PullRequestChecks, PullRequestCore, PullRequestMergeability, PullRequestReviewThread, PullRequests } from '../types/github.js';
import type { Owner } from '../types/usage.js';

/**
 * A pull request, read by fragment on timers of their own.
 *
 * VS Code's `PullRequestResourceService`: one resource per pull request,
 * shared by whoever holds it, each fragment with a state and a timer of its
 * own, and a resource that outlives its last holder for a short while.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestResourceService.ts#L82-L99
 *
 * One departure: VS Code serves one person, so its key is the pull request
 * alone. This host serves many, and a resource reads with a token of the
 * person who holds it, so the person is part of the key. Two people on one
 * pull request are two resources, and neither reads with the other's token.
 */

/** How often each fragment is read, in milliseconds. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestResourceService.ts#L82-L99
export interface PullRequestPollingPolicy {
  dormantGrace: number;
  maximumDormantEntries: number;
  coreVisible: number;
  coreBackground: number;
  conversationVisible: number;
  conversationBackground: number;
  checksPendingVisible: number;
  checksPendingBackground: number;
  checksBackstop: number;
  mergeabilityVisible: number;
  mergeabilityBackground: number;
  mergeQueueVisible: number;
  mergeQueueBackground: number;
  /** The first wait after a failed read, doubled for each failure after it. */
  failureBase: number;
  failureMaximum: number;
  /** The most random milliseconds added to any wait. */
  jitter: number;
}

export const DEFAULT_PULL_REQUEST_POLLING: PullRequestPollingPolicy = {
  dormantGrace: 120_000,
  maximumDormantEntries: 50,
  coreVisible: 60_000,
  coreBackground: 300_000,
  conversationVisible: 60_000,
  conversationBackground: 300_000,
  checksPendingVisible: 15_000,
  checksPendingBackground: 60_000,
  checksBackstop: 300_000,
  mergeabilityVisible: 30_000,
  mergeabilityBackground: 120_000,
  mergeQueueVisible: 15_000,
  mergeQueueBackground: 60_000,
  failureBase: 30_000,
  failureMaximum: 300_000,
  jitter: 5_000,
};

export type PullRequestFragmentName = 'core' | 'reviewThreads' | 'checks' | 'mergeability';

const FRAGMENTS: readonly PullRequestFragmentName[] = ['core', 'reviewThreads', 'checks', 'mergeability'];

/** Why a fragment holds no value, when it does not. */
export interface PullRequestFragmentError {
  /** `sso`: GitHub asked for single sign-on. `credential`: nobody lent a token and `gh` had none. `missing`: GitHub has nothing there. `failed`: a read failed and is retried. */
  kind: 'sso' | 'credential' | 'missing' | 'failed';
  message: string;
  /** The page that authorizes the token, for `sso`. */
  ssoPage?: string;
  organization?: string;
}

/** One fragment, what was read and how it stands. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/githubPullRequestService.ts#L64-L72
export interface FragmentState<T> {
  value?: T;
  status: 'missing' | 'loading' | 'ready' | 'error';
  /** False where the value is partial: a REST fallback, or no merge queue knowledge. */
  complete: boolean;
  observedAt?: number;
  /** The head the value was read at. */
  headSha?: string;
  error?: PullRequestFragmentError;
}

export interface PullRequestSnapshot {
  url: string;
  /** Raised each time any fragment changes. */
  generation: number;
  core: FragmentState<PullRequestCore>;
  reviewThreads: FragmentState<PullRequestReviewThread[]>;
  checks: FragmentState<PullRequestChecks>;
  mergeability: FragmentState<PullRequestMergeability>;
}

/** Who holds a resource, and what the read is aimed at. */
export interface PullRequestHolder {
  /** Whose token the read uses. Absent on a host with no users file. */
  owner?: Owner | undefined;
  /** A folder in the repository, for a port that asks `gh`. */
  cwd: string;
  /** Whether someone is looking at the details now. */
  interactive?: boolean;
}

export interface PullRequestResource {
  snapshot(): PullRequestSnapshot;
  /** Told after any fragment changes; returns what stops it. */
  subscribe(listener: () => void): () => void;
  /** Read some fragments now, or all. Resolves when the reads end. */
  refresh(fragments?: readonly PullRequestFragmentName[]): Promise<void>;
}

export interface PullRequestHold {
  readonly resource: PullRequestResource;
  setInteractive(interactive: boolean): void;
  release(): void;
}

export interface PullRequestResources {
  /** Hold the resource of one pull request page, or nothing where the url is not one. */
  hold(url: string, holder: PullRequestHolder): PullRequestHold | undefined;
  /** A client lent a token: read again the fragments that were refused. */
  tokenLent(): void;
  /** Stop every timer and forget every resource. */
  dispose(): void;
}

export interface PullRequestResourcesOptions {
  github: PullRequests;
  /** The token of the person `owner` names, for GitHub; nothing where none was lent. */
  token(owner: Owner | undefined): string | undefined;
  now?: (() => number) | undefined;
  timer?: ((fire: () => void, ms: number) => { cancel(): void }) | undefined;
  /** In [0, 1), for the jitter. */
  random?: (() => number) | undefined;
  policy?: Partial<PullRequestPollingPolicy> | undefined;
  log?: { warn(message: string): void } | undefined;
}

/** The pull request a page names, with its host, owner and repository in lower case. */
export function pullRequestKeyOf(url: string): { apiHost: string; owner: string; repo: string; number: number } | undefined {
  const found = /^https:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/.exec(url);
  if (found === null) return undefined;
  return { apiHost: found[1]!.toLowerCase(), owner: found[2]!.toLowerCase(), repo: found[3]!.toLowerCase(), number: Number(found[4]) };
}

const emptyState = <T>(): FragmentState<T> => ({ status: 'missing', complete: false });

interface Entry {
  key: string;
  url: string;
  owner: Owner | undefined;
  cwd: string;
  holders: Set<Holding>;
  state: { [K in PullRequestFragmentName]: FragmentState<never> | FragmentState<unknown> };
  generation: number;
  listeners: Set<() => void>;
  timers: Map<PullRequestFragmentName, { cancel(): void }>;
  failures: Map<PullRequestFragmentName, number>;
  running: Map<PullRequestFragmentName, Promise<void>>;
  /** Whether a fragment must be read again as soon as the running read ends. */
  again: Set<PullRequestFragmentName>;
  dormant?: { cancel(): void };
  handle?: PullRequestResource;
  /** Bumped when the entry is dropped, so a read that ends late commits nothing. */
  epoch: number;
}

interface Holding {
  interactive: boolean;
}

export function createPullRequestResources(options: PullRequestResourcesOptions): PullRequestResources {
  const policy: PullRequestPollingPolicy = { ...DEFAULT_PULL_REQUEST_POLLING, ...options.policy };
  const now = options.now ?? Date.now;
  const timer = options.timer ?? ((fire, ms) => {
    const handle = setTimeout(fire, ms);
    handle.unref?.();
    return { cancel: () => clearTimeout(handle) };
  });
  const random = options.random ?? Math.random;
  const entries = new Map<string, Entry>();
  /** The entries with no holder, oldest first. */
  const dormant = new Map<string, Entry>();

  const jittered = (ms: number): number => ms + Math.floor(random() * policy.jitter);

  const visible = (entry: Entry): boolean => [...entry.holders].some((one) => one.interactive);
  const stateOf = <T>(entry: Entry, fragment: PullRequestFragmentName): FragmentState<T> => entry.state[fragment] as FragmentState<T>;
  const coreOf = (entry: Entry): PullRequestCore | undefined => stateOf<PullRequestCore>(entry, 'core').value;
  const ended = (entry: Entry): boolean => {
    const core = coreOf(entry);
    return core !== undefined && core.state !== 'open';
  };
  const queued = (entry: Entry): boolean => stateOf<PullRequestMergeability>(entry, 'mergeability').value?.mergeQueueEntry !== undefined;

  const snapshotOf = (entry: Entry): PullRequestSnapshot => ({
    url: entry.url,
    generation: entry.generation,
    core: entry.state.core as FragmentState<PullRequestCore>,
    reviewThreads: entry.state.reviewThreads as FragmentState<PullRequestReviewThread[]>,
    checks: entry.state.checks as FragmentState<PullRequestChecks>,
    mergeability: entry.state.mergeability as FragmentState<PullRequestMergeability>,
  });

  const changed = (entry: Entry): void => {
    entry.generation++;
    for (const listener of [...entry.listeners]) listener();
  };

  const stopTimers = (entry: Entry): void => {
    for (const handle of entry.timers.values()) handle.cancel();
    entry.timers.clear();
  };

  /** How long until a fragment is read again, or nothing where it is not. */
  const delayOf = (entry: Entry, fragment: PullRequestFragmentName): number | undefined => {
    if (ended(entry)) return undefined;
    const look = visible(entry);
    const failures = entry.failures.get(fragment) ?? 0;
    if (failures > 0) return Math.min(policy.failureBase * 2 ** (failures - 1), policy.failureMaximum);
    switch (fragment) {
      case 'core':
        return queued(entry)
          ? (look ? policy.mergeQueueVisible : policy.mergeQueueBackground)
          : (look ? policy.coreVisible : policy.coreBackground);
      case 'reviewThreads':
        return look ? policy.conversationVisible : policy.conversationBackground;
      case 'checks': {
        const checks = stateOf<PullRequestChecks>(entry, 'checks').value;
        const classified = checks === undefined ? undefined : classifyChecks(checks);
        // A check still running, or a required one not yet reported, is polled fast; anything else only as a backstop.
        const pending = classified === undefined || classified.kind === 'indeterminate' || classified.pending || classified.missing.length > 0;
        return pending ? (look ? policy.checksPendingVisible : policy.checksPendingBackground) : policy.checksBackstop;
      }
      case 'mergeability':
        return queued(entry)
          ? (look ? policy.mergeQueueVisible : policy.mergeQueueBackground)
          : (look ? policy.mergeabilityVisible : policy.mergeabilityBackground);
    }
  };

  const schedule = (entry: Entry, fragment: PullRequestFragmentName): void => {
    entry.timers.get(fragment)?.cancel();
    entry.timers.delete(fragment);
    if (entry.holders.size === 0) return;
    const delay = delayOf(entry, fragment);
    if (delay === undefined) return;
    // A refused fragment waits for a token, not for a clock.
    const error = stateOf<unknown>(entry, fragment).error;
    if (error !== undefined && (error.kind === 'sso' || error.kind === 'credential')) return;
    const epoch = entry.epoch;
    entry.timers.set(fragment, timer(() => {
      if (entry.epoch !== epoch) return;
      entry.timers.delete(fragment);
      void read(entry, fragment);
    }, jittered(delay)));
  };

  const invalidateHead = (entry: Entry): void => {
    for (const fragment of ['reviewThreads', 'checks', 'mergeability'] as const) {
      const held = stateOf<unknown>(entry, fragment);
      if (held.value !== undefined) entry.state[fragment] = { ...held, complete: false };
      void read(entry, fragment);
    }
  };

  /** Run one fragment's read against the core it is for. */
  const fetch = async (entry: Entry, fragment: PullRequestFragmentName, token: string | undefined, core: PullRequestCore | undefined): Promise<unknown> => {
    const github = options.github;
    if (fragment === 'core') return github.core?.(entry.url, token, entry.cwd);
    if (core === undefined) return undefined;
    switch (fragment) {
      case 'reviewThreads': return github.reviewThreads?.(entry.url, core, token, entry.cwd);
      case 'checks': return github.checks?.(entry.url, core, token, entry.cwd);
      case 'mergeability': return github.mergeability?.(entry.url, core, token, entry.cwd);
    }
  };

  const read = (entry: Entry, fragment: PullRequestFragmentName): Promise<void> => {
    const running = entry.running.get(fragment);
    if (running !== undefined) {
      entry.again.add(fragment);
      return running;
    }
    const work = (async () => {
      const epoch = entry.epoch;
      const before = stateOf<unknown>(entry, fragment);
      // Nothing but the core can be read before the core is; its first value reads the rest.
      if (fragment !== 'core' && coreOf(entry) === undefined) return;
      const core = coreOf(entry);
      const token = options.token(entry.owner);
      entry.state[fragment] = { ...before, status: before.value === undefined ? 'loading' : before.status } as FragmentState<never>;
      let value: unknown;
      let error: PullRequestFragmentError | undefined;
      try {
        value = await fetch(entry, fragment, token, core);
        if (value === undefined) {
          error = token === undefined
            ? { kind: 'credential', message: 'No GitHub token was lent for this pull request, and gh has none.' }
            : { kind: 'missing', message: `GitHub has no ${fragment} for ${entry.url}.` };
        }
      }
      catch (caught) {
        error = caught instanceof GitHubSsoRefusal
          ? { kind: 'sso', message: caught.message, ssoPage: caught.ssoPage, organization: caught.organization }
          : { kind: 'failed', message: caught instanceof Error ? caught.message : String(caught) };
        if (error.kind === 'failed') options.log?.warn(`[PullRequestResource] ${entry.url} ${fragment}: ${error.message}`);
      }
      if (entry.epoch !== epoch) return;
      if (error !== undefined) {
        const held = stateOf<unknown>(entry, fragment);
        // A failed fragment keeps the last value it had, marked incomplete.
        entry.state[fragment] = { ...(held.value !== undefined ? { value: held.value } : {}), status: 'error', complete: false, error, ...(held.headSha !== undefined ? { headSha: held.headSha } : {}) } as FragmentState<never>;
        if (error.kind === 'failed') entry.failures.set(fragment, (entry.failures.get(fragment) ?? 0) + 1);
        else entry.failures.delete(fragment);
        changed(entry);
        return;
      }
      entry.failures.delete(fragment);
      // A result for a head that is not the current one is not committed: it belongs to a pull request that has moved on.
      const current = coreOf(entry);
      if (fragment !== 'core' && core !== undefined && current !== undefined && current.headSha !== core.headSha) {
        entry.again.add(fragment);
        return;
      }
      if (fragment === 'core') {
        const next = value as PullRequestCore;
        const moved = core !== undefined && next.headSha !== core.headSha;
        entry.state.core = { value: next, status: 'ready', complete: true, observedAt: now(), headSha: next.headSha };
        if (moved) invalidateHead(entry);
        // The first core read lets the rest of the pull request be read, and a core that failed before reads it now.
        else if (core === undefined) for (const other of FRAGMENTS) if (other !== 'core') void read(entry, other);
      }
      else {
        const wasQueued = queued(entry);
        const complete = fragment === 'mergeability' ? (value as PullRequestMergeability).complete !== false : true;
        entry.state[fragment] = { value, status: 'ready', complete, observedAt: now(), ...(core !== undefined ? { headSha: core.headSha } : {}) } as FragmentState<never>;
        // Leaving the queue changes the pull request itself, which may now be merged.
        if (fragment === 'mergeability' && wasQueued && !queued(entry)) void read(entry, 'core');
      }
      changed(entry);
    })().finally(() => {
      entry.running.delete(fragment);
      if (entry.again.delete(fragment) && entry.holders.size > 0 && !ended(entry)) {
        void read(entry, fragment);
        return;
      }
      if (ended(entry)) { stopTimers(entry); return; }
      // Nothing but the core is read, or waited for, before the core has a value.
      if (fragment !== 'core' && coreOf(entry) === undefined) return;
      schedule(entry, fragment);
      // The checks' pace follows the core, and the core's the queue; each is reread when the other changes.
      if (fragment === 'mergeability') schedule(entry, 'core');
    });
    entry.running.set(fragment, work);
    return work;
  };

  const start = (entry: Entry): void => {
    void read(entry, 'core');
  };

  const drop = (entry: Entry): void => {
    entry.epoch++;
    stopTimers(entry);
    entry.dormant?.cancel();
    entry.listeners.clear();
    entries.delete(entry.key);
    dormant.delete(entry.key);
  };

  const makeDormant = (entry: Entry): void => {
    stopTimers(entry);
    dormant.set(entry.key, entry);
    entry.dormant = timer(() => { if (dormant.get(entry.key) === entry) drop(entry); }, policy.dormantGrace);
    while (dormant.size > policy.maximumDormantEntries) {
      const oldest = dormant.values().next().value;
      if (oldest === undefined) break;
      drop(oldest);
    }
  };

  const resourceOf = (entry: Entry): PullRequestResource => entry.handle ??= ({
    snapshot: () => snapshotOf(entry),
    subscribe: (listener) => { entry.listeners.add(listener); return () => { entry.listeners.delete(listener); }; },
    refresh: async (fragments = FRAGMENTS) => {
      await Promise.all(fragments.map((fragment) => read(entry, fragment)));
    },
  });

  return {
    hold: (url, holder) => {
      const parts = pullRequestKeyOf(url);
      if (parts === undefined) return undefined;
      const key = JSON.stringify([parts.apiHost, parts.owner, parts.repo, parts.number, holder.owner ?? null]);
      let entry = entries.get(key);
      const revived = entry !== undefined && entry.holders.size === 0;
      if (entry === undefined) {
        entry = {
          key, url, owner: holder.owner, cwd: holder.cwd, holders: new Set(),
          state: { core: emptyState(), reviewThreads: emptyState(), checks: emptyState(), mergeability: emptyState() },
          generation: 0, listeners: new Set(), timers: new Map(), failures: new Map(), running: new Map(), again: new Set(), epoch: 0,
        };
        entries.set(key, entry);
      }
      else if (revived) {
        entry.dormant?.cancel();
        delete entry.dormant;
        dormant.delete(key);
      }
      const holding: Holding = { interactive: holder.interactive === true };
      entry.holders.add(holding);
      const held = entry;
      if (held.holders.size === 1) {
        // The first holder of a fresh entry reads everything; of a dormant one, whatever has gone stale.
        if (revived) for (const fragment of FRAGMENTS) schedule(held, fragment);
        else start(held);
      }
      let released = false;
      return {
        resource: resourceOf(held),
        setInteractive: (interactive) => {
          holding.interactive = interactive;
          for (const fragment of FRAGMENTS) if (held.timers.has(fragment)) schedule(held, fragment);
        },
        release: () => {
          if (released) return;
          released = true;
          held.holders.delete(holding);
          if (held.holders.size === 0 && entries.get(key) === held) makeDormant(held);
        },
      };
    },
    tokenLent: () => {
      for (const entry of entries.values()) {
        if (entry.holders.size === 0) continue;
        for (const fragment of FRAGMENTS) {
          const error = stateOf<unknown>(entry, fragment).error;
          if (error !== undefined && (error.kind === 'sso' || error.kind === 'credential')) void read(entry, fragment);
        }
      }
    },
    dispose: () => { for (const entry of [...entries.values()]) drop(entry); },
  };
}
