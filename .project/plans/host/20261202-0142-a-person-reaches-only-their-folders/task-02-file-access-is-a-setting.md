---
title: File access is a setting
status: todo
depends: [task-01-a-record-names-its-folders.md]
layer: "server"
refs:
  - "[code://packages/server/src/commands/options.ts#L640-L646](../../../../packages/server/src/commands/options.ts#L640-L646) - the `paths` option, the shape to copy"
  - "[code://packages/server/src/commands/configure.ts#L539-L543](../../../../packages/server/src/commands/configure.ts#L539-L543) - configure's folder questions"
  - "[code://packages/server/src/commands/run.ts#L2356-L2404](../../../../packages/server/src/commands/run.ts#L2356-L2404) - the announcement"
---

## Objective

The daemon takes `fileAccess`, `full` or `controlled`, default `controlled`, and hands it to the host.
`ahpd configure` asks for it, and the start says it.

## Files

- `UPDATE: packages/server/src/commands/options.ts:640-646` - the `fileAccess` option and its `--file-access` flag.
- `UPDATE: packages/sdk/src/types/host.ts` - `HostOptions.fileAccess`.
- `UPDATE: packages/server/src/commands/configure.ts:539-543` - a question for `fileAccess` after the folders, on a host with a users file.
- `UPDATE: packages/server/src/commands/run.ts:2356-2404` - a start line with the mode and each person's folder count.
- `UPDATE: CHANGELOG.md` - the release note.
- `UPDATE: packages/server/test/server-configure.test.ts` - the configure case.

## Steps

1. Declare `fileAccess` with the values `full` and `controlled`, default `controlled`.
2. Refuse any other value at start, naming the two.
3. Pass it to `createHost` as `HostOptions.fileAccess`.
4. Ask for it in `ahpd configure` when the host has a users file.
5. Print `file access: controlled` and each person's folder count, on a host with a users file.
6. Print `file access: full` on such a host when the operator set it.
7. Write the release note: a host with users moves to `controlled`, and `--file-access full` keeps today's reach.

## Validation

- A case: `--file-access full` and `fileAccess: "controlled"` reach `HostOptions`.
- A case: a bad value stops the start with the two values named.
- `server-configure.test.ts` answers the new question.
- `node tools/test-run.mjs packages/server/test/server-configure.test.ts` passes.

## Resume
