---
title: A folder's ask rule outranks Allow All - implemented
date: 2026-12-02
refs:
  - git://293b9b664
  - "[code://packages/sdk/src/types/users.ts](../../../../packages/sdk/src/types/users.ts)"
  - "[code://packages/sdk/src/access/people.ts](../../../../packages/sdk/src/access/people.ts)"
  - "[code://packages/sdk/src/host/permissions.ts](../../../../packages/sdk/src/host/permissions.ts)"
  - "[code://packages/sdk/src/host/spawn.ts](../../../../packages/sdk/src/host/spawn.ts)"
---

A person's ask rule on a folder or a file now outranks every Allow All.
A tool call on that path asks the session's owner each time, and no global or session grant answers it.
A Claude session is handed the same rules at start.

## What was built

- [`code://packages/sdk/src/types/users.ts`](../../../../packages/sdk/src/types/users.ts) - a role, team, project or person record holds `folders` and `ask`.
  An `ask` entry is `folder:<path>` or `file:<path>`.
  A malformed one is logged once and dropped.
- [`code://packages/sdk/src/access/users.ts`](../../../../packages/sdk/src/access/users.ts) - the users file writes `roles` as a list of records with an `id`, and still reads the map form.
  A role in the list overrides a built-in role of the same `id`.
- [`code://packages/sdk/src/access/people.ts`](../../../../packages/sdk/src/access/people.ts) - `askRules` on a principal joins the rules of its roles, teams, projects and own record.
- [`code://packages/sdk/src/host/permissions.ts`](../../../../packages/sdk/src/host/permissions.ts) and [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - a path the owner's rules name, matched by real path, is a managed ask before auto-approval.
  The question offers Allow Once and Skip, and keeps no grant.
  A deny still refuses first, and under `managedRules: handed` the host checks none of it.
- A Claude session gets the rules at start as managed `Read` and `Write` ask rules after the operator's, written as `//<path>`.
- `docs/sdk/USERS.md`, `docs/server/USERS.md` and `docs/updates/v0_17.md` describe the list form and the ask rules.

## Verified

- Four cases in `users.test.ts`, seven in the new `ask-rules.test.ts`, and one in `agent-claude-managed.test.ts`.
- The sdk, agent-claude, server and computer suites pass.

## Departures from the plan

- A Windows path is handed to Claude as written, such as `Read(C:\x/**)`, since `agent-claude/src/managed.ts` reads only POSIX paths.
  Whether Claude on Windows reads that form is not checked.
  The host's own check covers Windows either way.

## Left for later

- The final verification checklist runs by hand on a real host.
