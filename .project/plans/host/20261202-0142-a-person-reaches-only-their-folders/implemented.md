---
title: A person reaches only their folders - implemented
date: 2026-12-03
refs:
  - git://88eed9c18
  - "[code://packages/sdk/src/host/reach.ts](../../../../packages/sdk/src/host/reach.ts)"
  - "[code://packages/sdk/src/host/resourcemethods.ts](../../../../packages/sdk/src/host/resourcemethods.ts)"
  - "[code://packages/sdk/src/access/users.ts](../../../../packages/sdk/src/access/users.ts)"
  - "[code://packages/server/src/commands/options.ts](../../../../packages/server/src/commands/options.ts)"
---

A host now chooses how much of the disk a connection reaches, with the setting `fileAccess`: `full` or `controlled`.
Under `controlled`, the default, a person reaches only the daemon's `paths` and the `folders` of their roles, teams, projects and own record.
Root and plugins reach the whole disk, and a host with no users file stays as it was.

## What was built

- [`code://packages/sdk/src/host/reach.ts`](../../../../packages/sdk/src/host/reach.ts) - `reaches(principal, path)`, which resolves links and `..` before it compares.
- [`code://packages/sdk/src/host/resourcemethods.ts`](../../../../packages/sdk/src/host/resourcemethods.ts) - every `resource*` command and `file:` watch asks `reaches` first, and a refusal is `-32009`.
  A parent of the folders lists only the entries on the way down, which is what VS Code's folder dialog walks.
- The files `sessionmethods.ts`, `terminals.ts`, `attachments.ts`, `chatactions.ts` and `vscodemethods.ts` in `packages/sdk/src/host/` hold the named paths.
  A session folder, a terminal `cwd`, an attachment and a worktree disk-usage request stay in the person's folders.
- [`code://packages/sdk/src/access/users.ts`](../../../../packages/sdk/src/access/users.ts) - the principal answers `folders`.
- [`code://packages/server/src/commands/options.ts`](../../../../packages/server/src/commands/options.ts) - the option `fileAccess` and the flag `--file-access`.
  `ahpd configure` asks for the value, and the start line tells an existing host.
- A member's `defaultDirectory` is their own first folder.
- `docs/sdk/RESOURCES.md`, `docs/server/USERS.md` and `docs/updates/v0_17.md` name file access.

## Verified

- `file-access.test.ts` (new), `users.test.ts`, `users-read-census.test.ts` and `server-configure.test.ts`.
- The sdk and server suites pass.
- The folder dialog was recorded over `--wire` on 2026-12-02.
- A re-test with a VS Code window as a member remains for the reviewer.

## Departures from the plan

- none

## Left for later

- The final verification checklist runs by hand against a real host.
