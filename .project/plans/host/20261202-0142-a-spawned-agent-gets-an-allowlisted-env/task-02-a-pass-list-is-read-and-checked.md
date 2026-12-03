---
title: A pass list is read and checked
status: done
depends: [task-01-the-sdk-builds-an-allowlisted-env.md]
layer: "server, sdk, docs"
refs:
  - "[code://packages/server/src/config.ts#L688-L716](../../../../packages/server/src/config.ts#L688-L716) - `shellEnvProblems`, the check this one copies"
  - "[code://packages/server/src/commands/options.ts#L1365-L1366](../../../../packages/server/src/commands/options.ts#L1365-L1366) - where a bad `shellEnv` stops the start"
  - "[code://packages/sdk/src/host/spawn.ts#L1530-L1543](../../../../packages/sdk/src/host/spawn.ts#L1530-L1543) - where `shellEnv` and the helper variables are handed to a backend"
  - "[code://packages/agent-acp/src/presets.ts#L290-L296](../../../../packages/agent-acp/src/presets.ts#L290-L296) - `keyVariablesOf`, which the start warning reads"
  - "[code://packages/sdk/src/agents/channel.ts#L26-L28](../../../../packages/sdk/src/agents/channel.ts#L26-L28) - `{ \"fromEnv\": \"NAME\" }`, the fix the warning names"
---

## Objective

`config.json` takes `childEnvPass`, a list of `NAME`, `NAME*` and `!NAME` entries, and a bad or credential-looking entry stops the start.
The host builds the base once and hands it to each backend and to agent plugins.
The start warns about each agent record whose key the base now holds back.
The docs and the update notes say how to fix it.

## Files

- `UPDATE: packages/server/src/config.ts:510` - `childEnvPass` on `Config`, and `childEnvPassProblems` called beside `shellEnvProblems`.
- `UPDATE: packages/server/src/commands/options.ts:1365-1366` - the start stops on a bad entry, naming the key and the entry; the field schema and `FILE_ONLY` gain the key.
- `UPDATE: packages/sdk/src/types/host.ts:1038` - the host option `childEnvPass`, beside `shellEnv`.
- `UPDATE: packages/sdk/src/host/spawn.ts:1530-1543` - `childEnv` built with `childEnvironment` and handed on beside `shellEnv`.
- `UPDATE: packages/sdk/src/types/plugin.ts` - the base on the plugin host, for a spawn with no session.
- `UPDATE: packages/server/src/commands/run.ts` - the start warning for each record whose key the base holds back.
- `UPDATE: docs/sdk/HOST.md:120` - `childEnvPass`, the default list and how `shellEnv` sits over the base.
- `UPDATE: docs/updates/v0_17.md` - what changes for agents, the `{ "fromEnv": "NAME" }` fix, and `SSH_AUTH_SOCK` for ssh pushes; create the file if no 0.17 plan has.
- `CREATE: packages/server/test/child-env-pass.test.ts` - the cases in *Validation*.

## Steps

1. Add `childEnvPass` to `Config` and to the options schema as a list of text, file only.
2. Call `childEnvPassProblems` at start, and stop with `<source>: childEnvPass.<entry> ...` lines, as `shellEnv` does.
3. Hand the list to `createHost` as `childEnvPass`.
4. In `spawn.ts`, build `childEnv` with `childEnvironment(process.env, options.childEnvPass)` and hand it on beside `shellEnv`.
5. Give agent plugins the same base on the plugin host, for catalog and usage reads.
6. At start, find each record whose row's key names are in `process.env`, held back, and not in the record's `env`.
7. Read a row's key names with `keyVariablesOf`, and take `ANTHROPIC_API_KEY` for Claude.
8. Log one warning per such record, naming the record and the variable, and the `{ "fromEnv": "NAME" }` line that fixes it.
9. Write the `HOST.md` paragraph and the update notes.

## Validation

- `packages/server/test/child-env-pass.test.ts`: `["GITHUB_TOKEN"]` and `["2FA"]` stop the start with a line naming the entry.
- The same file: `["SSH_AUTH_SOCK", "!TZ"]` starts, and a session's `Start.childEnv` holds `SSH_AUTH_SOCK` and no `TZ`.
- The same file: a codex record with no `env` and `OPENAI_API_KEY` on the daemon logs one warning.
- That warning names the record and the variable.
- `pnpm -s typecheck` passes.

## Resume

