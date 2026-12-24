---
title: A start reads two agents at once, and a row signs out - implemented
date: 2026-12-09
refs:
  - git://038147b86 - the merge of #718
  - "[code://packages/agent-acp/src/initialize.ts](../../../../packages/agent-acp/src/initialize.ts) - the initialize read's 20 seconds, its two slots and its miss reason"
  - "[code://packages/sdk/src/agents/channel.ts](../../../../packages/sdk/src/agents/channel.ts) - the `logout` offer, operation and alert"
---

After a restart an ACP agent's page fills instead of staying empty: the initialize read waits 20 seconds, at most two reads run at once, and a read that misses writes one line naming the agent and the reason, never what the program printed. An agent whose program advertises ACP `logout` and whose sign-in is `ready` or `verify` offers Sign out, which signs the daemon user's program out, moves the row to `required`, drops a standing verification and checks the agent again.

## What was built

- [`code://packages/agent-acp/src/initialize.ts#L37`](../../../../packages/agent-acp/src/initialize.ts#L37) - `INITIALIZE_READ_MS`, 20 seconds, the read's default limit, separate from the verification's 8 seconds.
- [`code://packages/agent-acp/src/initialize.ts#L40`](../../../../packages/agent-acp/src/initialize.ts#L40) - `READ_SLOTS` and [`code://packages/agent-acp/src/initialize.ts#L160-L181`](../../../../packages/agent-acp/src/initialize.ts#L160-L181) the slots, so at most two reads spawn a program at once.
- [`code://packages/agent-acp/src/initialize.ts#L186`](../../../../packages/agent-acp/src/initialize.ts#L186) - `goneReason` answers `could not start`, `exited with code N` or `exited`, and reads nothing the program printed.
- [`code://packages/agent-acp/src/initialize.ts#L206`](../../../../packages/agent-acp/src/initialize.ts#L206) - `readInitialize` answers `{ about }` or `{ missed }`, queues behind the two slots, shares one read per program and arguments, and calls `onMiss` once.
- [`code://packages/agent-acp/src/facts.ts#L114`](../../../../packages/agent-acp/src/facts.ts#L114) - `readAndKeepAbout` writes `<name>: the initialize read missed: <reason>` and keeps the facts read before.
- [`code://packages/agent-acp/src/types.ts#L633`](../../../../packages/agent-acp/src/types.ts#L633) - `AcpConnection.logout()`.
- [`code://packages/agent-acp/src/types.ts#L718`](../../../../packages/agent-acp/src/types.ts#L718) - `AcpConnection.exit()`, the code and the signal of a program that has ended.
- [`code://packages/agent-acp/src/connection.ts#L327-L329`](../../../../packages/agent-acp/src/connection.ts#L327-L329) - the child's code and signal are kept before `die`.
- [`code://packages/agent-acp/src/connection.ts#L599`](../../../../packages/agent-acp/src/connection.ts#L599) - `logout` sends `methods.agent.logout` through `heard`.
- [`code://packages/agent-acp/src/signout.ts#L31`](../../../../packages/agent-acp/src/signout.ts#L31) - `signOutProgram` spawns the row's program, shares one 20 second limit between the handshake and the sign-out, and answers `ok`, `timed out`, `refused`, `could not start` or how the process ended.
- [`code://packages/agent-acp/src/signout.ts#L76`](../../../../packages/agent-acp/src/signout.ts#L76) - `signOutOf` answers nothing before a read, and otherwise a run over the row's arguments and environment.
- [`code://packages/agent-acp/src/agent.ts#L305`](../../../../packages/agent-acp/src/agent.ts#L305) - the agent's `signOut` hook, beside `signIn`.
- [`code://packages/sdk/src/types/agent.ts#L1353`](../../../../packages/sdk/src/types/agent.ts#L1353) - `Agent.signOut`.
- [`code://packages/sdk/src/types/agent.ts#L1663-L1676`](../../../../packages/sdk/src/types/agent.ts#L1663-L1676) - `AgentSignOut` and `AgentSignOutRead`.
- [`code://packages/sdk/src/agents/channel.ts#L598`](../../../../packages/sdk/src/agents/channel.ts#L598) - `signOutHookOf`, which asks the open agent while its program is found.
- [`code://packages/sdk/src/agents/channel.ts#L760-L775`](../../../../packages/sdk/src/agents/channel.ts#L760-L775) - `offersOf` adds `logout` on an enabled record whose hook answers and whose `signIn` is `ready` or `verify`.
- [`code://packages/sdk/src/agents/channel.ts#L2086`](../../../../packages/sdk/src/agents/channel.ts#L2086) - `logoutOne`, which refuses an off record, a missing program, no hook, a state that is neither, and a second run, then drops the `verify` and `logout` alerts, notes `required`, probes again, and raises one `logout` alert on a failure.
- [`code://packages/sdk/src/agents/channel.ts#L2125`](../../../../packages/sdk/src/agents/channel.ts#L2125) - the `logout` method, and [`code://packages/sdk/src/agents/channel.ts#L2257-L2265`](../../../../packages/sdk/src/agents/channel.ts#L2257-L2265) the operation labelled "Sign out", with its confirmation and `config:change`.
- [`code://packages/sdk/src/agents/channel.ts#L2305`](../../../../packages/sdk/src/agents/channel.ts#L2305) - the operation and the fixed `x-ahpd/agents/logout` both run `logoutOne`, outside the queue.
- `docs/plugins/PLUGINS.md`, `packages/agent-acp/README.md`, `.project/specs/agent-backends.md`, `docs/updates/v0_17.md`, `packages/sdk/src/locales/pt.json` and `es.json` - the 20 second read, the two slots, the miss line, and the sign-out.

## Verified

- Accepted as built by Softov on 2026-12-09.
- PR #718, merged 2026-12-08; all 18 CI checks passed.
- `packages/sdk/test/agents-logout.test.ts`, 6 cases: the offer and the listed operation, the grant, the success and its state move, the failure and its one alert, a second run refused, and an off record and a program with no sign-out refused through the fixed command.
- `packages/agent-acp/test/agent-acp-signout.test.ts`, 8 cases: the offer after a read, no offer for a missing or null capability, the row's arguments with `initialize` then `logout` and no process left, `refused` with its words kept out, how an exiting program ended, `timed out`, `could not start`, and a record on its own command runs nothing.
- `packages/agent-acp/test/agent-acp-initialize-read.test.ts` gained 6 cases: `exited with code 3` and no `SECRETLINE`, `timed out`, `could not start`, one miss line for two records naming the one that started the read, three programs probed at once with never more than two running, and a cold program answering past 8 seconds.
- The gates recorded in the plan: `pnpm typecheck` and `pnpm boundary` pass, and the `sdk` suite passes 369 files and 6300 tests. The server suite failed one case in a loaded run beside `sdk` and passed twice alone.
- Each case was checked to fail with its change turned off: the 20 second limit, the two slots, the miss line, the offer, the grant, the state move and the alert.

## Departures from the plan

- A miss is logged at info, naming the record's `displayName` or its command, and only by the read that started a shared one; an answer with no `protocolVersion` is not a miss and logs nothing.
- The two slots are module state shared by every probe in the process, so a test that leaves a read hanging holds one.
- The sign-out's `refused` keys on the SDK's `RequestError` for a server that answers an error while its process lives; a refusal that reaches the bridge as another error is said as how the process ended.
- `AcpConnection.exit()` keeps the code and the signal before `die`, so the miss line and a failed sign-out explain a program that went away.
- `logoutOne` drops a standing `verify` alert as well as a `logout` one, since a signed-out account does not wait on a verification.
- The `x-ahpd/agents/logout` command has no offer gate, so a record that is off is refused inside `logoutOne`; that is how the off and no-hook cases are tested.
- The test's stand-in clears its verification when the sign-out answers `ok`, because a signed-out program no longer waits on one; without it the recheck raises `verify` again.
- The `sdk` locales hold the new operation's words, in Portuguese and Spanish.
- ahpw's Sign out in the row menu is built beside this work against the same row and operation; it is not this plan's change, as [deferred.md](deferred.md) says.

## Left for later

- ahpw draws Sign out in the row's menu beside "Sign in again"; see [deferred.md](deferred.md).
