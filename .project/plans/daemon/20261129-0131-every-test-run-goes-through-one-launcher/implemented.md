---
title: Every test run goes through one launcher - implemented
date: 2026-11-29
refs:
  - git://6f981cb1b - the launcher and its cases
  - "[code://tools/test-run.mjs](../../../../tools/test-run.mjs)"
  - "[code://tools/test-run.test.ts](../../../../tools/test-run.test.ts)"
  - "[code://tools/test-tmpdir.ts](../../../../tools/test-tmpdir.ts)"
  - "[code://packages/sdk/src/host/shellauth.ts#L508-L521](../../../../packages/sdk/src/host/shellauth.ts#L508-L521) - the variables a host gives a session's shell"
---

Every test run now starts from `tools/test-run.mjs`: the root scripts, each package's `pnpm test` and the CI computer shards.
The launcher runs vitest as its child, with a run folder, a run id and a private home.
After vitest exits, it stops the run's processes, removes the run's labelled containers and volumes, and removes the folder.
That holds also when vitest is killed with `SIGKILL`, which runs no teardown.

## What was built

- [`code://tools/test-run.mjs`](../../../../tools/test-run.mjs) - the launcher.
  It makes the run folder and sets `TMPDIR`, `TEMP`, `TMP`, `HOME` and the three XDG folders under it.
  It sets `AHPD_TEST_RUN` to a new UUID and `AHPD_TEST_RUN_DIR` to the folder.
  It starts vitest in a process group of its own on Linux and macOS, and passes the first `SIGINT` or `SIGTERM` to the group.
  A second signal sends `SIGKILL` to the group, or on Windows stops the vitest tree with `taskkill /T /F`.
  It then calls `reap` with the run id and `removeRun` on the folder, and exits with vitest's code or 128 plus its signal.
  On Windows it also sets `USERPROFILE` to the run's home, because `os.homedir()` reads it there before it asks the system.
  It does not set `HOMEDRIVE` or `HOMEPATH`, because `homedir()` does not read them when `USERPROFILE` is set.
- [`code://tools/test-tmpdir.ts`](../../../../tools/test-tmpdir.ts) - takes the launcher's folder and id when both are set, and leaves the folder to the launcher.
  It also sets `core.longpaths=true` for git beside `core.autocrlf`, because the run's home has no global config where a machine sets it.
  It deletes `AHPD_TEST_RUN_DIR` before any worker starts, so a vitest that a test starts makes a run of its own.
  `removeRun` is its old folder removal, exported for the launcher.
- [`code://tools/test-tmpdir.ts`](../../../../tools/test-tmpdir.ts) - names the six askpass variables a host gives a session's shell in `ASKPASS_VARS` and deletes them from `process.env` before any worker starts.
  They are `SUDO_ASKPASS`, `SSH_ASKPASS`, `SSH_ASKPASS_REQUIRE`, `GIT_ASKPASS`, `AHPD_SHELL_AUTH_SOCKET` and `AHPD_SHELL_AUTH_TOKEN`.
- [`code://tools/test-run.mjs`](../../../../tools/test-run.mjs) - imports that list and leaves the same six out of the environment it gives vitest.
  A run started in an ahpd session's shell then sees none of them.
- [`code://tools/test-run.test.ts`](../../../../tools/test-run.test.ts) - the launcher's cases, including one that starts the launcher with the six set and checks the fixture's test saw none.
- `package.json`, the 13 package manifests and `.github/workflows/ci.yml` call the launcher in place of `vitest run`.
- DEVELOPER.md says what the launcher gives a run.

## Verified

- `tools/test-run.test.ts`, 7 cases.
  Five cases on Linux and macOS stop a detached grandchild after success, failure, `SIGINT`, `SIGTERM` and a `SIGKILL` to vitest.
  Their exit codes are 0, 1, 130, 143 and 137, the run folder is gone, and a process of the outer run is still there.
  The `SIGKILL` case also removes a labelled container and volume where Docker answers.
  Two cases on every platform check the exit code, and that `HOME` and `homedir()` are the run's `home` folder.
  They also check that the XDG folders are in the run folder.
- With the launcher's `reap` taken out, the `SIGINT`, `SIGTERM` and `SIGKILL` cases fail.
- Through the test queue, these suites passed: activepieces 177, agent-acp 412, agent-claude 755, agent-cofold 335 and agent-pi 283 tests.
  bot 288, push 79, tasks 70, tunnel-devtunnel 101 and webhook 124 tests also passed.
  sdk passed 5464 tests with 6 skipped, server passed 2011 with 2 skipped, and computer passed 701 with 4 skipped.
  `tools/` passed 11 tests.
- Through the launcher: `pnpm test` in `packages/agent-claude` passed 755 tests, and in `packages/agent-pi` it passed 283.
- Through the launcher: the 33 other test files that read `HOME`, `homedir()` or an XDG folder passed 893 tests with 4 skipped.
  No labelled container or volume was left after the runs.
- After `USERPROFILE` and `core.longpaths`, `tools/` passed 11 tests, agent-acp 412, and sdk 5464 with 6 skipped, through the test queue.
  `tools/test-run.test.ts` passed 7 of 7 through the launcher.
- `pnpm typecheck` passes.
  `tools/` is not in `tsconfig.json`, and `tools/test-run.test.ts` and `tools/test-tmpdir.ts` also pass `tsc` with a config that includes them.
- `tools/test-run.test.ts`, 8 cases: the askpass case starts the launcher with the six variables set and the fixture's test reports none of them.
  With the launcher's filtering and the setup's deletion taken out, that case fails.
- Through the test queue with the six variables set in the calling shell, `tools/` passed 392 tests with 2 skipped.
  The sdk suite passed 5489 with 6 skipped.
  The shell-authentication cases pass in a shell that carries them.

## Departures from the plan

- `tools/test-reap.ts` is unchanged, because a plain Node 22.18 script imports it already: Node strips the types.
- The launcher names the folder for the setup in a new variable, `AHPD_TEST_RUN_DIR`.
  The setup deletes it before the workers start, so a nested vitest does not reap the outer run by its id.
- `XDG_CONFIG_HOME` is the run's `config` folder, the one that `test-tmpdir.ts` already set, and not `home/.config` as in 5325323da.
  `XDG_CACHE_HOME` and `XDG_STATE_HOME` are its `cache` and `state` folders.
- A second `SIGINT` or `SIGTERM` stops vitest at once, as the plan's risks say.
  In 5325323da a second signal does nothing.
- On Windows the launcher does not pass the first signal on, because vitest shares the console and gets the Ctrl-C itself.
- No test failed on the private `HOME`, so step 4 of task 02 changed no test.

## Left for later

- `check-windows` is the first run of the launcher on Windows, and of `USERPROFILE` and `core.longpaths` there.
- No Node 22 is on this machine, so it is not known whether Node 22 writes a type stripping warning when the launcher imports `test-reap.ts`.
  Node 24.19 writes none.
