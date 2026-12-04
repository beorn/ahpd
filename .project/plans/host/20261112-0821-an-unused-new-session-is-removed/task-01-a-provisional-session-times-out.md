---
title: A provisional session times out
status: done
depends: []
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/src/host/lifecycle.ts#L3375](../../../../packages/sdk/src/host/lifecycle.ts#L3375) - the end of a create, where the create timer starts"
  - "[code://packages/sdk/src/host/lifecycle.ts#L843-L1019](../../../../packages/sdk/src/host/lifecycle.ts#L843-L1019) - `removeSession`, the removal path, which cancels the timers"
  - "[code://packages/sdk/src/host.ts#L2713-L2745](../../../../packages/sdk/src/host.ts#L2713-L2745) - the `unsubscribe` notification"
  - "[code://packages/sdk/src/host.ts#L2982-L3043](../../../../packages/sdk/src/host.ts#L2982-L3043) - a connection that closes, with the channels it watched"
  - "[code://packages/sdk/src/host.ts#L1903-L1915](../../../../packages/sdk/src/host.ts#L1903-L1915) - the `snapshotOf` wrapper every subscription passes"
  - "[code://packages/sdk/src/host.ts#L1186](../../../../packages/sdk/src/host.ts#L1186) - every action, where a message is seen"
  - "[code://packages/sdk/src/host/handshake.ts#L1011-L1014](../../../../packages/sdk/src/host/handshake.ts#L1011-L1014) - a reconnect that does not ask a channel back"
  - "[code://packages/sdk/src/host/sleep.ts#L162-L166](../../../../packages/sdk/src/host/sleep.ts#L162-L166) - `residentOf`, the channel-to-session rule to share"
  - "[code://packages/sdk/src/host/owners.ts#L82-L86](../../../../packages/sdk/src/host/owners.ts#L82-L86) - `ownerFor`, the owner a leaving connection stands for"
---

## Objective

A session that never got a message is removed through `removeSession`, with its disposable machine, in two cases.
In the first, its owner's last client stopped watching it 30 s ago.
In the second, no client watched it and no message reached it in the 90 s after its create.

## Files

- `CREATE: packages/sdk/src/host/sessiongc.ts` - `createSessionGc`, the two timers, the checks before each removal, and `sessionOfChannel`.
- `UPDATE: packages/sdk/src/host/context.ts:90` - `HostContext` extends `SessionGc`.
- `UPDATE: packages/sdk/src/host.ts:1186` - build the module, and call it at a message, at a subscribe, at an unsubscribe, at a close and at the host's close.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:3375` - start the create timer once a create succeeds, and cancel the timers in `removeSession` and `endMovedSession`.
- `UPDATE: packages/sdk/src/host/handshake.ts:1011` - a channel a reconnect does not ask back for is a watch that ended.
- `UPDATE: packages/sdk/src/host/sleep.ts:162` - `residentOf` reads `sessionOfChannel`.
- `CREATE: packages/sdk/test/session-gc.test.ts` - the cases in *Validation*, on the host's fake clock.
- `UPDATE: docs/sdk/SESSIONS.md:22` - how long a session with no message lives, and `ahpc session new` with no prompt.
- `UPDATE: docs/updates/v0_17.md:10` - one line under *Sessions and chats*.
- `UPDATE: packages/sdk/test/session-sleep.test.ts:778` - the draft that never spoke has its annotations watched, so the create timer does not remove it.

## Steps

1. Add `SESSION_GC_GRACE_MS = 30_000` and `SESSION_CREATE_GRACE_MS = 90_000` to `sessiongc.ts`, each with its source link.
2. Arm the timers with `options.timer`, or an unref'd `setTimeout`, as `sleep.ts` arms its sweep.
3. Hold one timer per session URI, and let a new timer replace the old one.
4. Keep a set of sessions a message reached, and add a session at `chat/turnStarted` and `chat/pendingMessageSet`.
5. Treat a session as a candidate while it is provisional, live, and not in that set.
6. Start the create timer at the end of `createProviderSession`.
7. Cancel the timer when a connection subscribes to any channel of the session.
8. Cancel the timer when a message reaches the session, and when `removeSession` or `endMovedSession` runs.
9. Call `sessionUnwatched` for each channel at an unsubscribe, at a close and at a reconnect that drops it.
10. Arm the 30 s timer there only when no connection watches the session and `ownerFor` names its owner.
11. Count annotations, changesets, canvases and chats as channels of the session.
12. Check again when a timer fires: candidate, unwatched, no turn, no active turn, no pending message, not restarting.
13. Call `removeSession` without an acting person, and log why the session went.
14. Cancel every timer at the host's close.
15. Write the cases in `session-gc.test.ts` with a clock that fires a timer only once its time has passed.
16. Write the docs paragraph and the release note.

## Validation

- `packages/sdk/test/session-gc.test.ts`: a session whose owner stopped watching it goes after 30 s, and not before.
- The same file: a session nobody watched and nobody sent to goes 90 s after its create, and not before.
- The same file: a session with a turn, and one with a queued message, stay.
- The same file: a session another person still watches stays, and so does one a plugin's connection still watches.
- The same file: a session whose last watcher was another person, not its owner, stays.
- The same file: a subscribe within the grace, as a reconnect makes, cancels the timer.
- The same file: a removed session's disposable machine is let go, and the log line names the reason.
- `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass.
- `node tools/test-run.mjs packages/sdk` and `node tools/test-run.mjs packages/server` pass.

## Resume

2026-11-12: blocked. Softov chose deletion as VS Code does, 30 s after the last client stops watching.
2026-12-04: rewritten to the trigger in the plan's *Answers*, with Softov's create timer. Set to `todo`.
2026-12-04: done. The removal is in `sessiongc.ts`, and `session-gc.test.ts` holds nine cases, all passing.
A case in `session-sleep.test.ts` changed: its clock fires every timer, and the draft it read is now removed after 90 s.
That draft now has its annotations watched, which blocks the removal and not the sleep, as VS Code's annotation subscribers do.
