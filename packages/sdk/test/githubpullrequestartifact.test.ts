import { describe, expect, it } from 'vitest';
import { githubPullRequestIntegration, parseGitHubPullRequestArtifact } from '../src/host/githubpullrequestartifact.js';
import type { FragmentState, PullRequestResources, PullRequestSnapshot } from '../src/host/pullrequestresource.js';
import type { PullRequestCheck, PullRequestChecks, PullRequestMergeability, PullRequestReviewThread } from '../src/types/github.js';
import type { ArtifactRecord } from '../src/types/artifactintegrations.js';

const URL_ = 'https://github.com/octo/widgets/pull/42';
const RESOURCE = { resource: 'https://api.github.com', authorization_servers: ['https://github.com/login/oauth'], scopes_supported: ['repo'] };
const RECORD: ArtifactRecord = { id: 'a1', label: 'PR', resource: URL_, isArtifact: true };

const ready = <T>(value: T, headSha = 'h1'): FragmentState<T> => ({ value, status: 'ready', complete: true, observedAt: 1, headSha });
const check = (index: number, over: { [K in keyof PullRequestCheck]?: PullRequestCheck[K] | undefined } = {}): PullRequestCheck => {
  const one = { id: String(index), name: `Check ${index}`, type: 'checkRun', status: 'COMPLETED', conclusion: 'SUCCESS', required: true, ...over };
  if (one.conclusion === undefined) delete (one as { conclusion?: string }).conclusion;
  return one as PullRequestCheck;
};
const checksOf = (checks: PullRequestCheck[]): PullRequestChecks => ({
  checks, requirednessComplete: true, requiredContexts: checks.filter((one) => one.required).map((one) => one.name), expectedSuites: [], expectedSuitesComplete: true,
});
const thread = (id: string, over: Partial<PullRequestReviewThread> = {}): PullRequestReviewThread => ({
  id, isResolved: false, path: 'a.ts', line: 3,
  comments: [{ author: 'maint', authorAssociation: 'OWNER', body: 'Please fix', url: `https://github.com/octo/widgets/pull/42#c${id}` }], ...over,
});
const merge = (over: Partial<PullRequestMergeability> = {}): PullRequestMergeability =>
  ({ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', viewerCanMerge: true, allowedMergeMethods: ['SQUASH'], complete: true, ...over });

const base = (): PullRequestSnapshot => ({
  url: URL_, generation: 0,
  core: ready({ url: URL_, number: 42, state: 'open', title: 'Example change', headSha: 'h1', baseRef: 'main', headRef: 'topic', draft: false }),
  reviewThreads: ready<PullRequestReviewThread[]>([]),
  checks: ready(checksOf([check(1), check(2)])),
  mergeability: ready(merge()),
});

function fixture(first: PullRequestSnapshot = base(), clientOf = true) {
  let snapshot = first;
  const listeners = new Set<() => void>();
  const state = { interactive: false, released: 0, holds: [] as unknown[] };
  const resources = {
    hold: (url: string, holder: unknown) => {
      state.holds.push([url, holder]);
      return {
        resource: { snapshot: () => snapshot, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, refresh: async () => undefined },
        setInteractive: (value: boolean) => { state.interactive = value; },
        release: () => { state.released++; },
      };
    },
    tokenLent: () => undefined, dispose: () => undefined,
  } as unknown as PullRequestResources;
  const integration = githubPullRequestIntegration({ resources, resource: RESOURCE, ownerOf: () => 'user:ana', cwdOf: () => '/chat/folder', clientOf: () => clientOf });
  const match = integration.match(RECORD)!;
  const binding = integration.bind(match, RECORD, { session: 'ahpd:/s' });
  return {
    integration, binding, state,
    set: (next: PullRequestSnapshot) => { snapshot = next; for (const listener of [...listeners]) listener(); },
    view: () => binding.view(),
    section: (id: string) => binding.view().sections.find((one) => one.id === id),
    open: (id: string) => binding.details(id)!,
  };
}

describe('the github.pullRequest integration', () => {
  it('only a recorded pull request artifact on the port\'s host matches', () => {
    const { integration } = fixture();
    const hit = (over: Partial<ArtifactRecord>) => integration.match({ ...RECORD, ...over });
    expect(hit({})).toEqual({ key: JSON.stringify(['github.com', 'octo', 'widgets', 42]), credentialScope: JSON.stringify(['github.com']) });
    for (const suffix of ['/files', '/checks', '/commits', '/', '?x=1#y']) expect(hit({ resource: URL_ + suffix })?.key).toBe(hit({})?.key);
    expect(hit({ resource: 'https://github.com/Octo/Widgets/pull/42' })?.key).toBe(hit({})?.key);
    expect(hit({ isArtifact: false })).toBeUndefined();
    delete (RECORD as { isArtifact?: boolean }).isArtifact;
    expect(integration.match(RECORD)).toBeUndefined();
    RECORD.isArtifact = true;
    for (const resource of [
      'https://github.com/octo/widgets/issues/42', 'https://github.com/octo/widgets/pull/x', 'https://github.com/octo/widgets/pull/0',
      'https://github.com/octo/widgets/pull/42/reviews', 'https://example.com/octo/widgets/pull/42', 'https://tenant.ghe.com/octo/widgets/pull/42', 'file:///x', 'not a url',
    ]) expect(hit({ resource })).toBeUndefined();
    expect(parseGitHubPullRequestArtifact('http://github.com/o/r/pull/1/files')?.url).toBe('https://github.com/o/r/pull/1');
  });

  it('holds the resource of the session owner while the binding lives, and looks while details are open', () => {
    const f = fixture();
    expect(f.state.holds).toEqual([[URL_, { owner: 'user:ana', cwd: '/chat/folder', interactive: false }]]);
    const one = f.open('main');
    const two = f.open('checks');
    expect(f.state.interactive).toBe(true);
    one.dispose();
    expect(f.state.interactive).toBe(true);
    two.dispose();
    expect(f.state.interactive).toBe(false);
    f.binding.dispose();
    expect(f.state.released).toBe(1);
  });

  it('builds the main part with the number, state icon and title', () => {
    const f = fixture();
    expect(f.view().main).toEqual({ label: '#42', icon: { id: 'git-pull-request', colorId: 'charts.green' }, detailsId: 'main', description: 'Open pull request: Example change' });
    expect(f.view().groupId).toBe('github.pullRequest');
    expect(f.view().availability).toEqual({ kind: 'available', observedAt: 1 });
  });

  it('details show the title without the body', () => {
    const f = fixture();
    const details = f.open('main').details();
    expect(details.title).toBe('Example change');
    expect(details.description).toBeUndefined();
    expect(details.items).toEqual([]);
    expect(details.completeness).toBe('complete');
  });

  it('an empty checks summary hides while the lists stay', () => {
    const f = fixture();
    f.set({ ...base(), checks: ready(checksOf([])) });
    expect(f.section('checks')).toBeUndefined();
    expect(f.view().lists?.map((list) => list.id)).toEqual(['checks', 'comments']);
    expect(f.open('checks').details().items).toEqual([]);
    expect(f.open('checks').details().title).toBe('Checks');
  });

  it('conflicts show apart from checks', () => {
    const f = fixture();
    f.set({ ...base(), mergeability: ready(merge({ mergeable: 'CONFLICTING' })) });
    expect(f.section('conflicts')).toMatchObject({ label: 'Conflicts', description: 'This pull request has merge conflicts.', detailsId: 'main' });
    expect(f.section('checks')?.label).toBe('2/2');
    expect(f.view().group?.priority).toBe(6);
  });

  for (const fragment of ['core', 'reviewThreads', 'checks', 'mergeability'] as const) {
    it(`single sign-on links its page and asks no client to sign in (${fragment})`, () => {
      const f = fixture();
      const refused = {
        ...base(),
        [fragment]: { status: 'error', complete: false, error: { kind: 'sso', message: 'x', ssoPage: 'https://github.com/orgs/octo/sso?authorization_request=e' } },
      } as PullRequestSnapshot;
      f.set(refused);
      const message = "Authorize your GitHub account for octo's single sign-on to see the state of this pull request.";
      const details = f.open('main');
      expect(f.view().availability).toEqual({ kind: 'authenticationRequired', reason: message, authorizationUrl: 'https://github.com/orgs/octo/sso?authorization_request=e' });
      expect(details.details().availability).toMatchObject({ kind: 'authenticationRequired', reason: message });
      expect(f.view().sections).toEqual([]);
      expect(f.view().stateActions).toEqual([]);
      expect(f.view().automationAvailability).toEqual([]);
      // A read that is under way keeps the refusal until it succeeds.
      f.set({ ...refused, [fragment]: { ...refused[fragment], status: 'loading' } } as PullRequestSnapshot);
      expect(f.view().availability.kind).toBe('authenticationRequired');
      f.set(base());
      expect(f.view().availability.kind).toBe('available');
    });
  }

  it('a missing credential offers sign-in, and authenticate names the resource', () => {
    const f = fixture();
    f.set({ ...base(), core: { status: 'error', complete: false, error: { kind: 'credential', message: 'none' } } });
    expect(f.view().availability).toEqual({ kind: 'authenticationRequired', reason: 'Sign in to GitHub to see the state of this pull request.' });
    expect(f.binding.authenticate?.()).toEqual({ resource: 'https://api.github.com', authorizationServers: ['https://github.com/login/oauth'], scopes: ['repo'] });
    f.set(base());
    expect(f.view().availability.kind).toBe('available');
    expect(() => f.binding.authenticate?.()).toThrow('Sign-in is not available for this artifact.');
  });

  it('a session with no token and no gh asks to resume or reconnect', () => {
    const f = fixture(base(), false);
    f.set({ ...base(), core: { status: 'error', complete: false, error: { kind: 'credential', message: 'none' } } });
    expect(f.view().availability).toEqual({ kind: 'error', reason: 'Resume this session or reconnect its client to restore access to this pull request.' });
    expect(() => f.binding.authenticate?.()).toThrow('Sign-in is not available');
  });

  it('a server or rate limit failure asks for no sign-in', () => {
    const f = fixture();
    f.set({ ...base(), core: { status: 'error', complete: false, error: { kind: 'failed', message: 'GitHub answered 502' } } });
    expect(f.view().availability).toEqual({ kind: 'error', reason: 'GitHub answered 502' });
    expect(() => f.binding.authenticate?.()).toThrow('Sign-in is not available');
  });

  it('checks show for open and draft, and comments only while a counted thread remains', () => {
    const f = fixture();
    const core = base().core;
    const draft = { ...base(), core: ready({ ...core.value!, draft: true }) };
    f.set(draft);
    expect(f.section('checks')?.label).toBe('2/2');
    expect(f.view().main?.icon.id).toBe('git-pull-request-draft');
    expect(f.section('comments')).toBeUndefined();
    const outsider = thread('outsider', { comments: [{ author: 'stranger', authorAssociation: 'CONTRIBUTOR', body: 'drive-by' }] });
    f.set({ ...base(), reviewThreads: ready([outsider, thread('resolved', { isResolved: true }), thread('counted')]) });
    expect(f.section('comments')).toMatchObject({ label: '1', description: '1 unresolved review threads.', detailsId: 'comments' });
    expect(f.view().group?.priority).toBe(5);
    f.set({ ...base(), reviewThreads: ready([outsider]) });
    expect(f.section('comments')).toBeUndefined();
    f.set({ ...base(), core: ready({ ...core.value!, state: 'merged' }) });
    expect(f.section('checks')).toBeUndefined();
    expect(f.view().main?.description).toBe('Merged: Example change');
  });

  it('a Copilot review thread counts and lists as a comment', () => {
    const f = fixture();
    f.set({ ...base(), reviewThreads: ready([thread('c', { comments: [{ author: 'Copilot', authorId: '175728472', body: '  Rename\n this  ', url: 'https://x/c' }] })]) });
    const items = f.open('comments').details().items;
    expect(items).toEqual([{ id: 'c', icon: { id: 'comment-discussion', colorId: 'editorWarning.foreground' }, label: 'Rename this', description: 'Copilot - a.ts - 3', resource: 'https://x/c' }]);
    expect(f.open('comments').details().title).toBe('Comments (1)');
  });

  it('a queued pull request shows its queue entry', () => {
    const f = fixture();
    f.set({ ...base(), mergeability: ready(merge({ mergeable: 'UNKNOWN', complete: false, mergeQueueEntry: { state: 'AWAITING_CHECKS', position: 2, estimatedTimeToMerge: 899 } })) });
    const status = 'In the merge queue: waiting for the checks of its merge group. Position 2 in the queue; GitHub estimates that it merges in about 15 min.';
    expect(f.section('mergeQueue')).toEqual({ id: 'mergeQueue', detailsId: 'main', icon: { id: 'clock', colorId: 'editorWarning.foreground' }, label: 'Queued, ~15 min', description: status });
    expect(f.view().main?.description).toBe('In merge queue: Example change');
    expect(f.open('main').details().description).toBe(status);
    expect(f.view().stateActions).toEqual([]);
  });

  it('a removal from the queue shows its reason and the failed checks', () => {
    const f = fixture();
    const failed = check(9, { name: 'queue-only', conclusion: 'FAILURE' });
    f.set({ ...base(), mergeability: ready(merge({ mergeQueueRemoval: { id: 'r', reason: 'failed_checks', removedAt: 't', mergeGroupSha: 'abcdef0123', failedChecks: [failed] } })) });
    expect(f.section('mergeQueue')).toMatchObject({ detailsId: 'mergeQueue', label: 'Removed: checks failed', icon: { id: 'error-compact', colorId: 'errorForeground' } });
    expect(f.view().lists?.map((list) => list.id)).toEqual(['checks', 'comments', 'mergeQueue']);
    expect(f.view().main?.description).toBe('Removed from merge queue: Example change');
    expect(f.view().group?.priority).toBe(6);
    const details = f.open('mergeQueue').details();
    expect(details.title).toBe('Merge Queue (1 failed)');
    expect(details.description).toContain('abcdef0');
    expect(details.items.map((item) => item.label)).toEqual(['queue-only']);
    f.set({ ...base(), mergeability: ready(merge({ mergeQueueRemoval: { id: 'r', reason: 'manual', removedAt: 't', removedBy: 'sam' } })) });
    expect(f.section('mergeQueue')).toMatchObject({ detailsId: 'main', label: 'Removed by sam' });
  });

  it('sections wait for loaded data and keep it while the head stays', () => {
    const f = fixture({ ...base(), checks: { status: 'loading', complete: false }, reviewThreads: { status: 'missing', complete: false } });
    expect(f.view().sections).toEqual([]);
    f.set(base());
    expect(f.section('checks')?.label).toBe('2/2');
    f.set({ ...base(), checks: { ...base().checks, status: 'loading', complete: false } });
    expect(f.section('checks')?.label).toBe('2/2');
  });

  it('data of an older head hides', () => {
    const f = fixture();
    f.set({ ...base(), checks: ready(checksOf([check(1)]), 'h0'), reviewThreads: ready([thread('t')], 'h0'), mergeability: ready(merge({ mergeable: 'CONFLICTING' }), 'h0') });
    expect(f.view().sections).toEqual([]);
    expect(f.open('checks').details().items).toEqual([]);
    expect(f.open('comments').details().items).toEqual([]);
  });

  it('the heading counts passed checks out of the total', () => {
    const f = fixture();
    const details = f.open('checks');
    const states = [6, 7, 8].map((passed) => {
      f.set({ ...base(), checks: ready(checksOf(Array.from({ length: 8 }, (_, index) => check(index, {
        status: index < passed || index === 7 ? 'COMPLETED' : 'IN_PROGRESS',
        ...(index < passed ? { conclusion: 'SUCCESS' } : index === 7 ? { conclusion: 'FAILURE' } : { conclusion: undefined }),
      })))) });
      return { title: details.details().title, pill: f.section('checks')?.label, items: details.details().items.length };
    });
    expect(states).toEqual([
      { title: 'Checks (6/8)', pill: '6/8', items: 8 },
      { title: 'Checks (7/8)', pill: '7/8', items: 8 },
      { title: 'Checks (8/8)', pill: '8/8', items: 8 },
    ]);
  });

  it('check states sort before the list pages', () => {
    const f = fixture();
    f.set({ ...base(), checks: ready(checksOf([
      check(1), check(2, { conclusion: 'FAILURE' }), check(3, { conclusion: 'SKIPPED' }), check(4, { status: 'IN_PROGRESS', conclusion: undefined }),
    ])) });
    expect(f.open('checks').details().items.map((item) => item.label)).toEqual(['Check 4', 'Check 2', 'Check 3', 'Check 1']);
    expect(f.section('checks')).toMatchObject({ label: '2/4', description: '2 of 4 checks completed without failure; 1 failed; 1 skipped.' });
  });

  it('lists a required check that has not reported, and a suite that has not', () => {
    const f = fixture();
    f.set({ ...base(), checks: ready({ ...checksOf([check(1)]), requiredContexts: ['Check 1', 'deploy'], expectedSuites: [{ id: 's', name: 'Lint', checkRunsReported: false }] }) });
    const items = f.open('checks').details().items;
    expect(items.map((item) => item.label).sort()).toEqual(['Check 1', 'Lint', 'deploy']);
    expect(f.section('checks')?.icon.id).toBe('circle-filled-compact');
  });

  it('a background refresh keeps a full details page full, and a long list pages by 200', async () => {
    const many = Array.from({ length: 450 }, (_, index) => check(index));
    const f = fixture({ ...base(), checks: ready(checksOf(many)) });
    const details = f.open('checks');
    const shape = () => ({ items: details.details().items.length, completeness: details.details().completeness });
    expect(shape()).toEqual({ items: 200, completeness: 'partial' });
    expect(details.details().description).toContain('Showing 1-200 of 450.');
    await details.loadMore!();
    expect(details.details().description).toContain('Showing 201-400 of 450.');
    // A refresh with the same head keeps the page where it is.
    f.set({ ...base(), checks: { ...ready(checksOf(many)), status: 'loading' } });
    f.set({ ...base(), checks: ready(checksOf(many)) });
    expect(details.details().description).toContain('Showing 201-400 of 450.');
    await details.loadMore!();
    expect(shape()).toEqual({ items: 50, completeness: 'complete' });
    expect(details.loadMore).toBeUndefined();
    // A new head starts the list over.
    f.set({ ...base(), core: ready({ ...base().core.value!, headSha: 'h2' }), checks: ready(checksOf(many), 'h2') });
    expect(shape()).toEqual({ items: 200, completeness: 'partial' });
    const small = fixture();
    const main = small.open('main');
    expect(main.loadMore).toBeUndefined();
    expect(main.details().completeness).toBe('complete');
  });

  it('refuses a list that is not one of its own', () => {
    expect(fixture().binding.details('unknown')).toBeUndefined();
  });

  it('the contribution offers no action and no automation option', () => {
    const f = fixture();
    expect(f.integration.options).toEqual([]);
    expect(f.integration.runtimeId).toBe('github.pullRequest.v1');
    expect(f.view()).toMatchObject({ stateActions: [], generalActions: [], automationAvailability: [] });
    for (const id of ['main', 'checks', 'comments']) {
      const details = f.open(id).details();
      expect(details.links).toEqual([]);
      expect(details.itemActions).toBeUndefined();
      expect(details.items.every((item) => item.actions === undefined)).toBe(true);
    }
  });
});
