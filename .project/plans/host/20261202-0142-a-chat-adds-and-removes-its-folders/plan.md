---
title: A chat adds and removes its folders
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-chats-folders-change-and-each-folder-has-its-own-git.md
  - "[code://packages/sdk/src/host/actions.ts#L203-L217](../../../../packages/sdk/src/host/actions.ts#L203-L217) - the two chat folder actions, refused"
  - "[code://packages/sdk/src/host/chatactions.ts#L1214-L1293](../../../../packages/sdk/src/host/chatactions.ts#L1214-L1293) - the session folder actions, from an editor window, in a session of one chat"
  - "[code://packages/sdk/src/host/gate.ts#L210-L236](../../../../packages/sdk/src/host/gate.ts#L210-L236) - `session:folders` and `chat:folders`"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L155-L165](../../../../packages/sdk/src/host/sessionmethods.ts#L155-L165) - `beside`, a chat's folders after its first"
  - "[code://packages/sdk/src/types/sessions.ts#L123-L180](../../../../packages/sdk/src/types/sessions.ts#L123-L180) - `StoredChat`, which keeps no folders"
  - "[code://packages/sdk/src/host/root.ts#L370-L372](../../../../packages/sdk/src/host/root.ts#L370-L372) - `multipleWorkingDirectories` with `immutablePrimary`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13440-L13460 - a client's chat folder action, run as one step and followed by `session/chatUpdated`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13508-L13525 - the session folder actions, from the Agents window for any session with a workspace
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13560-L13616 - the checks on a chat's folders
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L17810-L17814 - the clients VS Code lets change a session's folders
---

## Goal

A client adds a session's folder to one chat and removes it again, as VS Code's host now allows.
A VS Code Agents window, ahpw and any other client with the grant can also add a folder to the session first.
The agent of that chat works in its new folders from its next turn.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "chat/workingDirectorySet" packages/sdk/src` - refused in `actions.ts`, mapped in `gate.ts`.

### Runtime path

```
session/workingDirectorySet (session) -> chat/workingDirectorySet (chat) -> checks under the folder lock -> chat folders stored -> session/chatUpdated -> backend started again at the next turn
```

### Gaps

- Both chat folder actions are refused.
- The session folder actions come from an editor window only, in a session of one chat with no worktree.
- A chat's folders are not stored.

## Answers

| What | Source | Task |
| --- | --- | --- |
| ahpd takes `chat/workingDirectorySet` and `chat/workingDirectoryRemoved` with VS Code's checks, behind `chat:folders` and the ownership check | Softov, 2026-12-01, in the brief | 01 |
| The chat actions come from any client, as VS Code checks no client kind on them | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13440-L13460 | 01 |
| An added folder must be a folder of the session; the primary folder is never removed; a chat keeps one folder | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13560-L13616 | 01 |
| A chat that inherits the session's folders gets them as its own first | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13440-L13460 | 01 |
| A chat's folders are stored on its chat record, and `session/chatUpdated` says them | (defaulted: the chat record is what a restart reads back) | 01 |
| The chat's backend starts again in its new folders at its next turn | [code://packages/sdk/src/host/chatactions.ts#L1276-L1284](../../../../packages/sdk/src/host/chatactions.ts#L1276-L1284) | 01 |
| A change runs under the chat catalogue lock, then the folder lock, as one step with the host's own folder changes | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L13560-L13616 | 01 |
| A VS Code Agents window may send the session folder actions for any session with a workspace | Softov, 2026-12-01: "Yes, as VS Code" | 02 |
| Any client with `session:folders` may send the session folder actions | Softov, 2026-12-01: "Any client with the grant" | 02 |
| A client that is not an editor window gets the Agents window's rule: any session with a workspace | (defaulted: the answer's option says such a client adds a folder and gives it to one chat) | 02 |
| A worktree session's primary folder stays pinned | (defaulted: ahpd advertises `immutablePrimary`, [code://packages/sdk/src/host/root.ts#L370-L372](../../../../packages/sdk/src/host/root.ts#L370-L372)) | 02 |

## Proposed architecture

- **Data flow** - a client's action is checked in `chatactions.ts`, stored on the chat record, and applied to `beside` for the next start.
- **Event flow** - the action, then `session/chatUpdated` with the chat's folders.
- **Layer responsibilities** - sdk host: checks, locks, store and restart.
- **Source-of-truth files** - [`code://packages/sdk/src/host/chatactions.ts`](../../../../packages/sdk/src/host/chatactions.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-client-changes-a-chats-folders](task-01-a-client-changes-a-chats-folders.md) | done | - |
| [02 - session-folder-actions-widen](task-02-session-folder-actions-widen.md) | done | 01 |

## Risks and tradeoffs

- ahpd takes session folder actions from clients VS Code does not name. - The grant and the ownership check still bound them.
- Plan [isolate-session-takes-its-folders](../20261202-0142-isolate-session-takes-its-folders/plan.md) changes the same `beside` map. - Whichever goes second reads the other's change.

## Resume state

- **Done so far:** task 01, a client's chat folder actions with their checks, storage, `session/chatUpdated` and the chat's next-turn restart; task 02, session folder actions from an Agents window or any client with `session:folders`, with an editor window held to its own rule.
- **Next action:** none. Both tasks are done and the plan waits for review.
- **Open questions:** none.
- **Watch out for:** an ACP agent has no `multipleDirectories`, so its sessions keep refusing folder actions; that is outside this plan. Task 01's *Resume* records two `NEEDS VS CODE TEXT` notes for wording it could not check.

## Final verification checklist

- [ ] A client adds a session folder to one chat, and that chat's next turn runs with it.
- [ ] Removing a chat's primary folder is refused.
- [ ] A chat's folders survive a restart.
- [ ] An Agents window and ahpw can add a folder to a session with two chats.
- [ ] The sdk suite passes, and `check-windows` passes.
