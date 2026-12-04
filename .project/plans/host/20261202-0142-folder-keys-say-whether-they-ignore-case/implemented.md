---
title: Folder keys say whether they ignore case - implemented
date: 2026-12-02
refs:
  - git://fd2ac34f24211a06486df9bb9c577b069e721dba
  - "[code://packages/sdk/src/resources/fileuri.ts](../../../../packages/sdk/src/resources/fileuri.ts)"
  - "[code://packages/sdk/src/host/facts.ts](../../../../packages/sdk/src/host/facts.ts)"
  - "[code://packages/sdk/test/folder-keys.test.ts](../../../../packages/sdk/test/folder-keys.test.ts)"
---

A session's folder keys now match what a VS Code window derives on any OS.
Every session with a folder says how its keys compare.

## What was built

- [`code://packages/sdk/src/resources/fileuri.ts`](../../../../packages/sdk/src/resources/fileuri.ts) - a folder key is VS Code's `URI.toString` of the folder, through the `URI` class already in the sdk.
- A character outside the unreserved set is encoded. A drive letter is lower case with its colon as `%3A`. The path keeps its case.
- Every session with a folder carries `vscode.workingDirectoryKeyPolicy: matchCase`, VS Code's key and value at `9f04a0193e28`.
- [`code://packages/sdk/src/host/facts.ts`](../../../../packages/sdk/src/host/facts.ts) - `githubData` is keyed by that key, and `workingDirectoryKeys` maps the folder string to it.
- A chat's scope id is the SHA-1 of its sorted, distinct keys.
- [`code://docs/sdk/SESSIONS.md`](../../../../docs/sdk/SESSIONS.md), [`code://docs/sdk/AHP.md`](../../../../docs/sdk/AHP.md) and [`code://docs/updates/v0_17.md`](../../../../docs/updates/v0_17.md) say so.

## Verified

- New `folder-keys.test.ts` covers spaces, `#`, `( ) @ :`, case kept and a Windows drive.
- `host-github.test.ts`, `host-snapshots.test.ts` and `host-catalogue.test.ts` pass.
- The sdk, server and computer suites pass.
- `check-windows` was not run.
- The expected strings in `folder-keys.test.ts` come from the vendored `packages/sdk/src/vscode/uri.ts`, not from VS Code's own `uri.test.ts`.

## Departures from the plan

- The policy key on every session's `_meta` met three test files that expected none.
- The protocol's own cases now compare a session without the host's own key. `sessions.test.ts` and `session-import.test.ts` expect it.
- `host-snapshots.test.ts` and `host-catalogue.test.ts` got the key in their expected maps.
- The `githubFacts` comment in `host.ts` and the pull request row in `docs/sdk/AHP.md` named the folder's `file://` URI as the key. Both now name the key VS Code derives.

## Left for later

- The expected `URI.toString` strings are not checked against VS Code's `uri.test.ts` - see [deferred.md](deferred.md).
