---
title: Session tools load on demand
status: todo
depends: []
layer: "sdk tools"
refs:
  - "[code://packages/sdk/src/tools/session.ts#L851](../../../../packages/sdk/src/tools/session.ts#L851) - `set_workspace`'s `deferLoading`"
  - "[code://UPSTREAM.md#L40-L41](../../../../UPSTREAM.md#L40-L41) - the Pass 8 boxes"
---

## Objective

Every session tool carries `deferLoading: true`.

## Files

- `UPDATE: packages/sdk/src/tools/session.ts` - `deferLoading: true` on the nine tools the plan names.
- `UPDATE: UPSTREAM.md:40-41` - the two boxes ticked, with this plan.
- `UPDATE: packages/sdk/test/sessiontools.test.ts` - the list case.

## Steps

1. Add `deferLoading: true` to `list_sessions`, `get_current_session`, `list_models` and `create_session`.
2. Add it to `send_message`, `get_session_context` and `delete_session`.
3. Add it to `list_agents` and `create_chat`.
4. Tick the two boxes in UPSTREAM.md and name this plan.

## Validation

- A case lists every session tool and finds `deferLoading: true` on each.
- `node tools/test-run.mjs packages/sdk/test/sessiontools.test.ts` passes.

## Resume
