---
title: The row offers sign out
status: done
depends: [task-02-the-agent-signs-its-program-out.md]
layer: "sdk agents channel"
refs:
  - "[code://packages/sdk/src/agents/channel.ts#L570-L612](../../../../packages/sdk/src/agents/channel.ts#L570-L612) - `loginerOf`, `verifierOf`, `signInHookOf` and `signInOf`"
  - "[code://packages/sdk/src/agents/channel.ts#L728-L760](../../../../packages/sdk/src/agents/channel.ts#L728-L760) - `offersOf`"
  - "[code://packages/sdk/src/agents/channel.ts#L2024-L2065](../../../../packages/sdk/src/agents/channel.ts#L2024-L2065) - `verifyOne`, the pattern for a call outside the queue"
  - "[code://packages/sdk/src/agents/channel.ts#L2126-L2235](../../../../packages/sdk/src/agents/channel.ts#L2126-L2235) - `operationsOf`, the method map and `run`"
  - "[code://packages/sdk/test/agents-sign-in.test.ts](../../../../packages/sdk/test/agents-sign-in.test.ts) - the channel test over a real users file"
---

## Objective

An agent's row offers `logout`, labelled "Sign out", for `config:change`, while its initialize facts say the program takes ACP `logout` and its `signIn` is `ready` or `verify`. A run moves `signIn` to `required`, checks the agent again, and raises a `logout` alert with a short reason when it fails.

## Files

- `UPDATE: packages/sdk/src/agents/channel.ts:570-612` - `signOutOf`, which asks the open agent's `signOut()` while its program is found.
- `UPDATE: packages/sdk/src/agents/channel.ts:728-760` - `offersOf` adds `logout` on an enabled record whose `signOutOf` answers and whose `signInOf` is `ready` or `verify`.
- `UPDATE: packages/sdk/src/agents/channel.ts:2024-2065` - `logoutOne`, beside `verifyOne`.
- `UPDATE: packages/sdk/src/agents/channel.ts:2112-2235` - the `logout` operation, the `[LOGOUT]` method, and the `run` branch outside the queue.
- `CREATE: packages/sdk/test/agents-logout.test.ts` - the cases below.

## Steps

1. Add `signOutOf(id)` beside `signInHookOf`, guarded by `missing` and a thrown error, as they are.
2. Add `logout` to `offersOf` before `remove`, on an enabled record whose `signOutOf` is defined and whose `signInOf(record)` is `ready` or `verify`.
3. Declare the operation as `{ id: 'logout', label: 'Sign out', confirmation: "Sign this agent's program out on this host? It signs out the daemon user's sign-in, so every session of this agent that runs on no login connector stops being signed in.", grant: INSTALL_GRANT }`, with a description that says it asks ACP `logout` and checks the agent again.
4. Write `logoutOne`: take `{ id }`, read the record, refuse a record that is off, a program that is missing, no `signOutOf`, a state not `ready` or `verify`, and a run already in `signingOut`; add the id, run, and remove it in the `finally`.
5. On `ok`, drop the `verify` alert and settle it, drop a `logout` alert, note `required` through the agent's `signIn().note`, and call `probeAgain(id)`; on a failure, add a `logout` alert whose text is `The sign-out failed: <reason>` and note nothing.
6. Answer `{ ...(ok ? { ok: true } : { ok: false, reason }), row }`, and refresh the channel before it.
7. Register `[LOGOUT]: logout` in the method map and `if (operation.id === 'logout') return await logoutOne(params, reader)` in `run`, outside the queue.
8. Add the `x-ahpd/agents/logout` method with `grant: INSTALL_GRANT` and the same `logoutOne`, so the operation and the command are one code path.

## Validation

- `packages/sdk/test/agents-logout.test.ts`: the row offers `logout` only when the agent answers `signOut()` and its state is `ready` or `verify`; it offers none with no hook, with no known state, and while the record is off.
- The same file: the listed operation has `grant: 'config:change'`, the label "Sign out" and a confirmation; a caller without `config:change` is refused `-32009` and the hook's `run` is never called.
- The same file: a successful run answers `{ ok: true, row }`, leaves `signIn` `required`, drops a standing `verify` alert, and asks the host to probe the record again.
- The same file: a run answering `{ ok: false, reason: 'timed out' }` raises one `logout` alert saying `The sign-out failed: timed out` and leaves `signIn` as it was.
- The same file: a second logout of the record while one runs is refused, and a record that is off is refused through the fixed command, which has no offer gate.
- `pnpm typecheck` and `node tools/test-run.mjs packages/sdk` pass.

## Resume

The row offers `logout` before `remove` on an enabled record whose `signOutHookOf` answers and whose `signInOf` is `ready` or `verify`. `logoutOne` refuses a record that is off or paused, a missing program, no hook, a state that is neither, and a second run, then drops the `verify` and `logout` alerts, notes `required` and asks the host to probe again; a failure adds one `logout` alert. The operation and `x-ahpd/agents/logout` both run `logoutOne`. `pt.json` and `es.json` hold the new operation's words.

The cases in `packages/sdk/test/agents-logout.test.ts` cover the offer, the grant, the success, the failure, the in-flight refusal and the off and no-hook refusals. Each fails with its change removed: the offer block, the state move and the alert. The off and no-hook refusals use the fixed command, because `invokeOperation` refuses an unoffered operation first.

Gates: typecheck passes, and `node tools/test-run.mjs packages/sdk` passes 369 files and 6300 tests.

- **Next action:** task 04.
- **Open questions:** none.
- **Watch out for:** the test's stand-in clears its verification when the sign-out answers ok, because a signed-out program no longer waits on one; without it the recheck raises `verify` again and the row reads `verify`.
