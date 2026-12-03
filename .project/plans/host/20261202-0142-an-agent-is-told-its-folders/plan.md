---
title: An agent is told its folders
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-a-chat-adds-and-removes-its-folders/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-chats-folders-change-and-each-folder-has-its-own-git.md
  - "[code://packages/sdk/src/host/tooling.ts#L3186-L3320](../../../../packages/sdk/src/host/tooling.ts#L3186-L3320) - `turnInstructions`, the block and the told state"
  - "[code://packages/sdk/src/types/agent.ts#L464-L472](../../../../packages/sdk/src/types/agent.ts#L464-L472) - `instructions` on a turn"
  - "[code://packages/sdk/src/host/history.ts#L592-L600](../../../../packages/sdk/src/host/history.ts#L592-L600) - where a chat is truncated"
  - "[code://packages/agent-claude/src/session/query.ts#L517](../../../../packages/agent-claude/src/session/query.ts#L517) - Claude gets the extra folders as `additionalDirectories`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/workingDirectoriesContext/workingDirectoriesContextContribution.ts#L45-L200 - the `<working_directories>` instruction and when it is sent
---

## Goal

Each chat with more than one folder tells its agent the folder list, in VS Code's `<working_directories>` block.
Each folder carries its Git root and GitHub repository, or "Not a Git repository."
The agent reads which folders are shared checkouts before it changes them.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "working_directories" packages` - nothing.
- The Claude CLI 2.1.322 binary lists "Additional working directories:" in its environment block, with no Git root and no GitHub repository.

### Runtime path

```
turn starts -> chat has 2+ folders and the list is not told yet -> roots resolved, 4 at a time -> <working_directories> in the turn's instructions -> told once the turn reached the agent
```

### Gaps

- No turn tells its agent the folder list with Git facts.
- `turnInstructions` is per session, not per chat.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Each chat with more than one folder tells its agent `<working_directories>` in VS Code's words, through the turn's instructions | Softov, 2026-12-01, in the brief | 01 |
| It is sent on the first turn, after a folder change, and after a truncation | Softov, 2026-12-01, in the brief | 01 |
| A list counts as told once its turn reached the agent; a chat with one folder gets nothing | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/workingDirectoriesContext/workingDirectoriesContextContribution.ts#L45-L200 | 01 |
| Paths are JSON-quoted with `<` and `>` escaped; at most four roots are resolved at a time | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/workingDirectoriesContext/workingDirectoriesContextContribution.ts#L45-L200 | 01 |
| Every agent gets the block, Claude too, although the CLI lists the paths in its own words | (defaulted: VS Code's contribution is the same for every agent) | 01 |

## Proposed architecture

- **Data flow** - `turnInstructions` takes the chat, reads its folders, and adds the block when the list differs from the last one told.
- **State flow** - the last list told is held per chat in memory. A truncation or a restart clears it.
- **Layer responsibilities** - sdk host: the block and when it is sent.
- **Source-of-truth files** - [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-turn-says-the-working-directories](task-01-a-turn-says-the-working-directories.md) | done | - |

## Risks and tradeoffs

- Claude sees the paths twice, in the CLI's block and in this one. - This one adds the Git facts of each folder.

## Resume state

- **Done so far:** [task-01-a-turn-says-the-working-directories.md](task-01-a-turn-says-the-working-directories.md) is done. The block, the roots four at a time, the told state and the truncation clears are in. 8 tests pass; `tsc` and `boundary` are clean.
- **Next action:** The reviewer runs the sdk suite and commits; the plan stays `active` until they mark it.
- **Open questions:** none.
- **Watch out for:** a turn that never reached the agent leaves the list untold. VS Code's block has two more lines, a shared checkout's `(shared checkout, not isolated)` mark with its sentence that points at `isolate_session` with the folder's path, and the in-place sentence under `worktreeFolders: all`. Both are left out until `host/20261202-0142-isolate-session-takes-its-folders` gives `isolate_session` its folders (task 01) and the `worktreeFolders` key (task 04): today's `isolate_session` takes no arguments, so the sentence would send the agent to a call that fails (review, 2026-12-02).

## Final verification checklist

- [x] A chat with two folders gets the block on its first turn and not on its second.
- [x] After a folder change or a truncation, the next turn gets the block again.
- [x] A chat with one folder never gets it.
- [ ] The sdk suite passes.
