---
title: A plugin hears a child's finish
status: done
depends: []
layer: "packages/sdk"
refs:
  - "[code://packages/sdk/src/types/events.ts#L31-L51](../../../../packages/sdk/src/types/events.ts#L31-L51) - `EventName`, which gains `child_finished`"
  - "[code://packages/sdk/src/types/events.ts#L390-L413](../../../../packages/sdk/src/types/events.ts#L390-L413) - `HostEvent`, which gains its event"
  - "[code://packages/sdk/src/host/sessionevents.ts#L185-L199](../../../../packages/sdk/src/host/sessionevents.ts#L185-L199) - `toParent`, where the event fires"
  - "[code://packages/sdk/src/host/spawn.ts#L284](../../../../packages/sdk/src/host/spawn.ts#L284) - `fire` of `turn_end`, the pattern to copy"
---

## Objective

The host fires `child_finished` to plugins each time it says `childFinished` on a parent session. The event names the parent session and the child.

## Files

- `UPDATE: packages/sdk/src/types/events.ts:31-51` - `child_finished` in `EventName`.
- `UPDATE: packages/sdk/src/types/events.ts:390-413` - `ChildFinishedEvent` in `HostEvent`, with `session` and `child`.
- `UPDATE: packages/sdk/src/host/sessionevents.ts:185-199` - fire it in `toParent`, beside the trigger.
- `UPDATE: packages/sdk/src/index.ts` - export the new event type.
- `CREATE: packages/sdk/test/plugin-events-child.test.ts` - the cases of the event.

## Steps

1. Add `ChildFinishedEvent` with `type`, `session` and `child`, each with a TSDoc comment.
2. Fire it through the host's `fire` where `toParent` reads `childFinished`, for a live parent and a woken one.
3. Fire it once for each `childFinished` the host says.

## Validation

- `packages/sdk/test/plugin-events-child.test.ts`: a child that goes quiet fires one event on its parent.
- Cases: a child that ends fires one; a session with no parent fires none.
- `node tools/test-run.mjs packages/sdk` passes, `plugin-events-wiring.test.ts` among them.
- `pnpm exec tsc -p tsconfig.json --noEmit` passes.

## Resume

- `ChildFinishedEvent` names `session`, the parent, and `child`. `toParent` fires it beside the trigger, for a live parent and a woken one.
- A worker chat's `childFinished` fires no event.
- A worker is a chat of the same session, not a session that a Back started.
- `docs/plugins/PLUGINS.md` has the event's row in its table of events.

