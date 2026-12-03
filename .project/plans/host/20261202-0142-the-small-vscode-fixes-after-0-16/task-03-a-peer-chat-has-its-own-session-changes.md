---
title: A peer chat has its own Session Changes
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/changesets.ts#L757-L770](../../../../packages/sdk/src/host/changesets.ts#L757-L770) - `chatCatalogueOf`, with no Session Changes"
  - "[code://UPSTREAM.md#L221](../../../../UPSTREAM.md#L221) - the Pass 6 box"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/changesetUri.ts#L418-L428 - peer chats advertise their own entry
  - git://88ff9e3b9f5 - VS Code's change, its changeset service and coordinator
---

## Objective

A chat that is not the session's default advertises its own Session Changes, scoped to the edits made in that chat, before This Turn.

## Files

- `UPDATE: packages/sdk/src/host/changesets.ts:757-770` - add the chat's own Session Changes entry for a peer chat.
- `UPDATE: packages/sdk/src/host/changesets.ts` - compute that entry from the chat's own checkpoints.
- `UPDATE: UPSTREAM.md:221` - tick the box.
- `UPDATE: packages/sdk/test/` - the chat changesets suite; find it with `rg -ln "chatCatalogueOf|compare-turns" packages/sdk/test`.

## Steps

1. Read `agentHostChangesetService.ts` in VS Code's `88ff9e3b9f5` to see how it scopes a peer chat.
2. Add `session` to a peer chat's order, before `turn`, as VS Code's catalogue puts it.
3. Compute it from the chat's first turn's checkpoint to its latest, not from the session's.
4. Leave the default chat's catalogue as it is.

## Validation

- A peer chat that edited one file lists Session Changes with that file only.
- The default chat's catalogue stays as it was.
- The conformance test passes.

## Resume

Built.
Step 1 read `agentHostChangesetService.ts` at `88ff9e3b9f5`: `_refreshChatSessionChangeset` computes a chat's Session Changes from the chat's tracked edits through `fileEditTracker`.
A checkout is the working tree every chat shares and attributes nothing to one chat.
So the entry is computed from the chat's tracked edits across its turns, not from checkpoints.
`CHAT_SESSION_SCOPE` is the scope prefix a source is asked under, in `packages/sdk/src/types/changes.ts`.
`ChangesetSource.observe` takes the chat's id, and `gitChanges` records the same turn under it.
`changesetAt` reads a chat's `session` entry as `chat-session/<chat>` while the owner stays the session.
`stateOf` and `capturedFor` answer that scope from the chat's own tracked files.
`review` remembers a tick on that entry under the chat, as its rows are minted.
`chatCatalogueOf` puts `session` before `turn` for a peer chat and leaves it off the default chat.
The test is in `packages/sdk/test/chat-changesets.test.ts`: the peer chat lists its own Session Changes with only its own file, and the default chat's list is unchanged.
The conformance test and that test file pass, as do `tsc --noEmit` and `pnpm boundary`.
