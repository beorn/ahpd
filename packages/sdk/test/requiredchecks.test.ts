import { describe, expect, it } from 'vitest';
import { classifyChecks, listedChecks } from '../src/repo/requiredchecks.js';
import type { PullRequestCheck, PullRequestChecks } from '../src/types/github.js';

/*
 * The checks of a pull request, classified by what its base requires.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/common/pullRequestRequiredChecks.test.ts#L159-L195
 */

const run = (name: string, conclusion: string | undefined, extra: Partial<PullRequestCheck> = {}): PullRequestCheck => ({
  id: name, name, type: 'checkRun', status: conclusion === undefined ? 'in_progress' : 'completed', ...(conclusion !== undefined ? { conclusion } : {}), ...extra,
});

const checksOf = (checks: PullRequestCheck[], more: Partial<PullRequestChecks> = {}): PullRequestChecks => ({
  checks, requirednessComplete: true, expectedSuites: [], expectedSuitesComplete: true, ...more,
});

describe('required checks', () => {
  it('a required check\'s dependencies count until it finishes', () => {
    const waiting = checksOf([
      run('gate', undefined, { required: true }),
      run('unit', 'failure', { required: false, requiredBy: ['gate'] }),
      run('lint', 'failure', { required: false }),
    ], { requiredContexts: ['gate'] });
    const unfinished = classifyChecks(waiting);
    expect(unfinished).toMatchObject({ kind: 'ready', pending: true });
    expect(unfinished.kind === 'ready' && unfinished.failed.map((check) => check.name)).toEqual(['unit']);
    // Once the gate has finished its own result decides, and a tolerated failure of a job it needs is not counted.
    const finished = classifyChecks(checksOf([
      run('gate', 'success', { required: true }),
      run('unit', 'failure', { required: false, requiredBy: ['gate'] }),
    ], { requiredContexts: ['gate'] }));
    expect(finished).toEqual({ kind: 'ready', failed: [], pending: false, missing: [] });
  });

  it('every check counts when the base requires none', () => {
    const none = classifyChecks(checksOf([run('a', 'failure', { required: false }), run('b', 'success', { required: false })], {
      expectedSuites: [{ id: '9', name: 'Actions', status: 'queued', checkRunsReported: false }],
    }));
    expect(none).toMatchObject({ kind: 'ready', pending: true, missing: [] });
    expect(none.kind === 'ready' && none.failed.map((check) => check.name)).toEqual(['a']);
  });

  it('names a required check that never reported, as pending', () => {
    expect(classifyChecks(checksOf([run('build', 'success', { required: true })], { requiredContexts: ['build', 'deploy'] })))
      .toEqual({ kind: 'ready', failed: [], pending: true, missing: ['deploy'] });
  });

  it('says it cannot tell when requiredness is unknown', () => {
    expect(classifyChecks(checksOf([run('a', 'success')], { requirednessComplete: false }))).toMatchObject({ kind: 'indeterminate' });
    expect(classifyChecks(checksOf([run('a', 'success')]))).toMatchObject({ kind: 'indeterminate' });
  });
});

describe('the list of checks a surface shows', () => {
  it('shows the required check that never reported as required:<name>, EXPECTED and pending', () => {
    const listed = listedChecks(checksOf([run('build', 'success', { required: true })], {
      requiredContexts: ['build', 'deploy'],
      expectedSuites: [{ id: '7', name: 'Other app', checkRunsReported: false }, { id: '8', name: 'Actions', checkRunsReported: true }],
    }));
    expect(listed.map((check) => check.id)).toEqual(['build', 'suite:7', 'required:deploy']);
    expect(listed.at(-1)).toEqual({ id: 'required:deploy', name: 'deploy', type: 'statusContext', status: 'EXPECTED', required: true });
  });
});
