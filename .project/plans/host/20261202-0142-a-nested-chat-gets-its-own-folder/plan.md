---
title: A nested chat gets its own folder
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-chats-folders-change-and-each-folder-has-its-own-git.md
  - "[code://packages/sdk/src/tools/session.ts#L975-L978](../../../../packages/sdk/src/tools/session.ts#L975-L978) - `create_session` refuses `workspace` with `currentSession`"
  - "[code://packages/sdk/src/types/host.ts#L1946-L1955](../../../../packages/sdk/src/types/host.ts#L1946-L1955) - the tools' `createChat`, which takes no workspace"
  - "[code://packages/sdk/src/host/chatworkspace.ts#L13-L87](../../../../packages/sdk/src/host/chatworkspace.ts#L13-L87) - a chat's own workspace on `createChat`, `vscode.chatWorkspace`"
  - git://dcbea54e48f9 - VS Code's `create_session` gives a nested chat its own folder, also from a quick chat
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/sessionServerTools.ts#L918-L933 - `create_session` with `currentSession` and a `workspace`
---

## Goal

An agent's `create_session` with `relationship: "currentSession"` can give the new chat a folder of its own.
The folder is added to the session and given to the new chat only, through the chat workspace path `createChat` already has.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "resourceInputs" packages/sdk/src` - nothing; beorn's `1088714a0` declares `workspace` on the whole tool, and plan [a-host-tool-names-its-path-inputs](../20261202-0142-a-host-tool-names-its-path-inputs/plan.md) brings it.

### Runtime path

```
create_session { relationship: currentSession, workspace } -> checks -> createChat with a folder workspace -> session folder added -> new chat in that folder
```

### Gaps

- `create_session` refuses `workspace` with `currentSession`.
- The tools' `createChat` takes no workspace.

## Answers

| What | Source | Task |
| --- | --- | --- |
| `create_session` with `currentSession` takes a `workspace` where the agent has `multipleDirectories` | Softov, 2026-12-01, in the brief | 01 |
| The new chat gets the folder through the chat workspace path `createChat` already has | Softov, 2026-12-01, in the brief | 01 |
| The folder must be a plain absolute file URI, with no query or fragment, and not a scratch folder | Softov, 2026-12-01, in the brief | 01 |
| It works from a workspace-less quick chat too | git://dcbea54e48f9 | 01 |
| `worktree` stays refused with `currentSession` | [code://packages/sdk/src/tools/session.ts#L975-L978](../../../../packages/sdk/src/tools/session.ts#L975-L978) | 01 |

## Proposed architecture

- **Data flow** - the tool passes `{ kind: 'folder', uri }` to the tools' `createChat`, which hands it to the chat workspace path.
- **Layer responsibilities** - sdk tools: input and checks · sdk host: `createChat` with a workspace.
- **Source-of-truth files** - [`code://packages/sdk/src/tools/session.ts`](../../../../packages/sdk/src/tools/session.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - create-session-takes-a-workspace](task-01-create-session-takes-a-workspace.md) | done | - |

## Risks and tradeoffs

- An agent can bring any folder into its session. - The trust question and, after the access plans, the role's folders still bound it.

## Resume state

- **Done so far:** task-01 is done. A `currentSession` chat can take a folder where the agent has `multipleDirectories`. The folder joins the session, and only the new chat works in it. A scratch folder, a relative path and a URI with a query or a fragment are refused.
- **Next action:** review the change and close the plan.
- **Open questions:** none.
- **Watch out for:** `tools/session.ts` is also changed by the isolate plan and by plan [a-session-tool-at-its-limit-asks](../20261202-0142-a-session-tool-at-its-limit-asks/plan.md).

## Final verification checklist

- [ ] A `currentSession` call with a folder makes a chat working in that folder, and the session lists it.
- [ ] A scratch folder, a relative path and a URI with a query are refused.
- [ ] The sdk suite passes, and `check-windows` passes.
