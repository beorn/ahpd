---
title: A file on Uncommitted offers one Discard Changes
domain: host
status: built
priority: low
created: 2026-12-08
revalidated: 2026-12-08
problems:
  - problems/a-changed-file-offers-discard-changes-twice.md
changes:
  - specs/git-and-changes.md
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L649-L663](../../../../packages/sdk/src/sessions/changes.ts#L649-L663) - `DISCARD`, the id kept for ahpapp, declared on `resource` and `changeset`"
  - "[code://packages/sdk/src/sessions/changes.ts#L665-L683](../../../../packages/sdk/src/sessions/changes.ts#L665-L683) - `DISCARD_CHANGES_GIT`, the file act on Uncommitted under the same label"
  - "[code://packages/sdk/src/sessions/changes.ts#L2936-L2943](../../../../packages/sdk/src/sessions/changes.ts#L2936-L2943) - the Uncommitted list that offers both"
  - "[code://packages/sdk/src/host/resourcemethods.ts#L458-L475](../../../../packages/sdk/src/host/resourcemethods.ts#L458-L475) - the host refuses a target whose kind is not in the operation's scopes"
  - "[code://packages/sdk/test/changes-review.test.ts#L314-L347](../../../../packages/sdk/test/changes-review.test.ts#L314-L347) - the test that offers both and restores a file with either"
  - "[code://packages/sdk/test/changes-uris.test.ts#L561-L583](../../../../packages/sdk/test/changes-uris.test.ts#L561-L583) - two cases that invoke `discard` on one file"
  - "[code://docs/sdk/SESSIONS.md#L178](../../../../docs/sdk/SESSIONS.md#L178) - says Uncommitted offers `discard-changes` beside `discard`"
  - "[code://docs/sdk/AHP.md#L1013-L1019](../../../../docs/sdk/AHP.md#L1013-L1019) - says `discard` puts a file or the whole changeset back to HEAD"
  - "[code://.project/specs/git-and-changes.md#L37](../../../specs/git-and-changes.md#L37) - lists the operations of every changeset"
  - "[code://docs/updates/v0_17.md#L17](../../../../docs/updates/v0_17.md#L17) - the note about Uncommitted and the Working Set"
  - https://github.com/ahpio/ahpapp/blob/edd4e3a99839d1cd4a9373c515d75c2541aec237/src/changeset-ops.ts#L145-L182 - ahpapp builds a file's list from `resource` scopes and sends no target for a `changeset` one
  - https://github.com/ahpio/ahpapp/blob/edd4e3a99839d1cd4a9373c515d75c2541aec237/src/components/ChangesView.tsx#L536-L539 - a file's operation is chosen from `operationsFor(state, row.uri)`, so `discard` is not in a file menu
---

## Goal

A file on a session's Uncommitted changeset shows one Discard Changes button, and it is `discard-changes`.
The whole changeset keeps `discard`, the id ahpapp was written against.
Nothing on the Working Set, This Turn or Session Changes moves.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `c622e3700`, and ahpapp at `edd4e3a`.

### Searches performed

- `rg -n "discard" packages/sdk/src/sessions/changes.ts` - `DISCARD` is declared once and offered only on `uncommitted`.
- `rg -n "operationsFor|invocationFor" /github/ahpapp` at `edd4e3a` - a file's list is filtered by its `resource` scope, and a `changeset` operation is invoked with no target.
- `rg -n "discard-changes" docs .project/specs` - two docs pages and the spec name the pair.

### Runtime path

```
client subscribes <session>/changeset/uncommitted -> host operationsOf -> source.operations
  -> [COMMIT, DISCARD, DISCARD_CHANGES_GIT, STAGE, UNSTAGE] -> client filters by scopes
  -> a file's menu draws every operation whose scopes hold resource
invokeChangesetOperation -> host checks target.kind against the operation's scopes -> source.invoke
```

### Gaps

- `DISCARD` declares `resource`, so a client that lists a file's operations draws it beside `DISCARD_CHANGES_GIT`, under the same label.
- The test in `changes-review.test.ts` pins the pair and restores a file with either id.
- Two cases in `changes-uris.test.ts` invoke `discard` on one file.
- ahpapp at `edd4e3a` does not invoke `discard` with a file target.
  `targetKind` reads an operation that has `changeset` as a changeset operation.
  A file menu keeps only `resource` ones. Its changeset buttons invoke with no target.

## Answers

| What | Source | Task |
| --- | --- | --- |
| On Uncommitted, `discard` is offered on the whole changeset only, so a file shows one Discard Changes and it is `discard-changes` | Softov, 2026-12-08: "Host: discard on changeset only" | 01 |
| ahpapp is not changed; a client that sends `discard` with a file target is refused by the host | Softov, 2026-12-08, on the risk option A carries | 01 |

## Proposed architecture

- **Data flow** - `DISCARD` declares `scopes: ['changeset']`; the host copies that list to the wire, and a client's file list holds only `discard-changes`.
- **Event flow** - no action changes; the same `changeset/operationsChanged` list carries the shorter scopes.
- **State flow** - no state changes; both ids call the same source branch, and only the target the host accepts differs.
- **Layer responsibilities** - sdk: the declaration and the list · docs: which id takes which target · tests: the offer on both targets.
- **Source-of-truth files** - [`code://packages/sdk/src/sessions/changes.ts`](../../../../packages/sdk/src/sessions/changes.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-file-offers-one-discard](task-01-a-file-offers-one-discard.md) | done | - |

## Risks and tradeoffs

- A client that invokes `discard` with a file target is refused - Softov accepted this, and ahpapp sends no such target.
- `discard` keeps its file-target branch in `source.invoke`, shared with `discard-changes`; the host's scope check stops the offer.

## Resume state

- **Done so far:** [task-01-a-file-offers-one-discard.md](task-01-a-file-offers-one-discard.md) is done, 2026-12-08: `discard` is changeset-only, every file case runs `discard-changes`, and the docs, spec and update note say so. Merged as #716. `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** a client that sends `discard` with a file target is refused.

## Final verification checklist

- [x] A file's resource-scoped operations on Uncommitted hold exactly one label, Discard Changes, with id `discard-changes`.
- [x] The Uncommitted changeset still offers `discard` and it restores every change.
- [x] Working Set, This Turn and Session Changes list the same operations as before.
- [x] The docs, the spec and `docs/updates/v0_17.md` name the new split.
- [x] The problem file is deleted.
- [x] `pnpm typecheck`, `pnpm boundary`, `node tools/schema.mjs` and `node tools/test-run.mjs packages/sdk` pass.
