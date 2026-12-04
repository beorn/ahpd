import { describe, expect, it, vi } from 'vitest';
import { WAIT_MS } from '../../../tools/wait.ts';
import { GitHubSsoRefusal } from '../src/repo/github.js';
import { createAuth, keyOf } from '../src/host/auth.js';
import { createPullRequestResources, DEFAULT_PULL_REQUEST_POLLING } from '../src/host/pullrequestresource.js';
import type { PullRequestChecks, PullRequestCore, PullRequestMergeability, PullRequests } from '../src/types/github.js';
import type { Owner } from '../src/types/usage.js';

const URL_ = 'https://github.com/Acme/Widgets/pull/7';
const policy = DEFAULT_PULL_REQUEST_POLLING;

const core = (over: Partial<PullRequestCore> = {}): PullRequestCore => ({
  url: URL_, number: 7, state: 'open', title: 't', headSha: 'aaa', baseRef: 'main', headRef: 'topic', draft: false, ...over,
});
const done = (over: Partial<PullRequestChecks> = {}): PullRequestChecks => ({
  checks: [{ id: '1', name: 'build', type: 'checkRun', status: 'COMPLETED', conclusion: 'SUCCESS', required: true }],
  requirednessComplete: true, requiredContexts: ['build'], expectedSuites: [], expectedSuitesComplete: true, ...over,
});
const merge = (over: Partial<PullRequestMergeability> = {}): PullRequestMergeability => ({
  mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', viewerCanMerge: true, allowedMergeMethods: ['SQUASH'],
  complete: true, mergeQueueRequired: false, ...over,
}) as PullRequestMergeability;

/** A clock and a timer a case moves by hand, so no case waits for real seconds. */
function manual() {
  let at = 0;
  let made = 0;
  const pending: { due: number; fire: () => void; live: boolean }[] = [];
  return {
    now: () => at,
    timer: (fire: () => void, ms: number) => {
      const one = { due: at + ms, fire, live: true };
      pending.push(one);
      made++;
      return { cancel: () => { one.live = false; } };
    },
    /** How many timers were ever set: a read that ended has set the next one. */
    scheduled: () => made,
    live: () => pending.filter((one) => one.live).length,
    /** Move the clock and fire what has come due, in order. */
    advance: (ms: number) => {
      const end = at + ms;
      for (;;) {
        const next = pending.filter((one) => one.live && one.due <= end).sort((a, b) => a.due - b.due)[0];
        if (next === undefined) break;
        next.live = false;
        at = Math.max(at, next.due);
        next.fire();
      }
      at = end;
    },
  };
}

interface Calls { core: number; reviewThreads: number; checks: number; mergeability: number; tokens: (string | undefined)[]; cwds: string[] }

function fake(script: Partial<{ core: () => PullRequestCore | undefined; reviewThreads: () => unknown; checks: () => PullRequestChecks; mergeability: () => PullRequestMergeability }> = {}) {
  const calls: Calls = { core: 0, reviewThreads: 0, checks: 0, mergeability: 0, tokens: [], cwds: [] };
  const port = {
    core: async (_u: string, token: string | undefined, cwd: string) => { calls.core++; calls.tokens.push(token); calls.cwds.push(cwd); return script.core ? script.core() : core(); },
    reviewThreads: async (_u: string, _c: PullRequestCore, token: string | undefined) => { calls.reviewThreads++; calls.tokens.push(token); return script.reviewThreads ? script.reviewThreads() : []; },
    checks: async (_u: string, _c: PullRequestCore, token: string | undefined) => { calls.checks++; calls.tokens.push(token); return script.checks ? script.checks() : done(); },
    mergeability: async (_u: string, _c: PullRequestCore, token: string | undefined) => { calls.mergeability++; calls.tokens.push(token); return script.mergeability ? script.mergeability() : merge(); },
  } as unknown as PullRequests;
  return { calls, port };
}

const settle = async (check: () => void) => { await vi.waitFor(check, { timeout: WAIT_MS }); };

function build(github: PullRequests, token: (owner: Owner | undefined) => string | undefined = () => 'tok') {
  const clock = manual();
  const resources = createPullRequestResources({ github, token, now: clock.now, timer: clock.timer, random: () => 0 });
  return { clock, resources };
}

describe('a pull request polls each fragment on its own timer', () => {
  it('two holders share one resource, and each fragment polls on its own', async () => {
    const { calls, port } = fake();
    const { clock, resources } = build(port);
    const a = resources.hold(URL_, { cwd: '/w', interactive: true })!;
    const b = resources.hold(URL_.toLowerCase(), { cwd: '/w' })!;
    await settle(() => expect(a.resource.snapshot().mergeability.status).toBe('ready'));
    expect(calls.core).toBe(1);
    expect(a.resource.snapshot().core.headSha).toBe('aaa');
    expect(b.resource.snapshot().checks.status).toBe('ready');
    // Visible: core and threads at 60 s, mergeability at 30 s, checks backstop at 300 s.
    clock.advance(policy.mergeabilityVisible);
    await settle(() => expect(calls.mergeability).toBe(2));
    expect(calls.core).toBe(1);
    expect(calls.checks).toBe(1);
    clock.advance(policy.coreVisible - policy.mergeabilityVisible);
    await settle(() => expect(calls.core).toBe(2));
    expect(calls.reviewThreads).toBe(2);
    expect(calls.checks).toBe(1);
    a.release(); b.release();
  });

  it('reads in the folder of the recording chat', async () => {
    const { calls, port } = fake();
    const { resources } = build(port);
    const hold = resources.hold(URL_, { cwd: '/chat/folder' })!;
    await settle(() => expect(hold.resource.snapshot().core.status).toBe('ready'));
    expect(calls.cwds).toEqual(['/chat/folder']);
  });

  it('a resource outlives its last holder by 120 s', async () => {
    const { calls, port } = fake();
    const { clock, resources } = build(port);
    const first = resources.hold(URL_, { cwd: '/w' })!;
    await settle(() => expect(first.resource.snapshot().core.status).toBe('ready'));
    first.release();
    clock.advance(policy.dormantGrace - 1);
    const again = resources.hold(URL_, { cwd: '/w' })!;
    expect(again.resource).toBe(first.resource);
    expect(calls.core).toBe(1);
    again.release();
    clock.advance(policy.dormantGrace);
    const fresh = resources.hold(URL_, { cwd: '/w' })!;
    expect(fresh.resource).not.toBe(first.resource);
    await settle(() => expect(calls.core).toBe(2));
  });

  it('keeps 50 dormant resources at most', async () => {
    const { port } = fake();
    const { resources } = build(port);
    const first = resources.hold('https://github.com/a/b/pull/1', { cwd: '/w' })!;
    first.release();
    for (let n = 2; n <= 52; n++) resources.hold(`https://github.com/a/b/pull/${n}`, { cwd: '/w' })!.release();
    expect(resources.hold('https://github.com/a/b/pull/1', { cwd: '/w' })!.resource).not.toBe(first.resource);
  });

  it('a failure backs off from 30 s to 300 s', async () => {
    let fail = true;
    const { calls, port } = fake({ core: () => { if (fail) throw new Error('boom'); return core(); } });
    const { clock, resources } = build(port);
    const hold = resources.hold(URL_, { cwd: '/w' })!;
    await settle(() => expect(hold.resource.snapshot().core.status).toBe('error'));
    expect(hold.resource.snapshot().core.error?.kind).toBe('failed');
    for (const wait of [30_000, 60_000, 120_000, 240_000, 300_000, 300_000]) {
      const before = calls.core;
      const set = clock.scheduled();
      clock.advance(wait - 1);
      expect(calls.core).toBe(before);
      clock.advance(1);
      await settle(() => expect(calls.core).toBe(before + 1));
      await settle(() => expect(clock.scheduled()).toBeGreaterThan(set));
    }
    fail = false;
    clock.advance(300_000);
    await settle(() => expect(hold.resource.snapshot().core.status).toBe('ready'));
  });

  it('refuses a threads result after the head moved', async () => {
    let head = 'aaa';
    let release: (() => void) | undefined;
    const { port } = fake({
      core: () => core({ headSha: head }),
      reviewThreads: () => new Promise((resolve) => { release = () => resolve([{ id: 'stale' }]); }),
    });
    const { clock, resources } = build(port);
    const hold = resources.hold(URL_, { cwd: '/w', interactive: true })!;
    await settle(() => expect(release).toBeDefined());
    head = 'bbb';
    clock.advance(policy.coreVisible);
    await settle(() => expect(hold.resource.snapshot().core.headSha).toBe('bbb'));
    release!();
    await settle(() => expect(hold.resource.snapshot().reviewThreads.value).toBeUndefined());
  });

  it('a closed or merged pull request stops polling', async () => {
    const { calls, port } = fake({ core: () => core({ state: 'merged' }) });
    const { clock, resources } = build(port);
    const hold = resources.hold(URL_, { cwd: '/w', interactive: true })!;
    await settle(() => expect(hold.resource.snapshot().core.value?.state).toBe('merged'));
    await settle(() => expect(clock.live()).toBe(0));
    const before = { ...calls };
    clock.advance(10 * policy.checksBackstop);
    expect(calls.core).toBe(before.core);
    expect(calls.checks).toBe(before.checks);
    expect(calls.mergeability).toBe(before.mergeability);
  });

  it('a missing required check polls checks every 15 s', async () => {
    const { calls, port } = fake({ checks: () => done({ checks: [], requiredContexts: ['build'] }) });
    const { clock, resources } = build(port);
    const hold = resources.hold(URL_, { cwd: '/w', interactive: true })!;
    await settle(() => expect(hold.resource.snapshot().checks.status).toBe('ready'));
    const set = clock.scheduled();
    clock.advance(policy.checksPendingVisible);
    await settle(() => expect(calls.checks).toBe(2));
    await settle(() => expect(clock.scheduled()).toBeGreaterThan(set));
    clock.advance(policy.checksPendingVisible);
    await settle(() => expect(calls.checks).toBe(3));
  });

  it('a finished set of checks is read only as a backstop', async () => {
    const { calls, port } = fake();
    const { clock, resources } = build(port);
    const hold = resources.hold(URL_, { cwd: '/w', interactive: true })!;
    await settle(() => expect(hold.resource.snapshot().checks.status).toBe('ready'));
    clock.advance(policy.checksBackstop - 1);
    expect(calls.checks).toBe(1);
    clock.advance(1);
    await settle(() => expect(calls.checks).toBe(2));
  });

  it('a queued pull request polls every 15 s and reads core when it leaves', async () => {
    let queued = true;
    const { calls, port } = fake({
      mergeability: () => merge(queued ? { mergeQueueEntry: { id: 'q', position: 1, state: 'QUEUED' } as never } : {}),
    });
    const { clock, resources } = build(port);
    const hold = resources.hold(URL_, { cwd: '/w', interactive: true })!;
    await settle(() => expect(hold.resource.snapshot().mergeability.status).toBe('ready'));
    clock.advance(policy.mergeQueueVisible);
    await settle(() => expect(calls.mergeability).toBe(2));
    await settle(() => expect(calls.core).toBe(2));
    queued = false;
    clock.advance(policy.mergeQueueVisible);
    await settle(() => expect(calls.mergeability).toBe(3));
    // Leaving the queue reads the core at once, without waiting for its own timer.
    await settle(() => expect(calls.core).toBe(3));
  });

  it('a background holder polls slower, and looking speeds it up', async () => {
    const { calls, port } = fake();
    const { clock, resources } = build(port);
    const hold = resources.hold(URL_, { cwd: '/w' })!;
    await settle(() => expect(hold.resource.snapshot().mergeability.status).toBe('ready'));
    clock.advance(policy.mergeabilityVisible);
    expect(calls.mergeability).toBe(1);
    hold.setInteractive(true);
    clock.advance(policy.mergeabilityVisible);
    await settle(() => expect(calls.mergeability).toBe(2));
  });

  it('marks a fragment an sso refusal, and a new token retries only the refused ones', async () => {
    let refuse = true;
    const { calls, port } = fake({
      reviewThreads: () => { if (refuse) throw new GitHubSsoRefusal('acme', 'https://github.com/orgs/acme/sso'); return []; },
    });
    const { clock, resources } = build(port);
    const hold = resources.hold(URL_, { cwd: '/w', interactive: true })!;
    await settle(() => expect(hold.resource.snapshot().reviewThreads.status).toBe('error'));
    const error = hold.resource.snapshot().reviewThreads.error!;
    expect(error.kind).toBe('sso');
    expect(error.ssoPage).toBe('https://github.com/orgs/acme/sso');
    expect(hold.resource.snapshot().checks.status).toBe('ready');
    // A refusal waits for a token, not for a clock.
    const threads = calls.reviewThreads;
    clock.advance(policy.failureMaximum * 3 - policy.checksBackstop);
    expect(calls.reviewThreads).toBe(threads);
    const others = { core: calls.core, checks: calls.checks, mergeability: calls.mergeability };
    refuse = false;
    resources.tokenLent();
    await settle(() => expect(hold.resource.snapshot().reviewThreads.status).toBe('ready'));
    expect(calls.core).toBe(others.core);
    expect(calls.checks).toBe(others.checks);
    expect(calls.mergeability).toBe(others.mergeability);
  });

  it('a missing credential is an error that waits for a token', async () => {
    let lent: string | undefined;
    const github = {
      core: async (_u: string, token: string | undefined) => (token === undefined ? undefined : core()),
    } as unknown as PullRequests;
    const { resources } = build(github, () => lent);
    const hold = resources.hold(URL_, { cwd: '/w' })!;
    await settle(() => expect(hold.resource.snapshot().core.error?.kind).toBe('credential'));
    lent = 'tok';
    resources.tokenLent();
    await settle(() => expect(hold.resource.snapshot().core.status).toBe('ready'));
  });

  it('adds up to 5 s of jitter to a timer', async () => {
    const { calls, port } = fake();
    const clock = manual();
    const resources = createPullRequestResources({ github: port, token: () => 't', now: clock.now, timer: clock.timer, random: () => 0.999 });
    const hold = resources.hold(URL_, { cwd: '/w', interactive: true })!;
    await settle(() => expect(hold.resource.snapshot().mergeability.status).toBe('ready'));
    clock.advance(policy.mergeabilityVisible);
    expect(calls.mergeability).toBe(1);
    clock.advance(policy.jitter);
    await settle(() => expect(calls.mergeability).toBe(2));
  });
});

describe('the read uses the chosen token', () => {
  it('reads each person with their own token, and never lends one to another', async () => {
    const tokens: Record<string, string> = { 'user:ana': 'ana-token', 'user:bob': 'bob-token' };
    const { calls, port } = fake();
    const { resources } = build(port, (owner) => (owner === undefined ? undefined : tokens[owner]));
    const ana = resources.hold(URL_, { owner: 'user:ana', cwd: '/w' })!;
    const bob = resources.hold(URL_, { owner: 'user:bob', cwd: '/w' })!;
    expect(ana.resource).not.toBe(bob.resource);
    await settle(() => expect(ana.resource.snapshot().mergeability.status).toBe('ready'));
    await settle(() => expect(bob.resource.snapshot().mergeability.status).toBe('ready'));
    expect(new Set(calls.tokens)).toEqual(new Set(['ana-token', 'bob-token']));
    expect(calls.core).toBe(2);
  });

  it('picks the token of a connection of the owner, on a host with a users file', () => {
    const resource = 'https://api.github.com';
    const lent = (token: string) => ({
      tokens: new Map([[keyOf(resource, []), { resource, scopes: [], token }]]),
    });
    const ana = lent('ana-token');
    const bob = lent('bob-token');
    const ownerOf = new Map<object, Owner>([[ana, 'user:ana'], [bob, 'user:bob']]);
    const ctx = {
      options: { users: { resource: { resource: 'ahpd://users' } } },
      agents: new Map(), sessions: new Map(), connections: new Set([bob, ana]),
      ownerFor: (connection: object) => ownerOf.get(connection),
    };
    const auth = createAuth(ctx as never);
    expect(auth.getAuthTokenFor('user:ana', resource)).toBe('ana-token');
    expect(auth.getAuthTokenFor('user:bob', resource)).toBe('bob-token');
    expect(auth.getAuthTokenFor('user:cat', resource)).toBeUndefined();
  });

  it('with no users file, any lent token is the session owner token', () => {
    const resource = 'https://api.github.com';
    const only = { tokens: new Map([[keyOf(resource, []), { resource, scopes: [], token: 'any' }]]) };
    const ctx = {
      options: {}, agents: new Map(), sessions: new Map(), connections: new Set([only]),
      ownerFor: () => undefined,
    };
    expect(createAuth(ctx as never).getAuthTokenFor(undefined, resource)).toBe('any');
  });
});
