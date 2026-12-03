---
title: A call reserves room before it acts
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L1412-L1468](../../../../packages/sdk/src/host/tooling.ts#L1412-L1468) - the budget and `room`"
  - "[code://packages/sdk/src/host/tooling.ts#L2395-L2445](../../../../packages/sdk/src/host/tooling.ts#L2395-L2445) - the counts after the act"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sessionActionLimiter.ts#L46-L90 - VS Code's reservations
---

## Objective

A session tool reserves room in its budget before it acts, commits it once it has acted, and gives it back on any other end.
A call that finds the budget full only of calls in progress waits for one to end.

## Files

- `UPDATE: packages/sdk/src/host/tooling.ts:1412-1468` - reservations beside the committed times, and a wait for a call in progress.
- `UPDATE: packages/sdk/src/host/tooling.ts:2395-2445` - `send_message`, `create_session` and `create_chat` reserve, then commit or give back.
- `UPDATE: packages/sdk/test/sessiontools.test.ts` - the cases in *Validation*.

## Steps

1. Count reservations with committed times when a call asks for room.
2. Reserve before the call acts, and commit on success.
3. Give the reservation back on a failure or a throw.
4. Wait for a reservation to end when only reservations fill the budget.
5. Name the calls in progress in the refusal, as VS Code's refusal does.

## Validation

- Two calls racing at one free place: one acts, the other waits, then refuses when the first commits.
- A failed call gives its place back.
- The refusal names the calls in progress.
- `node tools/test-run.mjs packages/sdk/test/sessiontools.test.ts` passes.

## Resume

- **Done so far:** `room` in `packages/sdk/src/host/tooling.ts` is async and takes the calling chat. It counts the calls in progress with the committed times, takes a place before the call acts, and waits for a running call to end where only places fill the budget. A call with no running turn cannot wait and is refused at once, with the place in progress counted as used. `send`, `openChat` and `create` commit on success and give the place back in a `finally`. Three cases in `packages/sdk/test/sessiontools.test.ts`: two calls racing at the last place, a failed call's place given back, and a refusal counting the call in progress.
- **Next action:** [task-02-a-full-budget-asks-in-the-chat.md](task-02-a-full-budget-asks-in-the-chat.md).
- **Open questions:** none.
- **Watch out for:** the call with no running turn refuses rather than waits, the reading of the brief's "no running turn" rule that keeps the refusal reachable. `openChat` and `create` take their place after their own input checks, just before the act.
