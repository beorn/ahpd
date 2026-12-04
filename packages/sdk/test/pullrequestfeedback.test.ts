import { describe, expect, it } from 'vitest';
import { isCopilotReviewAuthor, isPullRequestFeedbackAuthor } from '../src/repo/pullrequestfeedback.js';

/*
 * Whose feedback counts, case for case after VS Code's test.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/test/common/pullRequestFeedback.test.ts#L15-L23
 */
describe('whose feedback on a pull request counts', () => {
  it('counts an owner, a member and a collaborator, in any case', () => {
    for (const authorAssociation of ['OWNER', 'MEMBER', 'COLLABORATOR', 'member']) {
      expect(isPullRequestFeedbackAuthor({ author: 'someone', authorAssociation })).toBe(true);
    }
  });

  it('does not count a contributor, a first timer, an outsider or nobody', () => {
    for (const authorAssociation of ['CONTRIBUTOR', 'FIRST_TIMER', 'FIRST_TIME_CONTRIBUTOR', 'NONE', undefined]) {
      expect(isPullRequestFeedbackAuthor({ author: 'someone', ...(authorAssociation !== undefined ? { authorAssociation } : {}) })).toBe(false);
    }
    expect(isPullRequestFeedbackAuthor(undefined)).toBe(false);
  });

  it('counts the Copilot account by id and the Copilot reviewers by login, with or without [bot]', () => {
    expect(isPullRequestFeedbackAuthor({ authorId: '175728472' })).toBe(true);
    expect(isPullRequestFeedbackAuthor({ author: 'Copilot' })).toBe(true);
    expect(isPullRequestFeedbackAuthor({ author: 'copilot-pull-request-reviewer[bot]' })).toBe(true);
    expect(isPullRequestFeedbackAuthor({ author: 'copilot-cloner' })).toBe(false);
    expect(isCopilotReviewAuthor('')).toBe(false);
    expect(isCopilotReviewAuthor(undefined)).toBe(false);
  });

  it('does not count another bot', () => {
    expect(isPullRequestFeedbackAuthor({ author: 'github-actions[bot]', authorAssociation: 'NONE' })).toBe(false);
  });
});
