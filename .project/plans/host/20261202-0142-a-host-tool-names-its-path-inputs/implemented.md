---
title: A host tool names its path inputs - implemented
date: 2026-12-03
refs:
  - git://7d3802433a0b7f5d6eac771f377bb4cda4d8407e
  - git://57794706dcf665b76e6021f6f47aff7a9f99a36a
  - "[code://packages/sdk/src/host/toolpaths.ts](../../../../packages/sdk/src/host/toolpaths.ts)"
  - "[code://packages/sdk/src/host/tooling.ts](../../../../packages/sdk/src/host/tooling.ts)"
  - "[code://packages/sdk/test/tool-path-inputs.test.ts](../../../../packages/sdk/test/tool-path-inputs.test.ts)"
---

A host tool now declares the inputs that hold a path.
A call from a bounded role is held to the folders its owner reaches, before the tool runs.

## What was built

- [`code://packages/sdk/src/types/host.ts`](../../../../packages/sdk/src/types/host.ts) - `HostToolCommon.paths`, the inputs that hold a path, dotted for a nested one such as `scope.folder`.
- [`code://packages/sdk/src/host/toolpaths.ts`](../../../../packages/sdk/src/host/toolpaths.ts) - reads the declared inputs off a call and asks `mustReach`.
- [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - a declared path under an ask rule makes the call a managed ask, even under Allow All.
- [`code://packages/sdk/src/tools/session.ts`](../../../../packages/sdk/src/tools/session.ts) - `create_session` declares `workspace`, and `namesFolders` for a project name.
- [`code://packages/sdk/src/tools/comments.ts`](../../../../packages/sdk/src/tools/comments.ts) - the five comment tools declare `resource`, and `addComment` also `resourceUri`.
- `ahp_resource` declares `uri`, `set_workspace` declares `workspaceFolder`, `plan_create` and `plan_list` declare `scope.folder`, and `task_add` and `task_set` declare `folder`.
- A plugin's tool declares its own inputs through the same field.
- A `file:` URI is read as its path, and a URI of another scheme is left alone.
- A relative path is refused by the name of its input, for a caller the host bounds.
- A session tool is held to the session owner's folders, and a sessionless tool to the caller's.
- `HostToolCommon.namesFolders` lists the inputs whose relative value the tool resolves itself.
  `ToolCall.reach(path)` then holds the folder the tool resolved.

## Verified

- `tool-path-inputs.test.ts` is new.
  `file-access.test.ts`, `ask-rules.test.ts`, `sessiontools.test.ts` and the read census changed.
- PR #642 reports `packages/sdk` 5939 passing before the review fix, and the five touched files passing after it.
  `packages/tasks` has 70 and `packages/bot` 289.
- PR #658 reports `packages/sdk` 5972, `packages/server` 2145 and `packages/tasks` 70.
  tsc and the boundary check are clean.

## Departures from the plan

- Fail closed - the first build treated a session whose owner this process had not met as root.
  After a restart, an agent's session ran before its owner connected again, so its calls were unbounded.
  The owner is now read from the users file, and an owner it does not name, such as a removed person, reaches no folder.
  A new case restores a session on a second host with a root connection.
- A relative `workspace` of `create_session` was first refused for a member under `controlled`, though it can be a project name.
  PR #658 answered "Resolve, then check": `namesFolders` lets the relative value through, and `ToolCall.reach` holds the folder it resolved.
- The bot's `workspace` is a field of a bot's record and not of a tool, so it declares nothing.
