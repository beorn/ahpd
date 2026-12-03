---
title: The Claude CLI gets the allowlist
status: todo
depends: [task-02-a-pass-list-is-read-and-checked.md]
layer: "agent-claude"
refs:
  - "[code://packages/agent-claude/src/options.ts#L444-L462](../../../../packages/agent-claude/src/options.ts#L444-L462) - the record's `env` over `process.env`"
  - "[code://packages/agent-claude/src/session/query.ts#L756](../../../../packages/agent-claude/src/session/query.ts#L756) - `ctx.cliEnv = options.env ?? process.env`"
  - "[code://packages/agent-claude/src/usage.ts#L33](../../../../packages/agent-claude/src/usage.ts#L33) - the usage read's CLI"
  - "[code://packages/agent-claude/src/spawn.ts#L155-L158](../../../../packages/agent-claude/src/spawn.ts#L155-L158) - the machine's program"
  - "[code://packages/agent-claude/src/session/servers.ts#L198](../../../../packages/agent-claude/src/session/servers.ts#L198) - the skills reader's environment"
  - npm://@anthropic-ai/claude-agent-sdk@0.3.325 - `sdk.d.ts` L1779-L1781, `env` replaces the environment, and no `env` is `process.env`
---

## Objective

Every Claude CLI that agent-claude starts, the usage read included, gets an `env` built from `Start.childEnv` with the record's `env` over it, never `process.env`.
The program that reaches a machine for a Claude CLI gets the base, `DOCKER_*`, `SSH_AUTH_SOCK` and the machine's `env`.

## Files

- `UPDATE: packages/agent-claude/src/options.ts:444-462` - `toQuery` lays the record's variables over the base; `null` still removes a name.
- `UPDATE: packages/agent-claude/src/session/query.ts:325` - `signedIn` reads the base, not `process.env`.
- `UPDATE: packages/agent-claude/src/session/query.ts:466` - the CLI's `env` starts from the base.
- `UPDATE: packages/agent-claude/src/session/query.ts:586` - the `env` given to the SDK is always set, from the base.
- `UPDATE: packages/agent-claude/src/session/query.ts:756` - `ctx.cliEnv` is the env the CLI got.
- `UPDATE: packages/agent-claude/src/usage.ts:33` - the usage read starts from the plugin host's base.
- `UPDATE: packages/agent-claude/src/spawn.ts:155-158` - the machine's program gets the base and its own names.
- `UPDATE: packages/agent-claude/src/session/servers.ts:198` - the skills reader reads `ctx.cliEnv` only.
- `CREATE: packages/agent-claude/test/agent-claude-child-env.test.ts` - the cases in *Validation*.

## Steps

1. Read every `process.env` in `packages/agent-claude/src` and list the ones that build a CLI's environment.
2. Replace each with the base from `Start.childEnv`, or from the plugin host for the usage read.
3. Always hand the SDK an `env`, because a query with none gives the CLI `process.env`.
4. Keep the pushed `ANTHROPIC_API_KEY` and the helper variables over the base, as today.
5. Give the machine's program the base, each `DOCKER_*` name and `SSH_AUTH_SOCK` from `process.env`, then the machine's `env`.
6. Log the held-back names once per command.

## Validation

- `packages/agent-claude/test/agent-claude-child-env.test.ts`: the fake SDK's options carry an `env` without a test variable `ANTHROPIC_API_KEY`, with no record `env`.
- The same file: a record `env` of `{ "ANTHROPIC_API_KEY": { "fromEnv": "ANTHROPIC_API_KEY" } }` puts it back.
- The same file: the usage read's `env` holds the token and not the held-back names.
- The agent-claude suite passes.

## Resume

