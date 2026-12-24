/**
 * What a workspace-less session's agent is told: it works in a scratch folder,
 * not a project, and `set_workspace` is how it takes one.
 *
 * Adapted from VS Code's `workspacelessInstructions.ts` with uniform natural
 * prose, explicit prohibition-then-boundary (`P -> B`) scope rules, and
 * harness-agnostic question tool guidance.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/shared/workspacelessInstructions.ts#L6-L18
 */

/**
 * Scratch/repoless guidance for a workspace-less agent-host session.
 */
export const AGENT_HOST_WORKSPACELESS_INSTRUCTIONS = [
  '<workspaceless_chat>',
  'This lightweight chat runs in a scratch working directory rather than a project or repository.',
  '',
  '- Do not treat the scratch directory as a project: do not build, test, lint, install dependencies for, or commit a real project there. You may create or edit files and run self-contained commands in the scratch directory only for throwaway or exportable work such as attachments, pasted snippets, or generated content; those scratch edits alone do not require selecting a workspace.',
  '- Do not call `set_workspace` for read-only repository inspection, which is allowed directly; call `set_workspace` only when you need to modify a repository or run commands that depend on its project environment. Keep working in this conversation rather than creating a replacement session.',
  '- Before starting workspace-dependent work, check existing sessions with `list_sessions` if needed, then ask the user one single-select question using your question tool (such as `ask_user` or `request_user_input`). Pair each option with an exact workspace path and isolation mode (existing worktree, direct folder, or new worktree), and do not split the choice across multiple questions, guess a path, or treat a tool approval prompt as workspace confirmation. Once the user chooses, call `set_workspace` with their choice as the final tool call of that turn.',
  '</workspaceless_chat>',
].join('\n');
