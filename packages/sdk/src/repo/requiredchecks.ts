import { pullRequestCheckState } from '../types/github.js';
import type { PullRequestCheck, PullRequestChecks, PullRequestCheckSuite } from '../types/github.js';

/**
 * The checks of a pull request, classified by what its base branch requires.
 *
 * Moved from Agent Merge so the checks a surface lists and the checks the
 * repair turn acts on come out of one rule.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestRequiredChecks.ts#L132-L261
 */

/** The checks the pull request's base branch requires, classified. */
export type RequiredChecks =
  | { kind: 'ready'; failed: PullRequestCheck[]; pending: boolean; missing: string[] }
  | { kind: 'indeterminate'; reason: string };

/** A check suite that has not reported yet, as a check that is still pending. */
const unreportedSuiteCheck = (suite: PullRequestCheckSuite): PullRequestCheck => ({
  id: `suite:${suite.id}`,
  name: suite.name,
  type: 'checkRun',
  ...(suite.status !== undefined ? { status: suite.status } : {}),
  ...(suite.conclusion !== undefined ? { conclusion: suite.conclusion } : {}),
});

/** The counted checks that failed, and whether any counted check is pending or a required check is missing. */
const summarizeChecks = (checks: PullRequestCheck[], missing: string[]): { failed: PullRequestCheck[]; pending: boolean } => ({
  failed: checks.filter((check) => pullRequestCheckState(check) === 'failed'),
  pending: missing.length > 0 || checks.some((check) => pullRequestCheckState(check) === 'pending'),
});

/**
 * The checks Agent Merge acts on, as VS Code's classifier finds them.
 *
 * A required check counts, and so does every check it needs while it has not
 * finished, so a failure surfaces before the gate reports. Once a required
 * check has finished, its own result decides: an aggregate gate may tolerate
 * the failure of a job it needs. A required check that has not reported is
 * pending. When the base requires no check at all every check counts,
 * including a check suite that has not reported yet, and a refused suites
 * read keeps the checks pending while the known failures are still repaired.
 */
export const classifyChecks = (checks: PullRequestChecks): RequiredChecks => {
  if (!checks.requirednessComplete) return { kind: 'indeterminate', reason: 'required check classification is incomplete' };
  if (checks.checks.some((check) => check.required === undefined)) return { kind: 'indeterminate', reason: 'a check has unknown requiredness' };
  const required = new Set(checks.requiredContexts ?? []);
  for (const check of checks.checks) if (check.required === true) required.add(check.name);
  if (required.size === 0) {
    const counted = [
      ...checks.checks,
      ...checks.expectedSuites.filter((suite) => !suite.checkRunsReported).map(unreportedSuiteCheck),
    ];
    const { failed, pending } = summarizeChecks(counted, []);
    return { kind: 'ready', failed, pending: pending || !checks.expectedSuitesComplete, missing: [] };
  }
  const counted = new Set<PullRequestCheck>();
  const missing: string[] = [];
  for (const name of required) {
    const own = checks.checks.filter((check) => check.name === name && check.required !== false);
    for (const check of own) counted.add(check);
    if (own.length > 0 && own.every((check) => pullRequestCheckState(check) !== 'pending')) continue;
    if (own.length === 0) missing.push(name);
    for (const check of checks.checks) {
      if (check.requiredBy?.includes(name) === true) counted.add(check);
    }
  }
  return { kind: 'ready', ...summarizeChecks(checks.checks.filter((check) => counted.has(check)), missing), missing };
};

/**
 * The checks a surface lists: every reported check, each suite that has not
 * reported as `suite:<id>`, and each required check that never reported as a
 * status context `required:<name>`, `EXPECTED`, so it reads as pending.
 */
export function listedChecks(checks: PullRequestChecks): PullRequestCheck[] {
  const listed = [...checks.checks, ...checks.expectedSuites.filter((suite) => !suite.checkRunsReported).map(unreportedSuiteCheck)];
  const classified = classifyChecks(checks);
  if (classified.kind === 'ready') {
    for (const name of classified.missing) {
      listed.push({ id: `required:${name}`, name, type: 'statusContext', status: 'EXPECTED', required: true });
    }
  }
  return listed;
}
