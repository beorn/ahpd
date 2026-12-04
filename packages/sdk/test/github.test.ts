import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { posix } from '../../../tools/posix.ts';
import { githubPullRequests, GitHubSsoRefusal } from '../src/repo/github.js';
import { clearFolder } from '../../../tools/holders.ts';

/*
 * The pull request of a branch, asked two ways.
 *
 * With a token it is the REST route the reference host takes, and the answer
 * is GitHub's own JSON; without one it is `gh`, whose JSON spells the state
 * differently. Both come out as the same three words, because the row that
 * draws them reads one spelling.
 */

let made: string[] = [];
const was = { path: process.env.PATH };
afterEach(() => {
  for (const dir of made) clearFolder(dir);
  made = [];
  process.env.PATH = was.path;
  vi.unstubAllGlobals();
});

/** A `gh` on the PATH that answers what it is told to, and records the call. */
const fakeGh = (answer: string, exit = 0): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-gh-'));
  made.push(dir);
  // `-i` prints a status line and a blank line before the body, as `gh api -i` does.
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\necho "$@" > "${dir}/asked"\nif [ ${exit} -ne 0 ]; then echo 'gh: not logged in' >&2; exit ${exit}; fi\ncase " $* " in *" -i "*) printf 'HTTP/2 200\\n\\n';; esac\ncat <<'JSON'\n${answer}\nJSON\n`);
  chmodSync(join(dir, 'gh'), 0o755);
  process.env.PATH = `${dir}:${process.env.PATH ?? ''}`;
  return dir;
};

describe('the pull requests of a branch', () => {
  it('asks the API as the person who lent the token, and reads GitHub\'s own words', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string> }) => {
      calls.push({ url, headers: init.headers });
      return {
        ok: true,
        status: 200,
        json: async () => [
          { html_url: 'https://github.com/softov/ahpd/pull/9', state: 'closed', merged_at: '2026-09-13T10:00:00Z' },
          { html_url: 'https://github.com/softov/ahpd/pull/7', state: 'open', merged_at: null, title: 'Port the kqueue build', created_at: '2026-09-01T08:00:00Z' },
          { html_url: 'https://github.com/softov/ahpd/pull/2', state: 'closed', merged_at: null },
        ],
      };
    });
    const found = await githubPullRequests().forBranch({ owner: 'softov', repo: 'ahpd' }, 'fix/kqueue', 'gho_x', '/tmp');
    // When each was opened too, which a session's baseline is read by.
    expect(found).toEqual([
      { url: 'https://github.com/softov/ahpd/pull/9', state: 'merged', mergedAt: '2026-09-13T10:00:00Z' },
      { url: 'https://github.com/softov/ahpd/pull/7', state: 'open', title: 'Port the kqueue build', createdAt: '2026-09-01T08:00:00Z' },
      { url: 'https://github.com/softov/ahpd/pull/2', state: 'closed' },
    ]);
    // The reference host's route: head as owner:branch, every state, newest update first.
    expect(calls[0]?.url).toBe('https://api.github.com/repos/softov/ahpd/pulls?head=softov%3Afix%2Fkqueue&state=all&sort=updated&direction=desc&per_page=10');
    expect(calls[0]?.headers.Authorization).toBe('Bearer gho_x');
  });

  it('says so when GitHub refuses, rather than answering none', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 401, json: async () => ({}) }));
    await expect(githubPullRequests().forBranch({ owner: 'softov', repo: 'ahpd' }, 'main', 'bad', '/tmp')).rejects.toThrow('401');
  });

  // `fakeGh` puts a `#!/bin/sh` script first on `PATH`, and the host runs it:
  // a POSIX shell outside a terminal, which Windows has not.
  it.skipIf(!posix)('asks gh without a token, and reads its spelling of a state', async () => {
    const dir = fakeGh(JSON.stringify([
      { url: 'https://github.com/softov/ahpd/pull/7', state: 'OPEN', title: 'The fix', updatedAt: '2026-09-12T00:00:00Z', createdAt: '2026-09-01T08:00:00Z' },
      { url: 'https://github.com/softov/ahpd/pull/9', state: 'MERGED', updatedAt: '2026-09-13T00:00:00Z' },
    ]));
    const found = await githubPullRequests().forBranch({ owner: 'softov', repo: 'ahpd' }, 'fix/kqueue', undefined, dir);
    expect(found).toEqual([
      { url: 'https://github.com/softov/ahpd/pull/9', state: 'merged', updatedAt: '2026-09-13T00:00:00Z' },
      { url: 'https://github.com/softov/ahpd/pull/7', state: 'open', title: 'The fix', createdAt: '2026-09-01T08:00:00Z', updatedAt: '2026-09-12T00:00:00Z' },
    ]);
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(join(dir, 'asked'), 'utf8').trim())
      .toBe('pr list --repo softov/ahpd --head fix/kqueue --state all --limit 10 --json url,state,title,number,body,isDraft,author,baseRefName,headRefName,createdAt,updatedAt,mergedAt,closedAt,headRepositoryOwner');
  });

  it('asks the API for a fork\'s branch under the fork\'s owner', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => { calls.push(url); return { ok: true, status: 200, json: async () => [] }; });
    await githubPullRequests().forBranch({ owner: 'softov', repo: 'ahpd' }, 'fix/kqueue', 'gho_x', '/tmp', 'beorn');
    expect(calls[0]).toBe('https://api.github.com/repos/softov/ahpd/pulls?head=beorn%3Afix%2Fkqueue&state=all&sort=updated&direction=desc&per_page=10');
  });

  // `fakeGh` puts a `#!/bin/sh` script first on `PATH`, and the host runs it.
  it.skipIf(!posix)('keeps only the requests of the owner the branch is in, since gh names the branch alone', async () => {
    const dir = fakeGh(JSON.stringify([
      { url: 'https://github.com/softov/ahpd/pull/7', state: 'OPEN', headRepositoryOwner: { login: 'softov' } },
      { url: 'https://github.com/softov/ahpd/pull/8', state: 'OPEN', headRepositoryOwner: { login: 'Beorn' } },
    ]));
    const own = await githubPullRequests().forBranch({ owner: 'softov', repo: 'ahpd' }, 'fix/kqueue', undefined, dir);
    expect(own.map((one) => one.url)).toEqual(['https://github.com/softov/ahpd/pull/7']);
    const forked = await githubPullRequests().forBranch({ owner: 'softov', repo: 'ahpd' }, 'fix/kqueue', undefined, dir, 'beorn');
    expect(forked.map((one) => one.url)).toEqual(['https://github.com/softov/ahpd/pull/8']);
  });

  // `fakeGh` puts a `#!/bin/sh` script first on `PATH`, and the host runs it:
  // a POSIX shell outside a terminal, which Windows has not.
  it.skipIf(!posix)('says what gh said when gh could not answer', async () => {
    const dir = fakeGh('[]', 4);
    await expect(githubPullRequests().forBranch({ owner: 'softov', repo: 'ahpd' }, 'main', undefined, dir)).rejects.toThrow('not logged in');
  });
});

describe('one pull request by its page', () => {
  it('asks the API for each page, and reads a merged, an open and a closed one', async () => {
    const asked: string[] = [];
    const answers: Record<string, unknown> = {
      '9': { html_url: 'https://github.com/softov/ahpd/pull/9', state: 'closed', merged_at: '2026-09-13T10:00:00Z', title: 'Merged' },
      '7': { html_url: 'https://github.com/softov/ahpd/pull/7', state: 'open', merged_at: null, title: 'Open' },
      '2': { html_url: 'https://github.com/softov/ahpd/pull/2', state: 'closed', merged_at: null, title: 'Closed' },
    };
    vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string> }) => {
      asked.push(`${url} ${init.headers.Authorization}`);
      const number = url.slice(url.lastIndexOf('/') + 1);
      const found = answers[number];
      return found === undefined
        ? { ok: false, status: 404, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => found };
    });
    const port = githubPullRequests();
    expect(await port.byUrl?.('https://github.com/softov/ahpd/pull/9', 'gho_x', '/tmp'))
      .toEqual({ url: 'https://github.com/softov/ahpd/pull/9', state: 'merged', title: 'Merged', mergedAt: '2026-09-13T10:00:00Z' });
    expect(await port.byUrl?.('https://github.com/softov/ahpd/pull/7', 'gho_x', '/tmp'))
      .toEqual({ url: 'https://github.com/softov/ahpd/pull/7', state: 'open', title: 'Open' });
    expect(await port.byUrl?.('https://github.com/softov/ahpd/pull/2/', 'gho_x', '/tmp'))
      .toEqual({ url: 'https://github.com/softov/ahpd/pull/2', state: 'closed', title: 'Closed' });
    // No pull request at the page, and a page that is not a pull request, are none.
    expect(await port.byUrl?.('https://github.com/softov/ahpd/pull/404', 'gho_x', '/tmp')).toBeUndefined();
    expect(await port.byUrl?.('https://example.com/softov/ahpd/pull/9', 'gho_x', '/tmp')).toBeUndefined();
    expect(asked).toEqual([
      'https://api.github.com/repos/softov/ahpd/pulls/9 Bearer gho_x',
      'https://api.github.com/repos/softov/ahpd/pulls/7 Bearer gho_x',
      'https://api.github.com/repos/softov/ahpd/pulls/2 Bearer gho_x',
      'https://api.github.com/repos/softov/ahpd/pulls/404 Bearer gho_x',
    ]);
  });

  it('says so when GitHub refuses, rather than answering none', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 401, json: async () => ({}) }));
    await expect(githubPullRequests().byUrl?.('https://github.com/softov/ahpd/pull/9', 'bad', '/tmp')).rejects.toThrow('401');
  });

  // `fakeGh` puts a `#!/bin/sh` script first on `PATH`, and the host runs it:
  // a POSIX shell outside a terminal, which Windows has not.
  it.skipIf(!posix)('asks gh without a token, and reads its spelling of a state', async () => {
    const dir = fakeGh(JSON.stringify({ url: 'https://github.com/softov/ahpd/pull/9', state: 'MERGED', title: 'The fix' }));
    expect(await githubPullRequests().byUrl?.('https://github.com/softov/ahpd/pull/9', undefined, dir))
      .toEqual({ url: 'https://github.com/softov/ahpd/pull/9', state: 'merged', title: 'The fix' });
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(join(dir, 'asked'), 'utf8').trim()).toBe('pr view https://github.com/softov/ahpd/pull/9 --json url,state,title,number,body,isDraft,author,baseRefName,headRefName,createdAt,updatedAt,mergedAt,closedAt');
  });
});

describe('the details of a pull request', () => {
  /** A REST pull request with every field the card reads. */
  const rest = {
    html_url: 'https://github.com/ahpio/ahpd/pull/349', state: 'closed', merged_at: '2026-11-16T12:00:00Z', closed_at: '2026-11-16T12:00:00Z',
    number: 349, title: 'Fix the kqueue build', body: 'It builds on Linux now.', draft: false,
    user: { login: 'softov', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
    base: { ref: 'main' }, head: { ref: 'fix/kqueue' }, created_at: '2026-11-15T10:00:00Z', updated_at: '2026-11-16T12:00:00Z',
  };
  const details = {
    url: 'https://github.com/ahpio/ahpd/pull/349', state: 'merged', number: 349, title: 'Fix the kqueue build', body: 'It builds on Linux now.',
    isDraft: false, author: { login: 'softov', avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4' }, baseRef: 'main', headRef: 'fix/kqueue',
    createdAt: '2026-11-15T10:00:00Z', updatedAt: '2026-11-16T12:00:00Z', mergedAt: '2026-11-16T12:00:00Z', closedAt: '2026-11-16T12:00:00Z',
  };

  it('reads a pull request\'s details over the API, for a list and for one page', async () => {
    vi.stubGlobal('fetch', async (url: string) => ({ ok: true, status: 200, json: async () => (url.includes('?head=') ? [rest] : rest) }));
    const port = githubPullRequests();
    expect(await port.forBranch({ owner: 'ahpio', repo: 'ahpd' }, 'fix/kqueue', 'gho_x', '/tmp')).toEqual([details]);
    expect(await port.byUrl?.('https://github.com/ahpio/ahpd/pull/349', 'gho_x', '/tmp')).toEqual(details);
  });

  // `fakeGh` puts a `#!/bin/sh` script first on `PATH`, and the host runs it:
  // a POSIX shell outside a terminal, which Windows has not.
  it.skipIf(!posix)('reads a pull request\'s details from gh, for gh pr list and gh pr view', async () => {
    const gh = {
      url: 'https://github.com/ahpio/ahpd/pull/349', state: 'MERGED', number: 349, title: 'Fix the kqueue build', body: 'It builds on Linux now.',
      isDraft: false, author: { id: 'U_1', is_bot: false, login: 'softov', name: 'Someone' }, baseRefName: 'main', headRefName: 'fix/kqueue',
      createdAt: '2026-11-15T10:00:00Z', updatedAt: '2026-11-16T12:00:00Z', mergedAt: '2026-11-16T12:00:00Z', closedAt: '2026-11-16T12:00:00Z',
    };
    const fromGh = { ...details, author: { login: 'softov' } };
    const listed = fakeGh(JSON.stringify([gh]));
    expect(await githubPullRequests().forBranch({ owner: 'ahpio', repo: 'ahpd' }, 'fix/kqueue', undefined, listed)).toEqual([fromGh]);
    const viewed = fakeGh(JSON.stringify(gh));
    expect(await githubPullRequests().byUrl?.('https://github.com/ahpio/ahpd/pull/349', undefined, viewed)).toEqual(fromGh);
  });

  it.skipIf(!posix)('answers a pull request with no details where GitHub sent none', async () => {
    const open = fakeGh(JSON.stringify({ url: 'https://github.com/ahpio/ahpd/pull/350', state: 'OPEN', mergedAt: null, closedAt: null, author: null }));
    expect(await githubPullRequests().byUrl?.('https://github.com/ahpio/ahpd/pull/350', undefined, open))
      .toEqual({ url: 'https://github.com/ahpio/ahpd/pull/350', state: 'open' });
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ html_url: 'https://github.com/ahpio/ahpd/pull/350', state: 'open', merged_at: null, user: null, body: null }) }));
    expect(await githubPullRequests().byUrl?.('https://github.com/ahpio/ahpd/pull/350', 'gho_x', '/tmp'))
      .toEqual({ url: 'https://github.com/ahpio/ahpd/pull/350', state: 'open' });
  });
});

describe('what a repair turn reads of one pull request', () => {
  const page = 'https://github.com/softov/ahpd/pull/9';

  /** The REST answers and the one query a detail read asks for, keyed by what asks. */
  const detailAnswers = (): Map<string, unknown> => new Map<string, unknown>([
    ['repos/softov/ahpd', {
      allow_merge_commit: true,
      allow_squash_merge: true,
      allow_rebase_merge: false,
    }],
    ['repos/softov/ahpd/pulls/9', {
      html_url: page,
      number: 9,
      state: 'open',
      merged_at: null,
      title: 'Repair the merge',
      draft: false,
      mergeable: true,
      mergeable_state: 'clean',
      head: { sha: 'abc123', ref: 'fix/x', repo: { permissions: { push: false } } },
      base: { ref: 'main', repo: { permissions: { push: true } } },
    }],
    ['repos/softov/ahpd/commits/abc123/check-runs?per_page=100', {
      check_runs: [{ id: 1, name: 'build', status: 'completed', conclusion: 'success', details_url: 'https://github.com/softov/ahpd/runs/1' }],
    }],
    ['repos/softov/ahpd/commits/abc123/status', {
      statuses: [{ context: 'ci/lint', state: 'success', target_url: 'https://ci.example.com/lint' }],
    }],
    ['repos/softov/ahpd/branches/main', {
      name: 'main',
      protected: true,
      protection: {
        required_status_checks: {
          enforcement_level: 'everyone',
          contexts: ['build'],
          checks: [{ context: 'ci/lint' }],
        },
      },
    }],
    ['repos/softov/ahpd/rules/branches/main?per_page=100', [{
      type: 'required_status_checks',
      parameters: { required_status_checks: [{ context: 'ci/ruleset' }] },
    }]],
    ['repos/softov/ahpd/commits/abc123/check-suites?per_page=100', { total_count: 1, check_suites: [
      { id: 5, status: 'completed', conclusion: 'success', latest_check_runs_count: 1, app: { name: 'GitHub Actions', slug: 'github-actions' } },
    ] }],
  ]);

  const answerFor = (answers: Map<string, unknown>) => async (url: string) => {
    if (url === 'https://api.github.com/graphql') {
      return {
        ok: true, status: 200,
        json: async () => ({
          data: {
            repository: {
              pullRequest: {
                reviewThreads: { nodes: [{
                  id: 'PRRT_1', path: 'src/a.ts', line: 12, isResolved: false,
                  comments: { nodes: [{ author: { login: 'reviewer' }, body: 'This leaks.', createdAt: '2026-11-01T00:00:00Z' }] },
                }] },
                reviews: { nodes: [{ id: 'PRR_1', state: 'CHANGES_REQUESTED', body: 'Not yet.', submittedAt: '2026-11-01T01:00:00Z', author: { login: 'reviewer' } }] },
                comments: { nodes: [{ id: 'IC_1', body: 'A note.', createdAt: '2026-11-01T02:00:00Z', author: { login: 'softov' } }] },
              },
            },
          },
        }),
      };
    }
    const path = url.slice('https://api.github.com/'.length);
    const found = answers.get(path);
    return found === undefined
      ? { ok: false, status: 404, json: async () => ({}) }
      : { ok: true, status: 200, text: async () => JSON.stringify(found), json: async () => found };
  };

  /** An answer of one REST read, with the `Link` header that names a next page. */
  const restAnswer = (body: unknown, link?: string) => ({
    ok: true, status: 200,
    headers: { get: (name: string) => name.toLowerCase() === 'link' ? link ?? null : null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  });

  /** The one pull request every detail read in this block asks for. */
  const pull = {
    html_url: page, number: 9, state: 'open', merged_at: null, title: 'Repair the merge', draft: false,
    mergeable: true, mergeable_state: 'clean',
    head: { sha: 'abc123', ref: 'fix/x', repo: { permissions: { push: false } } },
    base: { ref: 'main', repo: { permissions: { push: true } } },
  };

  /** The feedback query's empty answer. */
  const noFeedback = {
    ok: true, status: 200,
    json: async () => ({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] }, reviews: { nodes: [] }, comments: { nodes: [] } } } } }),
  };

  it('reads the core, both kinds of check, mergeability and the reviews from the token', async () => {
    vi.stubGlobal('fetch', answerFor(detailAnswers()));
    const detail = await githubPullRequests().detail?.(page, 'gho_x', '/tmp');
    expect(detail).toEqual({
      core: {
        url: page, number: 9, state: 'open', title: 'Repair the merge', headSha: 'abc123',
        baseRef: 'main', headRef: 'fix/x', draft: false,
      },
      checks: {
        checks: [
          { id: '1', name: 'build', type: 'checkRun', status: 'completed', conclusion: 'success', required: true, detailsUrl: 'https://github.com/softov/ahpd/runs/1' },
          { id: 'ci/lint/success', name: 'ci/lint', type: 'statusContext', status: 'SUCCESS', required: true, detailsUrl: 'https://ci.example.com/lint' },
        ],
        requirednessComplete: true,
        requiredContexts: ['build', 'ci/lint', 'ci/ruleset'],
        expectedSuites: [{ id: '5', name: 'GitHub Actions', status: 'completed', conclusion: 'success', checkRunsReported: true }],
        expectedSuitesComplete: true,
      },
      // What merging needs is on the base repository, not the head's fork, and
      // so are the methods the repository permits.
      mergeability: { mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', viewerCanMerge: true, allowedMergeMethods: ['SQUASH', 'MERGE'] },
      reviewThreads: [{
        id: 'PRRT_1', path: 'src/a.ts', line: 12, isResolved: false,
        comments: [{ author: 'reviewer', body: 'This leaks.', createdAt: '2026-11-01T00:00:00Z' }],
      }],
      submittedReviews: [{ id: 'PRR_1', state: 'CHANGES_REQUESTED', author: 'reviewer', body: 'Not yet.', submittedAt: '2026-11-01T01:00:00Z' }],
      topLevelComments: [{ id: 'IC_1', author: 'softov', body: 'A note.', createdAt: '2026-11-01T02:00:00Z' }],
    });
  });

  it('marks requiredness unknown when branch protection cannot be read, rather than guessing', async () => {
    // A 403 is "you may not see the protection"; a 404 would be "the branch is
    // not protected", which is a complete answer of no required checks.
    const answers = answerFor(detailAnswers());
    vi.stubGlobal('fetch', async (url: string) => url.endsWith('/branches/main')
      ? { ok: false, status: 403, json: async () => ({}) }
      : answers(url));
    const detail = await githubPullRequests().detail?.(page, 'gho_x', '/tmp');
    expect(detail?.checks.requirednessComplete).toBe(false);
    expect(detail?.checks.checks.map((check) => check.required)).toEqual([undefined, undefined]);
  });

  it('reads every page of check runs, not only the first hundred', async () => {
    const pageUrl = (n: number): string => n === 1
      ? 'https://api.github.com/repos/softov/ahpd/commits/abc123/check-runs?per_page=100'
      : `https://api.github.com/repos/softov/ahpd/commits/abc123/check-runs?per_page=100&page=${n}`;
    const runsAt = (n: number, count: number) => Array.from({ length: count }, (_, at) => ({
      id: n * 100 + at, name: `job-${n}-${at}`, status: 'completed', conclusion: 'success',
    }));
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === pageUrl(1)) return restAnswer({ check_runs: runsAt(1, 100) }, `<${pageUrl(2)}>; rel="next"`);
      if (url === pageUrl(2)) return restAnswer({ check_runs: runsAt(2, 100) }, `<${pageUrl(3)}>; rel="next"`);
      if (url === pageUrl(3)) return restAnswer({ check_runs: runsAt(3, 50) });
      if (url === 'https://api.github.com/repos/softov/ahpd/pulls/9') return restAnswer(pull);
      if (url === 'https://api.github.com/graphql') return noFeedback;
      return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    });
    const detail = await githubPullRequests().detail?.(page, 'gho_x', '/tmp');
    expect(detail?.checks.checks).toHaveLength(250);
    expect(detail?.checks.checks.at(-1)?.name).toBe('job-3-49');
  });

  it('lists the jobs a required gate needs behind it', async () => {
    const workflow = JSON.stringify({ jobs: { gate: { needs: ['build', 'test'] }, build: {}, test: {} } });
    const suites = { total_count: 0, check_suites: [] };
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/commits/abc123/check-runs?per_page=100')) {
        return restAnswer({ check_runs: [
          { id: 1, name: 'gate', status: 'in_progress', details_url: 'https://github.com/softov/ahpd/actions/runs/77/job/1' },
          { id: 2, name: 'build', status: 'completed', conclusion: 'failure', details_url: 'https://github.com/softov/ahpd/actions/runs/77/job/2' },
          { id: 3, name: 'test', status: 'completed', conclusion: 'success', details_url: 'https://github.com/softov/ahpd/actions/runs/77/job/3' },
        ] });
      }
      if (url.endsWith('/branches/main')) {
        return restAnswer({ protection: { required_status_checks: { enforcement_level: 'everyone', contexts: ['gate'] } } });
      }
      if (url.endsWith('/rules/branches/main?per_page=100')) return restAnswer([]);
      if (url.endsWith('/commits/abc123/check-suites?per_page=100')) return restAnswer(suites);
      if (url.endsWith('/actions/runs/77')) return restAnswer({ path: '.github/workflows/ci.yml' });
      if (url.includes('/contents/.github/workflows/ci.yml?ref=abc123')) {
        return restAnswer({ encoding: 'base64', content: Buffer.from(workflow).toString('base64') });
      }
      if (url === 'https://api.github.com/repos/softov/ahpd/pulls/9') return restAnswer(pull);
      if (url === 'https://api.github.com/graphql') return noFeedback;
      return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    });
    const detail = await githubPullRequests({ parseYaml: (text) => JSON.parse(text) }).detail?.(page, 'gho_x', '/tmp');
    expect(detail?.checks.checks.map((check) => ({ name: check.name, requiredBy: check.requiredBy }))).toEqual([
      { name: 'gate', requiredBy: undefined },
      { name: 'build', requiredBy: ['gate'] },
      { name: 'test', requiredBy: ['gate'] },
    ]);
  });

  it('reads a run and its workflow file once across two reads of the same head', async () => {
    const workflow = JSON.stringify({ jobs: { gate: { needs: ['build'] }, build: {} } });
    let runs = 0;
    let files = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/commits/abc123/check-runs?per_page=100')) {
        return restAnswer({ check_runs: [
          { id: 1, name: 'gate', status: 'in_progress', details_url: 'https://github.com/softov/ahpd/actions/runs/77/job/1' },
          { id: 2, name: 'build', status: 'completed', conclusion: 'failure', details_url: 'https://github.com/softov/ahpd/actions/runs/77/job/2' },
        ] });
      }
      if (url.endsWith('/branches/main')) {
        return restAnswer({ protection: { required_status_checks: { enforcement_level: 'everyone', contexts: ['gate'] } } });
      }
      if (url.endsWith('/rules/branches/main?per_page=100')) return restAnswer([]);
      if (url.endsWith('/commits/abc123/check-suites?per_page=100')) return restAnswer({ total_count: 0, check_suites: [] });
      if (url.endsWith('/actions/runs/77')) {
        runs++;
        return restAnswer({ path: '.github/workflows/ci.yml' });
      }
      if (url.includes('/contents/.github/workflows/ci.yml?ref=abc123')) {
        files++;
        return restAnswer({ encoding: 'base64', content: Buffer.from(workflow).toString('base64') });
      }
      if (url === 'https://api.github.com/repos/softov/ahpd/pulls/9') return restAnswer(pull);
      if (url === 'https://api.github.com/graphql') return noFeedback;
      return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    });
    const port = githubPullRequests({ parseYaml: (text) => JSON.parse(text) });
    await port.detail?.(page, 'gho_x', '/tmp');
    const second = await port.detail?.(page, 'gho_x', '/tmp');
    expect(second?.checks.checks.find((check) => check.name === 'build')?.requiredBy).toEqual(['gate']);
    expect({ runs, files }).toEqual({ runs: 1, files: 1 });
  });

  it('says the check suites could not be read when GitHub refuses them', async () => {
    const answers = answerFor(detailAnswers());
    vi.stubGlobal('fetch', async (url: string) => url.endsWith('/check-suites?per_page=100')
      ? { ok: false, status: 403, json: async () => ({}), text: async () => '' }
      : answers(url));
    const detail = await githubPullRequests().detail?.(page, 'gho_x', '/tmp');
    expect(detail?.checks.expectedSuites).toEqual([]);
    expect(detail?.checks.expectedSuitesComplete).toBe(false);
  });

  it('reads the jobs of a run, and caps a log at what readAgentMergeCI keeps', async () => {
    const job = {
      id: 7, run_id: 9, name: 'build', status: 'completed', conclusion: 'failure',
      head_sha: 'abc123', run_attempt: 1, check_run_url: 'https://api.github.com/repos/softov/ahpd/check-runs/1',
      steps: [{ number: 1, name: 'compile', status: 'completed', conclusion: 'failure' }],
    };
    const long = 'x'.repeat(50_000);
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/actions/runs/9/jobs?per_page=100')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ jobs: [job] }), json: async () => ({ jobs: [job] }) };
      }
      if (url.endsWith('/actions/jobs/7/logs')) {
        return { ok: true, status: 200, text: async () => long, json: async () => ({}) };
      }
      return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
    });
    const port = githubPullRequests();
    expect(await port.jobs?.(page, '9', 'gho_x', '/tmp')).toEqual([{
      id: '7', runId: '9', name: 'build', status: 'completed', conclusion: 'failure',
      headSha: 'abc123', runAttempt: 1, checkRunId: '1',
      steps: [{ number: 1, name: 'compile', status: 'completed', conclusion: 'failure' }],
    }]);
    expect(await port.jobLog?.(page, '7', 'gho_x', '/tmp')).toEqual({ text: 'x'.repeat(48_000), truncated: true });
  });

  it('answers nothing for a log that is gone', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 404, text: async () => '', json: async () => ({}) }));
    expect(await githubPullRequests().jobLog?.(page, '7', 'gho_x', '/tmp')).toBeUndefined();
  });

  // `fakeGh` puts a `#!/bin/sh` script first on `PATH`, and the host runs it:
  // a POSIX shell outside a terminal, which Windows has not.
  it.skipIf(!posix)('reads it through gh too, when no token was lent', async () => {
    const dir = fakeGh(JSON.stringify({ jobs: [{ id: 7, run_id: 9, name: 'build' }] }));
    expect(await githubPullRequests().jobs?.(page, '9', undefined, dir)).toEqual([
      { id: '7', runId: '9', name: 'build' },
    ]);
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(join(dir, 'asked'), 'utf8').trim())
      .toBe('api -i repos/softov/ahpd/actions/runs/9/jobs?per_page=100');
  });

  it('answers nothing where there is neither a token nor a gh to ask', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'ahpd-no-gh-'));
    made.push(empty);
    process.env.PATH = empty;
    expect(await githubPullRequests().detail?.(page, undefined, empty)).toBeUndefined();
    expect(await githubPullRequests().jobs?.(page, '9', undefined, empty)).toBeUndefined();
    expect(await githubPullRequests().jobLog?.(page, '7', undefined, empty)).toBeUndefined();
  });

  it('names the page a single sign-on refusal carries, on the token route', async () => {
    const sso = 'https://github.com/orgs/softov/sso?authorization_request=1';
    vi.stubGlobal('fetch', async () => ({
      ok: false, status: 403,
      headers: { get: (name: string) => name.toLowerCase() === 'x-github-sso' ? `required; url=${sso}` : null },
      json: async () => ({}),
      text: async () => '',
    }));
    await expect(githubPullRequests().detail?.(page, 'gho_x', '/tmp')).rejects.toMatchObject({
      name: 'GitHubSsoRefusal', organization: 'softov', ssoPage: sso,
    });
  });

  // `fakeGh` answers a fixed body; a `gh api -i` refusal prints the status line
  // and headers to stdout and exits non-zero, so the route has its own script.
  it.skipIf(!posix)('reads the single sign-on page from gh api -i on a refusal', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ahpd-gh-sso-'));
    made.push(dir);
    const sso = 'https://github.com/orgs/softov/sso?authorization_request=1';
    writeFileSync(join(dir, 'gh'), `#!/bin/sh\nprintf 'HTTP/2 403\\nX-GitHub-SSO: required; url=${sso}\\n\\n{"message": "refused"}\\n'\necho 'gh: refused (HTTP 403)' >&2\nexit 1\n`);
    chmodSync(join(dir, 'gh'), 0o755);
    process.env.PATH = `${dir}:${process.env.PATH ?? ''}`;
    await expect(githubPullRequests().detail?.(page, undefined, dir)).rejects.toMatchObject({
      name: 'GitHubSsoRefusal', organization: 'softov', ssoPage: sso,
    });
  });
});

describe('merging a pull request', () => {
  const page = 'https://github.com/softov/ahpd/pull/9';

  it('merges through the token at the head it was given, with the method it chose', async () => {
    const calls: { url: string; init: { method?: string; body?: string } }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: { method?: string; body?: string }) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ merged: true, message: 'Pull Request successfully merged' }) };
    });
    const result = await githubPullRequests().merge?.(page, 'SQUASH', 'abc123', 'gho_x', '/tmp');
    expect(result).toEqual({ outcome: 'merged', message: 'Pull Request successfully merged' });
    expect(calls[0]?.url).toBe('https://api.github.com/repos/softov/ahpd/pulls/9/merge');
    expect(calls[0]?.init.method).toBe('PUT');
    // The head is GitHub's own check: a head that moved is refused, not merged.
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ merge_method: 'squash', sha: 'abc123' });
  });

  it('answers a refusal as GitHub gave it, rather than throwing', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 405, json: async () => ({ message: 'Pull Request is not mergeable' }) }));
    expect(await githubPullRequests().merge?.(page, 'MERGE', 'abc123', 'gho_x', '/tmp'))
      .toEqual({ outcome: 'refused', message: 'Pull Request is not mergeable' });
  });

  it('says the outcome is indeterminate when GitHub itself failed', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 502, json: async () => ({ message: 'Server Error' }) }));
    expect((await githubPullRequests().merge?.(page, 'REBASE', 'abc123', 'gho_x', '/tmp'))?.outcome).toBe('indeterminate');
  });

  it.skipIf(!posix)('merges through gh too, when no token was lent', async () => {
    const dir = fakeGh(JSON.stringify({ merged: true, message: 'Pull Request successfully merged' }));
    expect(await githubPullRequests().merge?.(page, 'MERGE', 'abc123', undefined, dir))
      .toEqual({ outcome: 'merged', message: 'Pull Request successfully merged' });
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(join(dir, 'asked'), 'utf8').trim())
      .toBe('api -X PUT repos/softov/ahpd/pulls/9/merge -f merge_method=merge -f sha=abc123');
  });

  it('refuses a page that is not a GitHub pull request', async () => {
    expect(await githubPullRequests().merge?.('https://example.com/pull/9', 'SQUASH', 'abc123', undefined, '/tmp'))
      .toEqual({ outcome: 'refused', message: 'https://example.com/pull/9 is not a GitHub pull request page' });
  });
});


describe('what each fragment of a pull request reads', () => {
  const page = 'https://github.com/softov/ahpd/pull/9';
  const core = { url: page, number: 9, state: 'open' as const, title: 't', headSha: 'abc123', baseRef: 'main', headRef: 'fix/x', draft: false };
  const comment = (id: string, login = 'reviewer', association = 'MEMBER') => ({
    id, body: `body ${id}`, url: `https://github.com/softov/ahpd/pull/9#${id}`, createdAt: '2026-11-01T00:00:00Z',
    authorAssociation: association, author: { login, databaseId: 42 },
  });
  const answered = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ data }), text: async () => '' });

  /** A fetch that answers each GraphQL query by its name, and each REST path from a table; every call is kept. */
  const github = (graphql: Record<string, (variables: Record<string, unknown>) => unknown>, rest: Record<string, unknown> = {}) => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      if (url === 'https://api.github.com/graphql') {
        const body = JSON.parse(init?.body ?? '{}') as { query: string; variables: Record<string, unknown> };
        const name = /query (\w+)/.exec(body.query)?.[1] ?? 'anonymous';
        calls.push(name);
        const answer = graphql[name];
        if (answer === undefined) return { ok: true, status: 200, json: async () => ({ errors: [{ message: `no ${name}` }] }) };
        return answered(answer(body.variables));
      }
      const path = url.slice('https://api.github.com/'.length);
      calls.push(path);
      const found = rest[path];
      return found === undefined
        ? { ok: false, status: 404, json: async () => ({}), text: async () => '' }
        : { ok: true, status: 200, headers: { get: () => null }, json: async () => found, text: async () => JSON.stringify(found) };
    });
    return calls;
  };

  it('the threads page to the end, with their comments', async () => {
    const calls = github({
      AgentHostPullRequestReviewThreads: (variables) => variables.after === undefined
        ? { repository: { pullRequest: { headRefOid: 'abc123', reviewThreads: {
          nodes: [{ id: 'T1', isResolved: false, isOutdated: true, path: 'a.ts', diffSide: 'RIGHT', line: 3, originalLine: 2,
            comments: { nodes: [comment('c1')], pageInfo: { hasNextPage: true, endCursor: 'cc1' } } }],
          pageInfo: { hasNextPage: true, endCursor: 'p1' },
        } } } }
        : { repository: { pullRequest: { headRefOid: 'abc123', reviewThreads: {
          nodes: [{ id: 'T2', isResolved: true, comments: { nodes: [comment('c3', 'copilot')], pageInfo: { hasNextPage: false } } }],
          pageInfo: { hasNextPage: false },
        } } } },
      AgentHostPullRequestReviewThreadComments: () => ({ node: { comments: { nodes: [comment('c2')], pageInfo: { hasNextPage: false } } } }),
    });
    const threads = await githubPullRequests().reviewThreads?.(page, core, 'gho_x', '/tmp');
    expect(threads?.map((thread) => [thread.id, thread.comments.map((one) => one.url?.split('#')[1])])).toEqual([['T1', ['c1', 'c2']], ['T2', ['c3']]]);
    expect(threads?.[0]).toMatchObject({ isOutdated: true, diffSide: 'RIGHT', originalLine: 2, line: 3 });
    expect(threads?.[0]?.comments[0]).toMatchObject({ author: 'reviewer', authorAssociation: 'MEMBER', authorId: '42' });
    expect(calls).toEqual([
      'AgentHostPullRequestReviewThreads', 'AgentHostPullRequestReviewThreadComments', 'AgentHostPullRequestReviewThreads',
    ]);
  });

  it('the threads fail when the head moves between pages', async () => {
    github({
      AgentHostPullRequestReviewThreads: (variables) => ({ repository: { pullRequest: {
        headRefOid: variables.after === undefined ? 'abc123' : 'def456',
        reviewThreads: { nodes: [], pageInfo: { hasNextPage: variables.after === undefined, endCursor: 'p1' } },
      } } }),
    });
    await expect(githubPullRequests().reviewThreads?.(page, core, 'gho_x', '/tmp')).rejects.toThrow(/moved while its review threads were read/);
  });

  const mergeability = (repository: Record<string, unknown>, pull: Record<string, unknown> = {}) => ({
    repository: {
      mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: false, viewerPermission: 'WRITE',
      pullRequest: { headRefOid: 'abc123', baseRefOid: 'b1', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', ...pull },
      ...repository,
    },
  });

  it('merge permission follows the viewer\'s permission', async () => {
    for (const [permission, may] of [['ADMIN', true], ['MAINTAIN', true], ['WRITE', true], ['TRIAGE', false], ['READ', false], [null, false]] as const) {
      github({ AgentHostPullRequestMergeability: () => mergeability({ viewerPermission: permission }) });
      const read = await githubPullRequests().mergeability?.(page, core, 'gho_x', '/tmp');
      expect(read?.viewerCanMerge, String(permission)).toBe(may);
      expect(read?.allowedMergeMethods).toEqual(['MERGE', 'SQUASH']);
    }
  });

  it('mergeability carries review decision and auto-merge', async () => {
    github({ AgentHostPullRequestMergeability: () => mergeability({}, { reviewDecision: 'APPROVED', autoMergeRequest: { enabledAt: '2026-11-01T00:00:00Z' } }) });
    const read = await githubPullRequests().mergeability?.(page, core, 'gho_x', '/tmp');
    expect(read).toMatchObject({ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', autoMerge: true, mergeQueueRequired: false, complete: true });
    github({ AgentHostPullRequestMergeability: () => mergeability({}, { autoMergeRequest: null }) });
    expect((await githubPullRequests().mergeability?.(page, core, 'gho_x', '/tmp'))?.autoMerge).toBe(false);
  });

  it('a queued pull request carries its queue entry', async () => {
    github({ AgentHostPullRequestMergeability: () => mergeability({ mergeQueue: { id: 'MQ' } }, { mergeQueueEntry: { id: 'E', state: 'AWAITING_CHECKS', position: 2, estimatedTimeToMerge: 600 } }) });
    const read = await githubPullRequests().mergeability?.(page, core, 'gho_x', '/tmp');
    expect(read).toMatchObject({ mergeQueueRequired: true, mergeQueueEntry: { state: 'AWAITING_CHECKS', position: 2, estimatedTimeToMerge: 600 } });
    expect(read?.mergeQueueRemoval).toBeUndefined();
  });

  const removed = (reason: string) => mergeability({ mergeQueue: { id: 'MQ' } }, {
    timelineItems: { nodes: [{ __typename: 'RemovedFromMergeQueueEvent', id: 'R1', createdAt: '2026-11-02T00:00:00Z', reason, actor: { login: 'someone' }, beforeCommit: { oid: 'group1' } }] },
  });
  const group = {
    'repos/softov/ahpd/commits/group1/check-runs?filter=latest&per_page=100': { check_runs: [
      { id: 1, name: 'queue-only', status: 'completed', conclusion: 'failure' }, { id: 2, name: 'ok', status: 'completed', conclusion: 'success' },
    ] },
    'repos/softov/ahpd/commits/group1/status?per_page=100': { statuses: [] },
  };

  it('a removal names its reason and the merge group\'s failed checks, read once', async () => {
    const calls = github({ AgentHostPullRequestMergeability: () => removed('FAILED_CHECKS') }, group);
    const port = githubPullRequests();
    const first = await port.mergeability?.(page, core, 'gho_x', '/tmp');
    expect(first?.mergeQueueRemoval).toMatchObject({ id: 'R1', reason: 'failed_checks', mergeGroupSha: 'group1' });
    expect(first?.mergeQueueRemoval?.failedChecks?.map((check) => check.name)).toEqual(['queue-only']);
    await port.mergeability?.(page, core, 'gho_x', '/tmp');
    expect(calls.filter((call) => call.includes('group1/check-runs'))).toHaveLength(1);
    // A manual removal names who, and reads no checks.
    github({ AgentHostPullRequestMergeability: () => removed('MANUAL') });
    const manual = await githubPullRequests().mergeability?.(page, core, 'gho_x', '/tmp');
    expect(manual?.mergeQueueRemoval).toMatchObject({ reason: 'manual', removedBy: 'someone' });
    expect(manual?.mergeQueueRemoval?.failedChecks).toBeUndefined();
    // A merge also leaves the queue; it is not a removal.
    github({ AgentHostPullRequestMergeability: () => removed('MERGED') });
    expect((await githubPullRequests().mergeability?.(page, core, 'gho_x', '/tmp'))?.mergeQueueRemoval).toBeUndefined();
  });

  it('the read of the merge group\'s checks repeats while they run, and after five minutes', async () => {
    let at = 0;
    let running = true;
    const calls = github({ AgentHostPullRequestMergeability: () => removed('FAILED_CHECKS') }, {
      ...group,
      get 'repos/softov/ahpd/commits/group1/status?per_page=100'() {
        return { statuses: running ? [{ context: 'late', state: 'pending' }] : [] };
      },
    });
    const port = githubPullRequests({ now: () => at });
    const reads = () => calls.filter((call) => call.includes('group1/check-runs')).length;
    await port.mergeability?.(page, core, 'gho_x', '/tmp');
    await port.mergeability?.(page, core, 'gho_x', '/tmp');
    expect(reads()).toBe(2);
    running = false;
    await port.mergeability?.(page, core, 'gho_x', '/tmp');
    await port.mergeability?.(page, core, 'gho_x', '/tmp');
    expect(reads()).toBe(3);
    at = 5 * 60_000 + 1;
    await port.mergeability?.(page, core, 'gho_x', '/tmp');
    expect(reads()).toBe(4);
  });

  it('asks again without the merge queue where GitHub does not know it, and says so', async () => {
    const calls = github({ AgentHostPullRequestMergeability: (variables) => {
      if (variables.baseBranch !== undefined) throw new Error('unreachable');
      return mergeability({});
    } });
    // The first query is refused by the fake as GraphQL errors; the second has no base branch.
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      const body = JSON.parse(init?.body ?? '{}') as { variables: Record<string, unknown> };
      calls.push(url);
      return body.variables.baseBranch !== undefined
        ? { ok: true, status: 200, json: async () => ({ errors: [{ message: 'Field mergeQueue does not exist' }] }) }
        : answered(mergeability({}));
    });
    const read = await githubPullRequests().mergeability?.(page, core, 'gho_x', '/tmp');
    expect(read).toMatchObject({ viewerCanMerge: true, complete: false });
    expect(read?.mergeQueueRequired).toBeUndefined();
  });

  it('the REST fallback stays incomplete and grants no merge', async () => {
    github({}, { 'repos/softov/ahpd/pulls/9': { mergeable: false, mergeable_state: 'dirty', auto_merge: { enabled_by: {} }, base: { repo: { permissions: { push: true } } } } });
    const read = await githubPullRequests().mergeability?.(page, core, 'gho_x', '/tmp');
    expect(read).toEqual({
      mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY', viewerCanMerge: false, allowedMergeMethods: [], autoMerge: true, mergeQueueRequired: false, complete: false,
    });
  });

  it('a single sign-on refusal of any fragment names its page', async () => {
    const sso = 'https://github.com/orgs/softov/sso?authorization_request=1';
    vi.stubGlobal('fetch', async () => ({
      ok: false, status: 403,
      headers: { get: (name: string) => name.toLowerCase() === 'x-github-sso' ? `required; url=${sso}` : null },
      json: async () => ({}), text: async () => '',
    }));
    const port = githubPullRequests();
    const refused = { name: 'GitHubSsoRefusal', organization: 'softov', ssoPage: sso };
    await expect(port.core?.(page, 'gho_x', '/tmp')).rejects.toMatchObject(refused);
    await expect(port.reviewThreads?.(page, core, 'gho_x', '/tmp')).rejects.toMatchObject(refused);
    await expect(port.checks?.(page, core, 'gho_x', '/tmp')).rejects.toMatchObject(refused);
    await expect(port.mergeability?.(page, core, 'gho_x', '/tmp')).rejects.toMatchObject(refused);
  });
});
