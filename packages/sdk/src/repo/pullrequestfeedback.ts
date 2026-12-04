import type { PullRequestFeedbackComment } from '../types/github.js';

/**
 * Whose feedback on a pull request counts.
 *
 * VS Code's rule: a maintainer (an OWNER, MEMBER or COLLABORATOR of the
 * repository), the Copilot review account, or a Copilot reviewer by login.
 * An outsider's comment does not, so a stranger cannot start a repair turn.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestFeedback.ts#L8-L19
 */
const MAINTAINER_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const COPILOT_REVIEWER_LOGINS = new Set(['copilot', 'copilot-pull-request-reviewer']);
const COPILOT_ACCOUNT_ID = '175728472';

export function isCopilotReviewAuthor(login: string | undefined): boolean {
  return login !== undefined && login !== '' && COPILOT_REVIEWER_LOGINS.has(login.toLowerCase().replace(/\[bot\]$/, ''));
}

/** The author of one comment, review or thread comment, as far as GitHub named them. */
export type FeedbackActor = Pick<PullRequestFeedbackComment, 'author' | 'authorAssociation' | 'authorId'>;

export function isPullRequestFeedbackAuthor(actor: FeedbackActor | undefined): boolean {
  return actor !== undefined
    && (MAINTAINER_ASSOCIATIONS.has(actor.authorAssociation?.toUpperCase() ?? '')
      || actor.authorId === COPILOT_ACCOUNT_ID
      || isCopilotReviewAuthor(actor.author));
}
