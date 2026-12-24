---
title: An unused new session is removed - implemented
date: 2026-12-11
refs:
  - git://e32fd1423 - the merge of #680
  - "[code://packages/sdk/src/host/sessiongc.ts](../../../../packages/sdk/src/host/sessiongc.ts) - the create timer, the last-watcher timer and the checks before the removal"
---

A new session that no message reaches is now removed with its disposable machine. It goes 30 s after its owner's last client stops watching it, as VS Code's agent service removes an unused draft. One that no client watched goes 90 s after its create. A message, a queued or steering message, another watcher, or a last watcher who is not the owner keeps it.

## What was built

- [`code://packages/sdk/src/host/sessiongc.ts#L19-L45`](../../../../packages/sdk/src/host/sessiongc.ts#L19-L45) - `SessionGc`, with `SESSION_GC_GRACE_MS = 30_000` and `SESSION_CREATE_GRACE_MS = 90_000`.
- [`code://packages/sdk/src/host/sessiongc.ts#L55-L58`](../../../../packages/sdk/src/host/sessiongc.ts#L55-L58) - `sessionOfChannel`, the session a watched channel belongs to, shared with `sleep.ts`.
- [`code://packages/sdk/src/host/sessiongc.ts#L60-L204`](../../../../packages/sdk/src/host/sessiongc.ts#L60-L204) - `createSessionGc`: the timers on the host's `timer` option, the latch on a first message, and the checks run again before `removeSession`.
- [`code://packages/sdk/src/host.ts#L1929`](../../../../packages/sdk/src/host.ts#L1929) - the host composes it, and stops every timer when it closes.
- [`code://packages/sdk/src/host/lifecycle.ts#L847`](../../../../packages/sdk/src/host/lifecycle.ts#L847) - a removal by another road calls off the session's timer.
- `docs/sdk/SESSIONS.md` and `docs/updates/v0_17.md` - the lifetime of a session with no message.

## Verified

- Accepted as built by Softov on 2026-12-11.
- PR #680, merged 2026-12-04; all 18 CI checks passed.
- `packages/sdk/test/session-gc.test.ts`, 9 cases: the 30 s and 90 s removals with the machine, and each thing that keeps a session.
  They cover a message, a queued message, another watcher, a last watcher who is not the owner, and an annotations subscriber.
  They also cover a reconnect within the grace and a session restored from disk.
- `packages/sdk/test/session-sleep.test.ts`: one case now watches its draft's annotations, since its clock fires every timer at once.

## Departures from the plan

- none

## Left for later

- none
