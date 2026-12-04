---
title: Changesets list every repository's changes - implemented
date: 2026-12-02
refs:
  - git://6cabdc82b3fde81ab772c834244c230cc31d7254
  - "[code://packages/sdk/src/host/changesets.ts](../../../../packages/sdk/src/host/changesets.ts) - the merge of every repository"
---

The Uncommitted, Branch and turn changesets of a session of several folders now list the changes of every repository in them.
A repository that fails is left out and named, and the changeset fails only when none can be read.

## What was built

- [`code://packages/sdk/src/host/changesets.ts`](../../../../packages/sdk/src/host/changesets.ts) - reads every repository a session's folders hold, nested ones included. It reads at most 16, five at a time, and merges rows by URI.
- A repository that throws or answers nothing is named under `vscode.changesetFolderFailures`. The entry carries VS Code's sentence, and the error under `detail`, cut to 1024 characters.
- [`code://packages/sdk/src/host/resourcemethods.ts`](../../../../packages/sdk/src/host/resourcemethods.ts) - an operation on a row runs in the row's repository, its nonce re-read included.
- [`code://packages/sdk/src/host/snapshots.ts`](../../../../packages/sdk/src/host/snapshots.ts) - snapshots read the merged state.

## Verified

- [`code://packages/sdk/test/changes-repositories.test.ts`](../../../../packages/sdk/test/changes-repositories.test.ts) is the new test file.
- Typecheck, boundary, and the sdk, server and computer suites passed before the rebase. After it, typecheck and the changes, working set and chat changesets files pass.

## Departures from the plan

- The failure entries first carried the raw error as their `message`. The review changed them to VS Code's sentence with the error as `detail`, checked against `agentHostChangesetService.ts` at `5df8174c8510`.

## Left for later

- The session catalogue takes its scopes from the first folder - see [deferred.md](deferred.md).
