---
title: Agent off stops a nested chat
status: implemented
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/sleep.ts#L219-L240](../../../../packages/sdk/src/host/sleep.ts#L219-L240) - `awake`"
---

## Objective

An `agentOff` sleep stops a chat that cannot be resumed. An archive sleep stops one that has no turns.

## Files

- `UPDATE: packages/sdk/src/host/sleep.ts:229` - skip the `resumable` refusal for `agentOff`, and for an archive of a chat with no turns.
- `UPDATE: packages/sdk/src/host/sleep.ts:212-218` - the comment on `awake`.
- `UPDATE: packages/sdk/test/` - the sleep suite; a fake chat with `resumable: () => false`.

## Steps

1. Skip the check at `sleep.ts:229` for `agentOff`.
2. Skip it for `archive` when the chat has no turns.
3. Correct the comment on `awake`.
4. Add the cases below.

## Validation

- A session whose chat answers `resumable() === false` sleeps for `agentOff`.
- The same session still refuses an `idle` sleep.
- An archived chat with no turns and `resumable() === false` sleeps.
- The suite passes with `node tools/test-run.mjs <the suite>`.

## Resume

- Built. `awake` skips the `resumable` refusal for `agentOff`, and for `archive` where the chat has no turns.
- Tests: `packages/sdk/test/session-sleep.test.ts`, one case under each of `sleep` and `finish`, and two archive cases.
