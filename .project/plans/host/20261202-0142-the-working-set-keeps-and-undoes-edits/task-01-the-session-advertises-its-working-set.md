---
title: The session advertises its Working Set
status: done
depends: []
layer: "sdk sessions, sdk host"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L1555-L1585](../../../../packages/sdk/src/sessions/changes.ts#L1555-L1585) - the session's scopes"
  - "[code://packages/sdk/src/sessions/changes.ts#L568-L580](../../../../packages/sdk/src/sessions/changes.ts#L568-L580) - the captured sides per turn"
  - "[code://packages/sdk/src/host/changesets.ts#L124-L140](../../../../packages/sdk/src/host/changesets.ts#L124-L140) - the catalogue entry"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/changesetUri.ts#L119-L146 - the kind and its place
---

## Objective

The session channel advertises a `working-set` changeset, "Working Set", beside Session Changes.
Its rows are the agent's edits since each file's last keep, against a baseline that holds every other change.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:1555-1585` - a `working-set` scope with `changeKind: 'working-set'`, on the session only.
- `UPDATE: packages/sdk/src/sessions/changes.ts:568-580` - the Working Set's rows from the captured sides: per file, the content at the last keep or before the first edit, folded with the person's changes, against the file now.
- `UPDATE: packages/sdk/src/host/changesets.ts:124-140` - the entry on the session channel, left out of every chat's catalogue.
- `CREATE: packages/sdk/test/changes-working-set.test.ts` - an agent edit, a person's edit after it, and a path the agent spelled two ways.

## Steps

1. Add the scope to the session's scopes when the session has captured edits.
2. Build each file's baseline from the content before the agent's first edit since the last keep.
3. Fold a change the person made between the agent's edits into the baseline, so only the agent's hunks remain.
4. List a file once when its edits name it by two spellings of one path.
5. Give each row a nonce, as the other scopes do.
6. Keep the entry out of a chat's catalogue.
7. Write the cases.

## Validation

- `changes-working-set.test.ts`: the Working Set lists a file the agent edited, with the agent's hunk only.
- `changes-working-set.test.ts`: a line the person added after the agent's edit is not in the row.
- `changes-working-set.test.ts`: `./a.ts` and `a.ts` give one row.
- Run the sdk suite through the test queue. It passes.

## Resume

- **Done so far:** the session advertises `working-set`, "Working Set", beside Session Changes, and a chat's catalogue leaves it out. `gitChanges` keeps each session's unkept edits by resolved path, folds a person's change between the agent's turns into the baseline, and serves each row's baseline and the file now from `ahp-edit://`. `changes-working-set.test.ts` passed 3 of 3.
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** the scope is advertised when the session has captured a turn. A restart with no new edit advertises none, which is the accepted risk in the plan.
