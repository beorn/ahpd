---
title: A node asks the hub who still stands - implemented
date: 2026-12-02
refs:
  - git://93186faff7c7eada96e07ef4c9b432bad2ee1c5b
  - git://98bc64a60b6cbd22e73d73521106132db516d134
  - "[code://packages/sdk/src/sessions/nested.ts](../../../../packages/sdk/src/sessions/nested.ts)"
  - "[code://packages/sdk/src/host/queuedrain.ts](../../../../packages/sdk/src/host/queuedrain.ts)"
  - "[code://packages/sdk/test/nested-standing.test.ts](../../../../packages/sdk/test/nested-standing.test.ts)"
---

A node that runs work relayed from a hub now asks the hub whether the person behind it still stands, before the work starts.

## What was built

- [`code://packages/sdk/src/sessions/nested.ts`](../../../../packages/sdk/src/sessions/nested.ts) - the nested transport, both sides: the hub keeps each relayed message's source and answers `x-ahpd/standing-check`.
- [`code://packages/sdk/src/host/queuedrain.ts`](../../../../packages/sdk/src/host/queuedrain.ts) - the drain's hold, which asks before a queued message starts.
- [`code://packages/sdk/src/queued-standing.ts`](../../../../packages/sdk/src/queued-standing.ts) - the standing answers `admit`, `principal-removed` and `queued-origin-unknown`.
- [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts) - the hub offers the check in the `_meta` of `initialize`.
- An `admit` starts the message, and a named refusal ends it `rejected`.
- No answer, or a malformed one, holds the message with the activity "Waiting for the hub to confirm standing".
  It drains again when the hub answers or introduces itself again, and after 30 s and 120 s.
- A hub that does not offer the check has its queued work refused with `hub-no-standing-capability`, and its pending steering withdrawn.
- The daemon setting `standingCheck` has `askAfterMs`, `askLimitMs` and `drainAfterMs`.
- A reopened session starts with no sources from its old transport.
- The release note in [`code://docs/updates/v0_17.md`](../../../../docs/updates/v0_17.md) says a hub and its nodes update together.

## Verified

- `packages/sdk/test/nested-standing.test.ts` is new, with seven cases: admit, refuse, hold then admit, a hub introducing itself again, and an older hub.
- The sdk, server and computer suites pass.
  The review classified the new read of `options.users` in `users-read-census.test.ts`.
- After the merge, `check-windows` failed on the case "the hub introducing itself again drains work it held".
  PR #592 gave the file's waits 15 s, in place of a count of 600 tries.
  PR #594 gave the case's ask 1 s, in place of 20 ms, which a Windows timer outran.
  The file then passed alone, 7 of 7.

## Departures from the plan

- The two test fixes above came after the merge. The code did not change.
