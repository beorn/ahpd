---
title: A removed workspace detaches its sessions - implemented
date: 2026-12-02
refs:
  - git://c29b0f793c071225f8ad3a4f682a59c2cea5ac49
  - "[code://packages/sdk/src/host/vscodemethods.ts](../../../../packages/sdk/src/host/vscodemethods.ts)"
  - "[code://packages/sdk/src/host/gate.ts](../../../../packages/sdk/src/host/gate.ts)"
  - "[code://packages/sdk/test/detach-workspace.test.ts](../../../../packages/sdk/test/detach-workspace.test.ts)"
---

When a person removes a multi-root workspace in VS Code, its sessions on ahpd stop naming it.
ahpd serves `vscode/detachSessionsFromWorkspace`, which a window from VS Code main calls on each host.

## What was built

- [`code://packages/sdk/src/host/vscodemethods.ts`](../../../../packages/sdk/src/host/vscodemethods.ts) - the method clears the multi-root record of every loaded and stored session that names one of the files.
- Each loaded session hears `session/metaChanged`. The folders stay. A failure does not stop the rest, and the method then rejects naming it.
- [`code://packages/sdk/src/host/gate.ts`](../../../../packages/sdk/src/host/gate.ts) - the method needs the `session:folders` grant.
- A connection carried by a hub or an outer host answers `-32600`. `Opened.relayed` and `Connection.relayed` mark the stdio path, and `node` marks a joined node.
- `docs/sdk/AHP.md` and `docs/updates/v0_17.md` say so.

## Verified

- `detach-workspace.test.ts` covers both relayed paths, a direct call, a stored-only session, a folder kept and a failing session.
- Typecheck, `pnpm boundary` and the gate table pass.
- The sdk suite and `check-windows` were left to the reviewer.

## Departures from the plan

- None.

## Left for later

- Nothing.
