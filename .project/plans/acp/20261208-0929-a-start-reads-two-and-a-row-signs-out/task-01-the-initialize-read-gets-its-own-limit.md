---
title: The initialize read gets its own limit, two at a time, and a miss line
status: done
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/initialize.ts#L137-L190](../../../../packages/agent-acp/src/initialize.ts#L137-L190) - `readInitialize`: the shared read and its limit"
  - "[code://packages/agent-acp/src/facts.ts#L107-L119](../../../../packages/agent-acp/src/facts.ts#L107-L119) - `readAndKeepAbout`, which calls it"
  - "[code://packages/agent-acp/src/connection.ts#L300-L335](../../../../packages/agent-acp/src/connection.ts#L300-L335) - the spawn and the exit the connection hears"
  - "[code://packages/agent-acp/src/types.ts#L549-L660](../../../../packages/agent-acp/src/types.ts#L549-L660) - `AcpConnection`, which gains the exit"
  - "[code://packages/agent-acp/test/agent-acp-initialize-read.test.ts](../../../../packages/agent-acp/test/agent-acp-initialize-read.test.ts) - the scripted server and the cases this extends"
---

## Objective

An initialize read runs for at most 20 s, at most two of them run at once, and a missed read writes one log line that names the agent and the reason and holds nothing the program printed.

## Files

- `UPDATE: packages/agent-acp/src/initialize.ts` - `INITIALIZE_READ_MS` set to 20 000 as `readInitialize`'s default, a result of `{ about?, missed? }`, a queue of two, `goneReason`, and one `onMiss` call in the shared read.
- `UPDATE: packages/agent-acp/src/types.ts:549-660` - `AcpConnection.exit()`, how the process ended.
- `UPDATE: packages/agent-acp/src/connection.ts:300-335` - keep the child's exit code and signal, set before `die`.
- `UPDATE: packages/agent-acp/src/facts.ts:107-119` - `readAndKeepAbout` takes a limit and logs one miss line, naming the agent and the reason.
- `UPDATE: packages/agent-acp/test/agent-acp-initialize-read.test.ts` - the cases below, and the existing timeout case read through `.missed`.

## Steps

1. Add `export const INITIALIZE_READ_MS = 20_000;` to `initialize.ts` and make it `readInitialize`'s default limit.
2. Add `exit(): { code: number | null; signal: NodeJS.Signals | null } | undefined` to `AcpConnection`, and set it in `connection.ts` before `die` on the child's `exit`.
3. Answer `readInitialize` with `{ about }` or `{ missed }`: `'timed out'` when the limit wins, else `goneReason(connection)` from the `ended` rejection, else nothing for an answer with no `protocolVersion`.
4. Write `goneReason` as `'could not start'` with no exit, `'exited with code N'` for a code, and `'exited'` for a signal.
5. Queue the spawn inside `readInitialize` behind a counter of two, releasing it in the `finally`, and keep the existing per-program sharing in front of the queue.
6. Call an optional `onMiss(reason)` once, inside the shared read, only for the call that started it.
7. In `readAndKeepAbout`, pass `options.log` and the record name to `onMiss`, as `<name>: the initialize read missed: <reason>`, and keep `noteAbout` for a read that answered.
8. Give `readAndKeepAbout` an optional `limitMs` parameter for the timeout case, defaulting to `INITIALIZE_READ_MS`, and pass it through.
9. Update the existing case that reads a never-answering server to expect `.missed` equal to `'timed out'`.

## Validation

- `packages/agent-acp/test/agent-acp-initialize-read.test.ts`: a fake that exits 3 logs `exited with code 3` and no `SECRETLINE`; a fake that never answers, read through `readAndKeepAbout` with a limit of 300 ms, logs `timed out`; a fake whose shebang names a missing interpreter logs `could not start`.
- The same file: three fakes that answer after about 300 ms, probed at once, never overlap more than two, and all three fill their facts.
- The same file: a fake that answers after about 8.5 s under the default limit fills its facts, with `vi.setConfig({ testTimeout: 30_000 })` on the case.
- The same file: two records on one program at once write one miss line, naming the record whose probe started the read.
- The same file: the existing cases still pass with the result read through `.about`.
- `pnpm typecheck` and `node tools/test-run.mjs packages/agent-acp` pass.

## Resume

`readInitialize` answers `{ about?, missed? }` at 20 s, behind two slots, and `readAndKeepAbout` writes the one miss line at info, naming `displayName` or the command. `AcpConnection.exit()` carries the code and the signal, set before `die`. The fake server now logs `start`, `answered` and `end` phases, and its `undefined` answer removes the answer file so a never-answering server really waits.

Gates: typecheck and the agent-acp suite pass on Linux. The concurrency case fails with `READ_SLOTS` set to 3, and the slow case would miss with an 8 s default.

- **Next action:** task 02.
- **Open questions:** none.
- **Watch out for:** the two slots are module state shared by every probe in the process, so a case that leaves a read hanging holds one.
