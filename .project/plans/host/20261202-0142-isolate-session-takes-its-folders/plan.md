---
title: isolate_session takes the folders it moves
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-a-host-tool-words-its-own-question/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/isolate-session-takes-the-folders-it-moves.md
  - "[code://packages/sdk/src/tools/session.ts#L875-L914](../../../../packages/sdk/src/tools/session.ts#L875-L914) - `isolate_session`, which takes no arguments and one folder"
  - "[code://packages/sdk/src/host/tooling.ts#L2560-L2575](../../../../packages/sdk/src/host/tooling.ts#L2560-L2575) - `setWorkspace`, the move kept until the turn ends"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1320-L1375](../../../../packages/sdk/src/host/lifecycle.ts#L1320-L1375) - `moveChatWorkspace`, which drops the chat's other folders"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1801-L1804](../../../../packages/sdk/src/host/lifecycle.ts#L1801-L1804) - `treesOf`: a chat's tree is kept among the session's additional worktrees"
  - "[code://packages/sdk/src/host/sessionconfig.ts#L101-L115](../../../../packages/sdk/src/host/sessionconfig.ts#L101-L115) - `isolation`, with no `worktreeFolders`"
  - "[code://packages/sdk/src/host/common.ts#L123-L127](../../../../packages/sdk/src/host/common.ts#L123-L127) - `HOSTS_OWN`, the session config keys the host takes"
  - "[code://packages/sdk/src/host/facts.ts#L470-L500](../../../../packages/sdk/src/host/facts.ts#L470-L500) - the session summary's `_meta`, where the worktree list goes"
  - "[code://UPSTREAM.md#L38](../../../../UPSTREAM.md#L38) - Pass 8, the open `isolate_session` box"
  - plans/host/20261110-0813-an-agent-isolates-its-chat/plan.md - the built plan, read against VS Code `171e90619`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/sessionIsolationTools.ts#L38-L140 - the tool, its checks, its answers and its question
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sessionConfigKeys.ts#L40-L48 - `worktreeFolders`, `primary` or `all`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2051-L2125 - with `all`, the first send makes a worktree for each other Git folder
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/sessionState.ts#L2203-L2227 - `vscode.isolatedChatWorktrees`
---

## Goal

`isolate_session` takes VS Code's `folders` input, so an agent that follows VS Code's description is not refused.
The chat's own folder moves the chat to a new worktree, and other folders get worktrees of their own.
The session summary lists the worktrees made for chats that moved alone.
A session config key makes a worktree for every Git folder at the first send.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "worktreeFolders|isolatedChatWorktrees" packages` - nothing.
- `rg "limit|8" sessionIsolationTools.ts` at VS Code `9f04a0193e28` - no limit of eight checkouts; lookups run five at a time.

### Runtime path

```
isolate_session { folders } -> checks -> moves kept until the turn ends -> cutTree per checkout -> chat folders replaced -> additionalWorktrees -> summary _meta
first send with worktreeFolders: all -> a tree for each other Git folder
```

### Gaps

- The tool refuses any argument, and needs a chat in exactly one folder.
- A moved chat loses its other folders.
- No `worktreeFolders`, and no `vscode.isolatedChatWorktrees`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| `isolate_session` takes a required `folders` array with VS Code's description, checks, refusals and answers | Softov, 2026-12-01, in the brief | 01 |
| The question uses VS Code's title and sentence, and hides the raw input | Softov, 2026-12-01: "yes, VS Code's sentence" | 01 |
| The chat's main folder in `folders` moves the chat to a new worktree, as today | Softov, 2026-12-01, in the brief | 02 |
| Other folders in `folders` get worktrees after the turn ends; folders of one checkout share one | Softov, 2026-12-01, in the brief | 02 |
| A moved chat keeps the folders it did not pass | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/sessionIsolationTools.ts#L38-L65 | 02 |
| A folder's tree is kept among the session's additional worktrees, and removed with the session | [code://packages/sdk/src/host/lifecycle.ts#L1801-L1804](../../../../packages/sdk/src/host/lifecycle.ts#L1801-L1804) | 02 |
| Repository lookups run five at a time; trees are made one at a time | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2051-L2125 | 02, 04 |
| The summary lists in `_meta['vscode.isolatedChatWorktrees']` the trees made for chats that moved alone | Softov, 2026-12-01, in the brief | 03 |
| `worktreeFolders` is `primary` (default) or `all`, offered unless the session is known to start with fewer than two folders | Softov, 2026-12-01, in the brief | 04 |
| With worktree isolation and `all`, the first send makes a tree for each other Git folder; a folder that fails stays in place | Softov, 2026-12-01, in the brief | 04 |
| The tool stays deferred, top-level only, and offered where `multipleDirectories` is set | [code://packages/sdk/src/tools/session.ts#L885-L894](../../../../packages/sdk/src/tools/session.ts#L885-L894) | 01 |

## Proposed architecture

- **Data flow** - the tool turns `folders` into one move and a list of other folders, kept with the turn as `setWorkspace` keeps a move.
- **State flow** - each tree is recorded in `additionalWorktrees`; the chat's folder list replaces each moved folder by its tree.
- **Layer responsibilities** - sdk tools: input and checks · sdk host: the moves, the config key and the summary.
- **Source-of-truth files** - [`code://packages/sdk/src/host/lifecycle.ts`](../../../../packages/sdk/src/host/lifecycle.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - isolate-session-takes-folders](task-01-isolate-session-takes-folders.md) | done | - |
| [02 - other-folders-get-worktrees](task-02-other-folders-get-worktrees.md) | done | 01 |
| [03 - the-summary-lists-chat-worktrees](task-03-the-summary-lists-chat-worktrees.md) | done | 02 |
| [04 - worktree-folders-all-on-first-send](task-04-worktree-folders-all-on-first-send.md) | done | 02 |

## Risks and tradeoffs

- Several trees at once take time after the turn. - The chat shows progress per tree, as VS Code's does.
- Plan [a-chat-adds-and-removes-its-folders](../20261202-0142-a-chat-adds-and-removes-its-folders/plan.md) changes the same chat folder lists. - Whichever goes second reads the other's change to `moveChatWorkspace`.

## Resume state

- **Done so far:** task 01: `isolate_session` takes `folders`, with VS Code's description, refusals, answers and display; the host lists the folders the chat can pass. Task 02: after the turn, each other checkout gets one tree and each folder moves into its tree; the chat keeps the folders it did not pass, and a failed cut stays in place. Task 03: every tree a chat's move made is marked with that chat, the session summary lists the marks in `vscode.isolatedChatWorktrees`, and a chat moved to another session takes its marks with it.
- Task 04: `worktreeFolders` is offered unless the session is known to start with fewer than two folders. With worktree isolation and `all`, the first send cuts a tree for each other Git checkout, and a failed cut stays in place.
- **Next action:** every task is done, and the plan stays `active` for the reviewer.
- **Open questions:** none.
- **Watch out for:** the brief *session-tools-at-their-limit-ask-the-person* changes `deferLoading` in the same file.

## Final verification checklist

- [ ] `isolate_session` with the chat's folder moves the chat, and with another folder moves only that folder.
- [ ] A call with no `folders`, a folder twice, or a folder the chat cannot move is refused with the list of folders it can pass.
- [ ] The summary lists a chat's tree in `vscode.isolatedChatWorktrees`.
- [ ] `worktreeFolders: all` gives every Git folder a tree at the first send.
- [ ] Archive and removal take every tree the session made.
- [ ] The sdk suite passes, and `check-windows` passes.
