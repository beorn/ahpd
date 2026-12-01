---
title: A run drops the host's askpass
status: implemented
depends: [task-02-every-test-script-calls-the-launcher.md]
layer: "tools"
refs:
  - "[code://packages/sdk/src/host/shellauth.ts#L511-L520](../../../../packages/sdk/src/host/shellauth.ts#L511-L520) - the variables a host gives a session's shell, and the two it keeps when already set"
  - "[code://tools/test-tmpdir.ts#L40-L60](../../../../tools/test-tmpdir.ts#L40-L60) - the run's environment, set before any worker starts"
  - "[code://tools/test-run.mjs#L51-L65](../../../../tools/test-run.mjs#L51-L65) - the launcher's environment for vitest"
---

## Objective

A test run started inside an ahpd session sees none of that session's askpass variables, so the shell-authentication cases pass in any shell.

## Files

- `UPDATE: tools/test-tmpdir.ts:40-60` - delete the askpass variables from `process.env` before any worker starts.
- `UPDATE: tools/test-run.mjs:51-65` - leave the same variables out of vitest's environment.
- `UPDATE: tools/test-run.test.ts` - a run started with the variables set gives its tests none of them.
- `UPDATE: DEVELOPER.md` - one sentence on what a run drops.

## Steps

1. Name the variables once in `test-tmpdir.ts`: `SUDO_ASKPASS`, `SSH_ASKPASS`, `SSH_ASKPASS_REQUIRE`, `GIT_ASKPASS`, `AHPD_SHELL_AUTH_SOCKET` and `AHPD_SHELL_AUTH_TOKEN`.
2. Delete them from `process.env` at the start of the `globalSetup`.
3. Leave them out of the environment the launcher gives vitest.
4. Add the case to `test-run.test.ts`.
5. Run the sdk suite with the variables set in the shell, and see the shell-authentication cases pass.

## Validation

- `test-run.test.ts`: a run started with `SSH_ASKPASS` and `AHPD_SHELL_AUTH_TOKEN` set gives its test neither.
- The sdk suite passes through the test queue with those variables set in the calling shell.
- `tools/` passes through the test queue.

## Resume

Implemented 2026-11-29.
`tools/test-tmpdir.ts` exports `ASKPASS_VARS`, the six variables a host gives a session's shell in `envFor` of `packages/sdk/src/host/shellauth.ts`: `SUDO_ASKPASS`, `SSH_ASKPASS`, `SSH_ASKPASS_REQUIRE`, `GIT_ASKPASS`, `AHPD_SHELL_AUTH_SOCKET` and `AHPD_SHELL_AUTH_TOKEN`.
`globalSetup` deletes them from `process.env` before any worker starts, and `tools/test-run.mjs` imports the list and leaves them out of the environment it gives vitest.
`tools/test-run.test.ts` starts the launcher with the six set to `host-value-<n>` and checks that the fixture's test reports `null` for each.
With the launcher's filtering and the setup's deletion taken out, that case fails.
Through the test queue, with the six variables set in the calling shell, `tools/` passed 392 tests with 2 skipped.
`packages/sdk` passed 5489 with 6 skipped, so the shell-authentication cases pass in an ahpd session's shell.
`pnpm typecheck` passes.
DEVELOPER.md says what a run drops.
