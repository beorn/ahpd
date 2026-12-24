---
title: The antigravity row names its login
status: done
depends: []
layer: sdk, agent-acp
refs:
  - "[code://packages/sdk/src/types/agent.ts#L1296-L1306](../../../../packages/sdk/src/types/agent.ts#L1296-L1306) - `Agent.installer`, beside which `loginer` goes"
  - "[code://packages/agent-acp/src/presets.ts#L304-L319](../../../../packages/agent-acp/src/presets.ts#L304-L319) - the `antigravity` row"
  - "[code://packages/agent-acp/src/plugin.ts#L568-L576](../../../../packages/agent-acp/src/plugin.ts#L568-L576) - `rowId`, the row whose command the record runs"
  - "[code://packages/agent-acp/src/agent.ts#L226-L238](../../../../packages/agent-acp/src/agent.ts#L226-L238) - the `installer` agent-acp answers"
  - "[code://packages/agent-acp/src/connection.ts#L237-L239](../../../../packages/agent-acp/src/connection.ts#L237-L239) - a session's environment: the allowlist with the record's `env` over it"
---

## Objective

A preset row may name its login: the arguments, the hosts its sign-in link may be at, and whether it reads a code. The `antigravity` row names `acp --login`, `accounts.google.com` and a code. An ACP agent answers `loginer()` with that login, the program it found and its environment, only while the record runs the row's own command and finds it.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts` - `AgentLoginShape`, `AgentLogin` and `Agent.loginer`.
- `UPDATE: packages/sdk/src/index.ts` - exports the two types.
- `UPDATE: packages/agent-acp/src/presets.ts` - `AcpPreset.login`, and the `antigravity` row's.
- `UPDATE: packages/agent-acp/src/types.ts` - `AcpOptions.login`, the row's login, set by the plugin alone.
- `UPDATE: packages/agent-acp/src/plugin.ts` - a record that runs the row's own command carries the row's login.
- `UPDATE: packages/agent-acp/src/agent.ts` - `loginer()`.
- `CREATE: packages/agent-acp/test/agent-acp-login.test.ts` - the cases in *Validation*.

## Steps

1. Add `AgentLoginShape` `{ args: string[]; link?: { hosts: string[] }; code?: boolean }` to the sdk types.
2. Add `AgentLogin`: the shape, `program` absolute, `env` and `secrets`.
3. Add `loginer?(): AgentLogin | undefined` to `Agent`, saying only a shipped row's login may be answered.
4. Add `login?: AgentLoginShape` to `AcpPreset`, and `login: { args: ['acp', '--login'], link: { hosts: ['accounts.google.com'] }, code: true }` to `antigravity`.
5. Set `login` in `optionsOfRecord` from the row only when `rowId` is set.
6. Answer `loginer()` in `acpAgent`: nothing without `login`, or where `onPath` finds no program on the session's PATH.
7. Answer the absolute program, the row's arguments, the allowlist with the record's `env` over it, and the record's credential values.
8. Write the cases in *Validation*.

## Validation

- `packages/agent-acp/test/agent-acp-login.test.ts` holds these cases, with a fake `agy` in a folder of the case's own, which no case runs:
  - the `antigravity` row names `acp --login`, `accounts.google.com` and a code, and no other row names a login;
  - a record of the row whose program is found answers the fake's absolute path and `acp --login`;
  - a record whose own `args`, `install` or `command` differs answers the row's arguments, or nothing when its command is not the row's;
  - a record whose program is missing answers nothing;
  - the environment is the allowlist with the record's `env` over it, and the record's credential values are its secrets.
- `node tools/test-run.mjs packages/agent-acp` passes.

## Resume

Done 2026-12-07. `AgentLoginShape` and `AgentLogin` are exported from the sdk's types. `loginer` answers a copy of the row's login, so a caller cannot change the row. A record's own `login` key, like its `args` and `install`, reaches nothing. The program is found with `onPath` on the record's PATH, else the daemon's, which is the lookup `missingOf` uses.
