---
title: A skill completion is a link to its file - implemented
date: 2026-12-02
refs:
  - git://04a5d03ad44384ea41c145fa68ed726b564663f7
  - "[code://packages/sdk/src/host/sessionmethods.ts](../../../../packages/sdk/src/host/sessionmethods.ts)"
  - "[code://packages/sdk/src/resources/attachments.ts](../../../../packages/sdk/src/resources/attachments.ts)"
---

A skill whose `SKILL.md` the host knows is now offered to VS Code as a link to that file, not as a command.
A sent skill link names a skill, so the host does not copy or read it as a file.

## What was built

- [`code://packages/sdk/src/host/sessionmethods.ts`](../../../../packages/sdk/src/host/sessionmethods.ts) - the completion answers a skill in VS Code's resource shape: `{ type: 'resource', uri, label: '/name', displayKind: 'skill' }`.
- `description` and `argumentHint` go in `_meta` when the skill has them. The insert text always ends in a space.
- A skill with no file (an `agent-builtin:` one) and every other command keep the command shape. The deprecated `_meta.uri` is never sent.
- [`code://packages/sdk/src/resources/attachments.ts`](../../../../packages/sdk/src/resources/attachments.ts) - a sent attachment with `displayKind: 'skill'` is not copied or read as a file.
- [`code://packages/sdk/src/host/attachments.ts`](../../../../packages/sdk/src/host/attachments.ts) - the host side of the same skip.
- [`code://docs/sdk/AHP.md`](../../../../docs/sdk/AHP.md) - describes the shape.

## Verified

- Typecheck, the boundary check, the server suite and the sdk suite pass.
- [`code://packages/sdk/test/attachments.test.ts`](../../../../packages/sdk/test/attachments.test.ts) and [`code://packages/sdk/test/host-attachments.test.ts`](../../../../packages/sdk/test/host-attachments.test.ts) cover the shape, a skill with neither field, and the skip.
- `changes-refresh.test.ts` failed once under load and passes alone.
- The checks against a VS Code window stay open in the plan's final checklist.

## Departures from the plan

- The insert text and the empty `_meta` follow VS Code's provider. A case covers a skill with neither field.
- The tests' teardowns use `clearFolder`.

## Left for later

- ahpw reads completions in the command shape only, so its `/` menu loses the skills until it reads the resource shape - see [deferred.md](deferred.md).
