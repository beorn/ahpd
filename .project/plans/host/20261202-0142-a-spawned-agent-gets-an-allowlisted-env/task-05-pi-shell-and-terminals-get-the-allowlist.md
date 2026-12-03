---
title: pi's shell and the host terminals get the allowlist
status: done
depends: [task-02-a-pass-list-is-read-and-checked.md]
layer: "agent-pi, sdk"
refs:
  - "[code://packages/agent-pi/src/backend.ts#L316-L339](../../../../packages/agent-pi/src/backend.ts#L316-L339) - pi's shell tool, rebuilt only when the record names `env`"
  - "[code://packages/sdk/src/machines/terminals.ts#L418-L423](../../../../packages/sdk/src/machines/terminals.ts#L418-L423) - a host terminal's environment"
  - "[code://packages/sdk/src/host/shellauth.ts#L508-L522](../../../../packages/sdk/src/host/shellauth.ts#L508-L522) - `envFor` reads `process.env` for the askpass names"
  - npm://@earendil-works/pi-coding-agent@1.5.2 - `dist/core/tools/bash.js` L159-L165, the spawn context starts from `getShellEnv()`
---

## Objective

Every command of pi's shell tool runs with the base, pi's own `PATH` entry, and the record's `env` over them.
A host terminal starts from the base with `shellEnv` over it.
The shell authentication helper sets its askpass when the child's base has none.

## Files

- `UPDATE: packages/agent-pi/src/backend.ts:316-339` - the shell tool is always rebuilt, and its spawn hook replaces the base.
- `UPDATE: packages/sdk/src/machines/terminals.ts:418-423` - `shellEnvOf(base, shellEnv)` in place of `shellEnvOf(process.env, shellEnv)`.
- `UPDATE: packages/sdk/src/host/shellauth.ts:508-522` - `envFor` takes the base and reads `SSH_ASKPASS` and `GIT_ASKPASS` from it.
- `UPDATE: packages/agent-pi/test/agent-pi-tools.test.ts` - the shell tool's environment cases.
- `UPDATE: packages/sdk/test/shell-authentication-env.test.ts` - the askpass case.

## Steps

1. Build pi's shell tool on every open, with a spawn hook that sets `env` to the base.
2. Keep pi's `PATH` entry in the hook, and lay the record's `env` over the base.
3. Keep leaving out pi's shell tool when a host tool of the same name stands in for it.
4. Start a host terminal from the base, with `shellEnv` over it.
5. Pass the base to `envFor`, and read the askpass names from it.

## Validation

- `packages/agent-pi/test/agent-pi-tools.test.ts`: a command's environment has no test variable outside the base.
- The same file: that holds with and without a record `env`, and pi's `PATH` entry stays.
- A host terminal case: `shellEnv` `{ "XDG_CONFIG_HOME": null }` removes the name from the base.
- `packages/sdk/test/shell-authentication-env.test.ts`: with `GIT_ASKPASS` set on the process and not passed, the helper sets its own.
- The agent-pi and sdk suites pass.

## Resume

