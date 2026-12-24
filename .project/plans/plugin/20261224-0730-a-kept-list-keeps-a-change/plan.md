---
title: A kept list keeps a change made while it is read
domain: plugin
status: active
priority: high
created: 2026-12-24
revalidated: 2026-12-24
refs:
  - "[code://packages/sdk/src/lists/channel.ts#L196](../../../../packages/sdk/src/lists/channel.ts#L196) - the per-URI set a change waits in while a snapshot is read"
  - "[code://packages/sdk/src/lists/channel.ts#L335-L383](../../../../packages/sdk/src/lists/channel.ts#L335-L383) - `watched`, `tell` and `changed`, which every change comes through"
  - "[code://packages/sdk/src/lists/channel.ts#L521-L537](../../../../packages/sdk/src/lists/channel.ts#L521-L537) - `snapshot`, which now watches the URI before it reads the rows"
  - "[code://packages/sdk/src/host/snapshots.ts#L342-L352](../../../../packages/sdk/src/host/snapshots.ts#L342-L352) - a plugin channel's `fromSeq` is read before the plugin answers, so a publish made while it answers is replayed after the snapshot"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L840-L847](../../../../packages/sdk/src/host/sessionmethods.ts#L840-L847) - the replay that sends each held action past `fromSeq` to the subscribing connection"
  - "[code://packages/sdk/src/types/lists.ts#L140-L150](../../../../packages/sdk/src/types/lists.ts#L140-L150) - `ListKind.readOnly`, the declaration task 02 adds"
  - "[code://packages/sdk/src/kinds/operations.ts#L147-L216](../../../../packages/sdk/src/kinds/operations.ts#L147-L216) - `kindOperations` and `kindOffers`, which skip create, update and remove for a read-only kind"
  - "[code://packages/sdk/test/lists.test.ts](../../../../packages/sdk/test/lists.test.ts) - the cases both tasks add, through `createHost`"
---

## Goal

Two defects in the SDK's list channel, both found against Hightea's pinned build (hh #42497, steps 7 and 6).
Step 7: a row that changed while a subscriber's first read was still running was lost for that subscriber until the row changed again.
Step 6: every kind of a list listed create, update and remove, and every row offered them, even where the kind changes nothing and its `invoke` refuses them.
Neither changes the wire. The first makes an existing action arrive; the second lists fewer operations.

## Reconnaissance

- `rg "shown" packages/sdk/src/lists/channel.ts` - `shown` maps a URI to the ids last sent there, and `changed` tells only URIs in it, so a URI whose snapshot is still being read is told nothing.
- `rg "fromSeq" packages/sdk/src/host` - the host reads `fromSeq` before it asks a plugin channel for a snapshot and replays what was published past it after the snapshot, so a channel that publishes during the read is not lost to ordering.
- `rg "kindOperations|kindOffers" packages/sdk/src` - the list channel and the tunnels channel share both; the tunnels channel passes `update: kind.update !== undefined` and keeps its own behaviour with `readOnly` absent.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-change-during-the-first-read-reaches-it](task-01-a-change-during-the-first-read-reaches-it.md) | done | - |
| [02 - a-read-only-kind-offers-no-button](task-02-a-read-only-kind-offers-no-button.md) | done | - |

## Risks and tradeoffs

- A key held for a URI whose snapshot throws is dropped with the snapshot, which is right: the subscriber was told nothing and the next subscribe reads again.
- Two snapshots of the same URI at once share one held set; the second one replays nothing it did not itself hold, and a key told twice is the same action by id.
- `readOnly` is an SDK declaration, not a wire field: a channel that lists no create cannot be asked for one, and the model needs no new refusal.
- The tunnels channel is unchanged; `readOnly` is absent there, so both shared functions behave as before.

## Resume state

- **Done so far:** both tasks, 2026-12-24. Each case is red on the code before it and green after.
- **Next action:** review, then the fork's release and Hightea's pin move (hh #42497).
- **Open questions:** none.
- **Watch out for:** the held set is keyed by URI, so a change is told once per URI and not once per client.

## Final verification checklist

- [x] A row that changes while its subscriber's first read runs is told to that subscriber after the snapshot.
- [x] A read-only kind lists no create, update or remove in `ahpd.channels`, and its rows offer none.
- [x] Both cases are red with the change removed.
- [x] `packages/sdk/test/lists.test.ts`, `plugin-channel.test.ts` and `tunnels-channel.test.ts` pass: 27 of 27.
- [x] `pnpm typecheck` passes.
