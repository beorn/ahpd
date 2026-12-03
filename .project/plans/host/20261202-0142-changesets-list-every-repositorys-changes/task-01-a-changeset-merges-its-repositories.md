---
title: A changeset merges its repositories
status: done
depends: []
layer: "sdk host, sdk sessions"
refs:
  - "[code://packages/sdk/src/host/changesets.ts#L88-L140](../../../../packages/sdk/src/host/changesets.ts#L88-L140) - `dirOf` and the catalogue"
  - "[code://packages/sdk/src/sessions/changes.ts#L910-L925](../../../../packages/sdk/src/sessions/changes.ts#L910-L925) - one folder's read"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentChangesetFolderFailuresMeta.ts#L6-L50 - the failure key's shape
---

## Objective

A changeset of a session of several folders holds the rows of every repository in them, read within VS Code's bounds.

## Files

- `UPDATE: packages/sdk/src/host/changesets.ts:88-140` - the repositories of the session's folders, nested ones included; a merged read; the failures key.
- `UPDATE: packages/sdk/src/sessions/changes.ts:910-925` - an operation on a row runs in the row's repository.
- `CREATE: packages/sdk/test/changes-repositories.test.ts` - two repositories, one failing, and seventeen.

## Steps

1. List the session's repositories from the Git state of each folder, the nested ones included.
2. Read at most 16 of them, five diffs at a time.
3. Merge the rows by URI, so two repositories never share a row.
4. Leave a repository that fails out, and name it under `vscode.changesetFolderFailures` by changeset URI.
5. Fail the changeset only when every repository failed.
6. Run an operation on a row in the repository the row came from.
7. Write the cases.

## Validation

- `changes-repositories.test.ts`: Uncommitted lists the files of both repositories.
- `changes-repositories.test.ts`: the failures key names a broken repository, and the other's rows show.
- `changes-repositories.test.ts`: the seventeenth repository is not read.
- Run the sdk suite through the test queue. It passes.

## Resume
