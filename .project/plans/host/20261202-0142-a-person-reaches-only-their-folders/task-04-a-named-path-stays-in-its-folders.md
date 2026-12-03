---
title: A named path stays in its folders
status: todo
depends: [task-03-a-file-command-stays-in-its-folders.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1468-L1473](../../../../packages/sdk/src/host/sessionmethods.ts#L1468-L1473) - `createSession`'s folders"
  - "[code://packages/sdk/src/host/terminals.ts#L771-L773](../../../../packages/sdk/src/host/terminals.ts#L771-L773) - `createTerminal`'s cwd"
  - "[code://packages/sdk/src/host/attachments.ts#L124](../../../../packages/sdk/src/host/attachments.ts#L124) - an attachment's file"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L252-L260](../../../../packages/sdk/src/host/vscodemethods.ts#L252-L260) - `measureWorktreeDiskUsage`"
---

## Objective

Under `controlled`, a session's folders, a terminal's cwd, an attached file and a measured worktree must be inside the person's folders.

## Files

- `UPDATE: packages/sdk/src/host/sessionmethods.ts:1468-1473` - `createSession` asks `reaches` for each folder.
- `UPDATE: packages/sdk/src/host/terminals.ts:771-773` - `createTerminal` asks it for `cwd`, and for HOME when no `cwd` is given.
- `UPDATE: packages/sdk/src/host/attachments.ts:124` - a file attachment asks it.
- `UPDATE: packages/sdk/src/host/vscodemethods.ts:252-260` - `measureWorktreeDiskUsage` asks it.
- `UPDATE: packages/sdk/test/file-access.test.ts` - the cases in *Validation*.

## Steps

1. Ask `reaches` for each working folder of `createSession`, and refuse the session when one is outside.
2. Ask it for a terminal's `cwd`.
3. Start a terminal with no `cwd` in the person's first folder when HOME is outside.
4. Ask it for each file attachment before the read.
5. Ask it for the folder `measureWorktreeDiskUsage` names.
6. Use the refusal of task 03 in each case.

## Validation

- The host refuses a session in `/` and starts one in `/srv/app`.
- The host refuses a terminal in `/etc`, and opens one with no `cwd` in `/srv/app` when HOME is outside.
- The host refuses an attachment of `/etc/hostname`.
- `node tools/test-run.mjs packages/sdk/test/file-access.test.ts` passes.

## Resume
