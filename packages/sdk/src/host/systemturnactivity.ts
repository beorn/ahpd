/**
 * The `_meta` key a repair turn's message carries, as VS Code marks its Agent
 * Merge turn so the session summary can name it while it runs.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/systemTurnActivity.ts#L31-L63
 */
export const AGENT_MERGE_META_KEY = 'vscode.chat.agentMerge';

/**
 * The activity label of one Agent Merge repair turn, in VS Code's words.
 *
 * One repair names it; several name the pull request, since the turn is doing
 * more than one thing. Ported from `systemTurnActivity.ts`.
 */
export const agentMergeActivity = (actions: readonly string[]): string => {
  const one = actions[0];
  if (actions.length !== 1 || one === undefined) return 'Agent Merge: Fixing Pull Request...';
  switch (one) {
    case 'fixCI': return 'Agent Merge: Fixing CI...';
    case 'addressReviews': return 'Agent Merge: Addressing Review Feedback...';
    case 'resolveConflicts': return 'Agent Merge: Resolving Conflicts...';
    default: return 'Agent Merge: Fixing Pull Request...';
  }
};
