---
title: A removed workspace detaches its sessions
domain: host
status: active
priority: low
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-chats-folders-change-and-each-folder-has-its-own-git.md
  - "[code://packages/sdk/src/sessions/remotesession.ts#L37-L38](../../../../packages/sdk/src/sessions/remotesession.ts#L37-L38) - `MULTI_ROOT_META`, the multi-root record"
  - "[code://packages/sdk/src/types/sessions.ts#L100-L110](../../../../packages/sdk/src/types/sessions.ts#L100-L110) - `MultiRoot`, which holds the workspace file"
  - "[code://packages/sdk/src/types/sessions.ts#L494-L498](../../../../packages/sdk/src/types/sessions.ts#L494-L498) - the store's `multiRoot` and `setMultiRoot`"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L160-L170](../../../../packages/sdk/src/host/vscodemethods.ts#L160-L170) - the `vscode/*` methods, where the new one goes"
  - "[code://packages/sdk/src/host/gate.ts#L71-L118](../../../../packages/sdk/src/host/gate.ts#L71-L118) - each `vscode/*` method's grant"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostExtensionProtocol.ts#L310-L316 - the params of `vscode/detachSessionsFromWorkspace`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2629-L2660 - the detach, its catalogue pass and its partial failure
---

## Goal

When a person removes a multi-root workspace in VS Code, its sessions on ahpd stop naming it.
ahpd serves `vscode/detachSessionsFromWorkspace`, which a window from VS Code main calls on each host.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "detachSessionsFromWorkspace" packages` - nothing.

### Runtime path

```
window removes a workspace -> vscode/detachSessionsFromWorkspace {workspaceFiles} -> each loaded and stored session with a matching multiRoot -> record removed -> session/metaChanged -> {sessions}
```

### Gaps

- ahpd has no detach method, so a window's call is method-not-found and nothing is detached.

## Answers

| What | Source | Task |
| --- | --- | --- |
| ahpd serves `vscode/detachSessionsFromWorkspace` on direct connections | Softov, 2026-12-01, in the brief | 01 |
| It removes `_meta.multiRoot` from loaded and stored sessions that record one of the files, and answers `{sessions}` | Softov, 2026-12-01, in the brief | 01 |
| The sessions keep their folders | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2629-L2660 | 01 |
| A session that fails keeps its record; the call detaches the others, then rejects | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2629-L2660 | 01 |
| Workspace files are compared as the host's file system compares paths | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2629-L2660 | 01 |
| The method is behind `session:folders` | (defaulted: the grant on the multi-root folder actions it undoes) | 01 |
| A relayed connection is refused: one a hub or an outer host carries, over stdio or a node's own token, answered `-32600` | Softov, 2026-12-02: "Both"; https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L4412-L4417 | 01 |

## Proposed architecture

- **Data flow** - the method reads every session's record from the store, and clears the matching ones with `setMultiRoot`.
- **Event flow** - each loaded session that changed sends `session/metaChanged`.
- **Layer responsibilities** - sdk host: the method and its grant.
- **Source-of-truth files** - [`code://packages/sdk/src/host/vscodemethods.ts`](../../../../packages/sdk/src/host/vscodemethods.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - detach-sessions-from-a-workspace](task-01-detach-sessions-from-a-workspace.md) | done | - |

## Risks and tradeoffs

- A 1.148 window never calls it. - A window from VS Code main does, on remote hosts too.

## Resume state

- **Done so far:** [task-01-detach-sessions-from-a-workspace.md](task-01-detach-sessions-from-a-workspace.md) - the method, the `session:folders` grant, the relayed marker on stdio and node connections, the docs line, and `packages/sdk/test/detach-workspace.test.ts`.
- **Next action:** nothing left to build; the reviewer runs the sdk suite and `check-windows`.
- **Open questions:** none.
- **Watch out for:** the refusal is checked after the params on a relayed call, so a malformed call there answers `-32602`; a stored session that is not loaded changes in the store only, with no notification.

## Final verification checklist

- [ ] Two sessions on one workspace file are detached by one call, and keep their folders.
- [ ] A call over a relayed connection is refused.
- [ ] The sdk suite passes, and `check-windows` passes.
