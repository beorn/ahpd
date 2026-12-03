---
title: Accept Changes keeps a file
status: done
depends: [task-01-the-session-advertises-its-working-set.md]
layer: "sdk sessions, sdk host"
refs:
  - "[code://packages/sdk/src/sessions/changes.ts#L416-L541](../../../../packages/sdk/src/sessions/changes.ts#L416-L541) - the operation table"
  - "[code://packages/sdk/src/sessions/checkpoints.ts#L80-L100](../../../../packages/sdk/src/sessions/checkpoints.ts#L80-L100) - how a tree is written under `refs/agents/`"
  - "[code://packages/sdk/src/host/resourcemethods.ts#L355-L410](../../../../packages/sdk/src/host/resourcemethods.ts#L355-L410) - scope check, lane and nonce"
  - "[code://packages/sdk/src/types/changes.ts#L99-L113](../../../../packages/sdk/src/types/changes.ts#L99-L113) - the range target"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostAcceptChangesOperationProvider.ts#L28-L39 - the operation's shape
---

## Objective

`accept-changes` on a file or a range of the Working Set keeps that content.
The kept part leaves the Working Set until the agent edits it again, and the keep survives a restart.

## Files

- `UPDATE: packages/sdk/src/sessions/changes.ts:416-541` - `ACCEPT_CHANGES`: id `accept-changes`, label "Accept Changes", icon `check`, scopes `resource` and `range`, on the Working Set only.
- `UPDATE: packages/sdk/src/sessions/changes.ts:2011-2046` - the run: a file keep records the file's content; a range keep records the baseline with the hunks the range touches applied.
- `UPDATE: packages/sdk/src/sessions/checkpoints.ts:52-55` - `refs/agents/<session>/kept`, a tree of kept contents by path, written and read here and removed by `removeAll`.
- `UPDATE: packages/sdk/src/types/sessions.ts:436-456` - `keeps?(id)` and `setKeeps?(id, value)` on the store, for a folder with no git.
- `UPDATE: packages/sdk/src/sessions/sessions.ts:150-156` - the store keeps the keeps on the session's row, so they go with the session.
- `CREATE: packages/sdk/test/changes-working-set-accept.test.ts` - a file keep, a range keep, a stale nonce and a restart.

## Steps

1. Declare the operation on the Working Set scope only.
2. Refuse a target whose nonce changed since the client read it, as the other operations do.
3. Find the hunks a range touches, and refuse a range that touches none.
4. Write the kept content as a blob, and the session's kept tree under `refs/agents/<session>/kept`.
5. Read the kept tree when the host builds the Working Set after a restart.
6. Store a keep for a folder with no git in the session store, on the session's own row.
7. Write the cases.

## Validation

- `changes-working-set-accept.test.ts`: a kept file leaves the Working Set, and returns when the agent edits it again.
- `changes-working-set-accept.test.ts`: a range over one of two hunks leaves the other hunk listed.
- `changes-working-set-accept.test.ts`: after a new host on the same store and repository, the kept file stays kept.
- `changes-working-set-accept.test.ts`: with no git, a keep survives a new host and goes with the session.
- Run the sdk suite through the test queue. It passes.

## Resume

- **Done so far:** the Working Set advertises `accept-changes`, "Accept Changes" with icon `check`, on a file and on a range. A file keep records the file's content; a range keep records the baseline with the hunks the range touches applied, and the untouched hunks stay listed. The keep is written under `refs/agents/<session>/kept` in a repository, or on the session's row through `keeps` and `setKeeps`, and it is removed with the checkpoints or the session. The Working Set reads the kept content as a file's baseline after a restart. `changes-working-set-accept.test.ts` passed 5 of 5.
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** the host refuses a stale nonce before the source runs, so the source does not check it. A range keep applies the hunks it touches from the bottom up; keep that order.
