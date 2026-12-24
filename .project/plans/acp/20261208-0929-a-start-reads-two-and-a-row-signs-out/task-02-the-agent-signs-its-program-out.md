---
title: The agent signs its program out
status: done
depends: [task-01-the-initialize-read-gets-its-own-limit.md]
layer: "sdk types, agent-acp"
refs:
  - "[code://packages/sdk/src/types/agent.ts#L1300-L1345](../../../../packages/sdk/src/types/agent.ts#L1300-L1345) - `loginer`, `verifier` and `signIn`, where `signOut` joins"
  - "[code://packages/agent-acp/src/agent.ts#L254-L335](../../../../packages/agent-acp/src/agent.ts#L254-L335) - the hooks over the kept facts"
  - "[code://packages/agent-acp/src/initialize.ts#L96-L135](../../../../packages/agent-acp/src/initialize.ts#L96-L135) - `aboutOf`, which keeps `auth.logout`"
  - "[code://packages/agent-acp/src/connection.ts#L585-L670](../../../../packages/agent-acp/src/connection.ts#L585-L670) - the client calls and `close`"
  - "[code://packages/agent-acp/src/types.ts#L522-L660](../../../../packages/agent-acp/src/types.ts#L522-L660) - `AcpConnection`, which gains `logout()`"
---

## Objective

An `Agent` answers `signOut()` while its program's kept initialize facts say it takes ACP `logout`, and the run spawns the row's own program, asks `initialize`, sends `logout`, and closes it, answering a short reason when it fails.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts:1300-1345` - `AgentSignOut` with `run()`, and the `signOut` hook, after `signIn`.
- `UPDATE: packages/agent-acp/src/types.ts:549-660` - `AcpConnection.logout()`.
- `UPDATE: packages/agent-acp/src/connection.ts:585-670` - send `methods.agent.logout` through `heard`.
- `CREATE: packages/agent-acp/src/signout.ts` - `signOutProgram` and `signOutOf`.
- `UPDATE: packages/agent-acp/src/agent.ts:274-300` - the `signOut` hook beside `signIn`.
- `CREATE: packages/agent-acp/test/agent-acp-signout.test.ts` - the cases below.

## Steps

1. Add to `types/agent.ts` an `AgentSignOut` whose `run()` answers `{ ok: true }` or `{ ok: false, reason }`, never rejects, and never carries program text in `reason`, and add `signOut?(): AgentSignOut | undefined` to `Agent` with its doc comment.
2. Add `logout(): Promise<LogoutResponse>` to `AcpConnection`, and send it as `heard(() => connection.agent.request(methods.agent.logout, {}))`.
3. Write `signOutProgram(program, args, env, limitMs = INITIALIZE_READ_MS)` in `signout.ts`: spawn, race `initialize` and `logout` against one 20 s limit, answer `{ ok: true }`, `{ ok: false, reason: 'timed out' }`, `'refused'` for an ACP error while the process lives, else `goneReason(connection)`, and close the connection in the `finally`.
4. Write `signOutOf(options)` in `signout.ts`: nothing unless the record runs its row's arguments, its program is found, and `factsOf(program)?.about?.capabilities.auth.logout` is true; otherwise `{ run }` over the row's arguments and `verifyEnvOf(options)`.
5. Answer `signOut` from `agent.ts` with `signOutOf(current())`.
6. Import the new names where `initialize.ts` already imports, without a cycle through `facts.ts`.

## Validation

- `packages/agent-acp/test/agent-acp-signout.test.ts`: `signOut()` is undefined before any read, and after an answer that omits or nulls `auth.logout`.
- The same file: after an answer with `auth: { logout: {} }`, the run spawns one process with the row's arguments, the log holds `initialize` then `logout` in that order, and the process is gone after it.
- The same file: a fake that runs the row's arguments but a record whose `args` differ still runs the row's arguments.
- The same file: `signOutProgram` answers `exited with code 4` for a fake that exits 4, `timed out` for one that never answers with a limit of 300 ms, `could not start` for a shebang whose interpreter is missing, and `refused` for an ACP error answer.
- No case runs a real agent, and no case signs a real account out.
- `pnpm typecheck` and `node tools/test-run.mjs packages/agent-acp` pass.

## Resume

`AgentSignOut` answers `AgentSignOutRead`, `Agent.signOut()` sits beside `signIn`, and `AcpConnection.logout()` sends `methods.agent.logout` through `heard`. `signout.ts` holds `signOutProgram`, which shares the 20 s limit between the handshake and the sign-out and answers `refused` for a `RequestError` on a live process and `goneReason` otherwise, and `signOutOf`, which answers nothing before a read or when the facts say no `auth.logout`.

Gates: typecheck and the agent-acp sign-out cases pass on Linux.

- **Next action:** task 03.
- **Open questions:** none.
- **Watch out for:** the `refused` branch keys on the SDK's `RequestError`, so a refusal that reaches the bridge as another error is said as how the process ended.
