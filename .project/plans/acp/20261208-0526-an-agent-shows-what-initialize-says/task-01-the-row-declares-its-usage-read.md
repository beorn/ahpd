---
title: The row declares its usage read
status: done
depends: []
layer: agent-acp
refs:
  - "[code://packages/agent-acp/src/presets.ts#L120](../../../../packages/agent-acp/src/presets.ts#L120) - the row's `usage`, a function today"
  - "[code://packages/agent-acp/src/antigravity.ts#L149-L216](../../../../packages/agent-acp/src/antigravity.ts#L149-L216) - agy's usage parser and its read"
  - "[code://packages/agent-acp/src/adapter.ts#L98-L109](../../../../packages/agent-acp/src/adapter.ts#L98-L109) - a connector's usage read"
  - "[code://packages/agent-acp/src/verification.ts#L100-L145](../../../../packages/agent-acp/src/verification.ts#L100-L145) - `readAccount`, whose run the usage read shares"
  - "[code://packages/agent-acp/src/agent.ts#L208-L231](../../../../packages/agent-acp/src/agent.ts#L208-L231) - the probe"
---

## Objective

A row names its usage read as data, `{ args, parse }`, beside `login`, `verify` and `models`. The probe runs the row's usage command once, shares that run with the verification read, and keeps the windows per program.

## Files

- `UPDATE: packages/agent-acp/src/types.ts` - `AcpUsageShape`, and `AcpOptions.usage`.
- `UPDATE: packages/agent-acp/src/presets.ts` - `AcpPreset.usage` takes the shape; the `antigravity` row names `{ args: ['usage', '--json'], parse }`.
- `UPDATE: packages/agent-acp/src/antigravity.ts` - `antigravityUsageIn(stdout)`, the parse; `readAntigravityUsage` goes, since the adapter reads any row.
- `UPDATE: packages/agent-acp/src/adapter.ts` - `measure` runs the row's declaration with the connector's environment, as before.
- `UPDATE: packages/agent-acp/src/plugin.ts` - a record carries the row's `usage` under the rule its `verify` has.
- `UPDATE: packages/agent-acp/src/verification.ts` - `runRead`, one run of a row command, and `readAndNote` takes a shared run.
- `CREATE: packages/agent-acp/src/facts.ts` - the facts kept per program, the usage windows first, and `watchFacts`.
- `UPDATE: packages/agent-acp/src/agent.ts` - the probe runs each row command once and keeps the usage windows.
- `UPDATE: packages/agent-acp/test/agent-acp-antigravity-logins.test.ts` - the row's `usage` is a declaration.
- `CREATE: packages/agent-acp/test/agent-acp-usage-read.test.ts` - the cases of the usage read.

## Steps

1. Add `AcpUsageShape { args: string[]; parse(stdout: string): QuotaSnapshots | undefined }` to `types.ts`, and `usage?` to `AcpOptions`.
2. Make `AcpPreset.usage` an `AcpUsageShape`.
3. Add `antigravityUsageIn(stdout)` to `antigravity.ts`, which parses JSON and calls `antigravitySnapshotsOf`, and never throws.
4. Name `usage: { args: ['usage', '--json'], parse: antigravityUsageIn }` on the `antigravity` row.
5. Make `measure` in `adapter.ts` run the row's command by name with the declaration's arguments, the merged environment and 30 seconds.
6. Carry `usage` on a record's options in `plugin.ts` only when `rowId` is set, keeping `parse` as a function.
7. Add `runRead(program, args, env, limitMs)` to `verification.ts`, answering `{ code, stdout, stderr }` for an exit and nothing otherwise.
8. Make `readAccount` read a `runRead` answer, and let `readAndNote` take a run function.
9. Create `facts.ts` with a map from program to facts, `factsOf`, `noteUsage` and `watchFacts`.
10. Fire the `watchFacts` listeners only when a kept fact changes.
11. Make the probe run each argument list once, and hand that run to the verification and the usage reads.
12. Keep the parsed windows with `noteUsage` on an exit 0; keep the old windows otherwise.
13. Write the cases in *Validation*, with a fake program, never `agy`.

## Validation

- `packages/agent-acp/test/agent-acp-usage-read.test.ts` holds these cases:
  - the probe of an `antigravity` record runs `usage --json` once, and both the verification and the windows come from it;
  - an exit 0 keeps the windows, and `watchFacts` hears it once;
  - an exit 1 with a verification keeps the old windows and moves the sign-in to `verify`;
  - output that is not agy's JSON keeps the old windows;
  - a row whose usage and verification name other arguments runs each once;
  - a record that runs another command reads no usage;
  - a probe of a row with no `usage` keeps no windows;
  - nothing the program wrote reaches the record's `log`.
- `agent-acp-antigravity-logins.test.ts` reads the `antigravity` row's `usage` as `{ args, parse }`.
- `node tools/test-run.mjs packages/agent-acp` passes.

## Resume

Done 2026-12-08. Departures and findings:

- `runRead`, `runsOf` and `accountIn` live in `verification.ts`, so the verification and the usage read take the same run.
- `readUsage`, `usageIn` and `readAndKeepUsage` live in `facts.ts` beside the store, since the adapter's connector read and the probe both call them.
- The connector's limit is `CONNECTOR_USAGE_READ_MS` in `adapter.ts`, 30 seconds as before; `ANTIGRAVITY_USAGE_READ_MS` and `readAntigravityUsage` are gone.
- The test also holds a case for the connector's read, which runs the row's declaration by name with the connector's environment.
- The row's-own-command case was checked to fail with the `rowId` rule for `usage` removed.
- The first suite run failed 9 cases in `agent-acp-ports` and `agent-acp-owed` because `tools/ahp.strict.schema.json` was not generated yet; both pass after `node tools/schema.mjs`.
