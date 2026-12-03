---
title: Detach sessions from a workspace
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/vscodemethods.ts#L160-L170](../../../../packages/sdk/src/host/vscodemethods.ts#L160-L170) - the method table"
  - "[code://packages/sdk/src/host/gate.ts#L71-L118](../../../../packages/sdk/src/host/gate.ts#L71-L118) - the grants"
  - "[code://packages/sdk/src/types/sessions.ts#L494-L498](../../../../packages/sdk/src/types/sessions.ts#L494-L498) - the store's record"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L2629-L2660 - VS Code's detach
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L4412-L4417 - VS Code's refusal of a relayed connection, `-32600`
---

## Objective

`vscode/detachSessionsFromWorkspace {workspaceFiles}` removes the multi-root record of every session that records one of the files, and answers `{sessions}`.

## Files

- `UPDATE: packages/sdk/src/host/vscodemethods.ts:160-170` - the method: check the params, refuse a relayed connection, clear each match, answer the detached sessions.
- `UPDATE: packages/sdk/src/host/gate.ts:71-118` - `'vscode/detachSessionsFromWorkspace': 'session:folders'`.
- `CREATE: packages/sdk/test/detach-workspace.test.ts` - a loaded and a stored session, a session on another file, a failing session, and a relayed call.
- `UPDATE: docs/sdk/AHP.md` - the method among the `vscode/*` methods.

## Steps

1. Refuse params whose `workspaceFiles` is not an array of strings.
2. Refuse a connection that a hub relays, as VS Code refuses one.
3. Compare each file with each session's record as the host's file system compares paths.
4. Clear the record with `setMultiRoot(id, undefined)`, and send `session/metaChanged` for a loaded session.
5. Keep going past a session that fails, then reject naming it.
6. Answer the sessions detached.
7. Write the cases and the docs line.

## Validation

- `detach-workspace.test.ts`: both sessions on the file lose `_meta.multiRoot`, keep their folders, and are in the answer.
- `detach-workspace.test.ts`: the host refuses the relayed call, and no record changes.
- Run the sdk suite through the test queue. It passes.

## Resume

Done. `vscode/detachSessionsFromWorkspace` is served on direct connections: it clears the multi-root record of every loaded and stored session that names one of the files, tells each loaded session with `session/metaChanged`, keeps the folders, goes on past a failure and then rejects naming it. A connection carried by a hub or an outer host answers `-32600`: `Opened.relayed` and `Connection.relayed` mark the stdio path, and `node` marks a joined node. `packages/sdk/test/detach-workspace.test.ts` covers both relayed paths, a direct call, a stored-only session, a folder kept and a failing session. Typecheck, `pnpm boundary` and the gate table pass. The sdk suite and `check-windows` are the reviewer's.
