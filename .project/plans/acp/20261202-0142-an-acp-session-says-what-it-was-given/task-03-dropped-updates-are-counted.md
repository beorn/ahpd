---
title: Dropped updates are counted
status: todo
depends: [task-01-the-opening-answers-meta-is-kept.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/handlers.ts#L232-L234](../../../../packages/agent-acp/src/session/handlers.ts#L232-L234) - an update for another ACP session id"
  - "[code://packages/agent-acp/src/session/opening.ts#L683-L691](../../../../packages/agent-acp/src/session/opening.ts#L683-L691) - an update from a server the session let go of"
  - git://47af0c017 - beorn's count
---

## Objective

The session's `_meta` carries `ahpd.droppedUpdates`, the number of ACP updates agent-acp dropped since the server process started.
The count is set once it is above zero.

## Files

- `UPDATE: packages/agent-acp/src/session/context.ts:65` - `droppedUpdates` on `SessionContext`.
- `UPDATE: packages/agent-acp/src/session/handlers.ts:232-234` - count an update for another ACP session id.
- `UPDATE: packages/agent-acp/src/session/opening.ts:683-691` - count an update from a server the session let go of.
- `UPDATE: packages/agent-acp/src/session.ts:266-299` - `sessionState()._meta` carries the count when it is above zero.
- `UPDATE: packages/agent-acp/test/agent-acp-session-meta.test.ts` - the count cases.
- `UPDATE: docs/plugins/PLUGINS.md:2586` - name `ahpd.droppedUpdates`.

## Steps

1. Add `droppedUpdates`, zero at the start, to the context.
2. Set it back to zero where agent-acp opens a new server process.
3. Add one at each of the two drops, and emit `session/metaChanged`.
4. Put the count on `sessionState()._meta` as `ahpd.droppedUpdates` when it is above zero.
5. Leave the drop of a disposed session out of the count, since no client reads it.

## Validation

- An update for another ACP session id makes `ahpd.droppedUpdates` 1, and a client gets `session/metaChanged`.
- An update from a server the session let go of adds one.
- A session with no drop has no `ahpd.droppedUpdates`.
- A reopened server starts the count again at zero.
- `node tools/test-run.mjs packages/agent-acp/test/agent-acp-session-meta.test.ts` passes.

## Resume
