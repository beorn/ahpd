---
title: A refused start is its own end
status: done
depends: []
layer: "sdk host tests, docs, project record"
refs:
  - "[code://packages/sdk/src/host.ts#L1345-L1358](../../../../packages/sdk/src/host.ts#L1345-L1358) - `refuse`"
  - "[code://docs/sdk/AHP.md#L444-L451](../../../../docs/sdk/AHP.md#L444-L451) - what a refusal is"
  - "[code://.project/problems/a-refused-back-turn-stays-working-in-another-window.md](../../../../.project/problems/a-refused-back-turn-stays-working-in-another-window.md) - the problem whose cause this task writes"
  - https://github.com/ahpio/ahpw/blob/d452be486c23b45d81faa96b77ad76ab7099a872/src/bridges/data.ts#L761-L788 - the ahpw code that applies a rejected envelope
---

## Objective

A test holds that a refused `chat/turnStarted` reaches every subscriber with `rejectionReason`, and that no `chat/error` follows.
The docs say that a client which did not send a refused action applies nothing.
The open problem names its cause, and points at ahpw's own fix.

## Files

- `UPDATE: packages/sdk/test/host-chats.test.ts` - a case with two clients and a backend that refuses a start; find the refusal cases with `rg -n "rejectionReason" packages/sdk/test/host-chats.test.ts`.
- `UPDATE: docs/sdk/AHP.md:444-451` - one sentence: a client that did not send a refused action applies nothing of it.
- `UPDATE: .project/problems/a-refused-back-turn-stays-working-in-another-window.md` - the *Cause* and the *Fix*, from ahpw's code.

## Steps

1. Open a chat with two clients, and make its backend refuse a `chat/turnStarted` from the first.
2. Assert that both clients get the start with `rejectionReason`, and the host's chat state has no active turn.
3. Assert that no `chat/error` for that turn reaches either client.
4. Add the docs sentence, after the sentence on putting the client's own state back.
5. Write the problem's *Cause*: ahpw's data bridge reduces every action envelope, a rejected one included.
6. Write the problem's *Fix*: ahpw drops a rejected envelope before its reducer, as ahpc does; name both links.

## Validation

- The new case passes, and it fails when `refuse` also emits a `chat/error`.
- `node tools/test-run.mjs packages/sdk/test/host-chats.test.ts` passes.
- The problem file's links resolve.

## Resume

Done. The case in `host-chats.test.ts` holds that a guest's refused `chat/turnStarted` reaches both clients of the chat with `rejectionReason`, that no `chat/error` follows, and that the host keeps no turn. `AHP.md` says a client that did not send a refused action applies nothing of it, and the problem file now names ahpw's data bridge as the cause and ahpc's drop as its fix.
