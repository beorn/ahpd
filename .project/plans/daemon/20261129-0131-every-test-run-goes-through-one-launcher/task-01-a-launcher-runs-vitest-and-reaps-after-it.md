---
title: A launcher runs vitest and reaps after it
status: done
depends: []
layer: "tools"
refs:
  - git://5325323da - beorn's fork: `tools/test-run.mjs` and `tools/test-run.test.ts`
  - "[code://tools/test-tmpdir.ts](../../../../tools/test-tmpdir.ts) - the run folder, the run id and `armReap`"
  - "[code://tools/test-reap.ts#L314-L345](../../../../tools/test-reap.ts#L314-L345) - `reap` and `armReap`"
---

## Objective

`node tools/test-run.mjs <vitest args>` runs vitest as its child in a run folder of its own, and reaps the run after vitest exits, however it exits.

## Files

- `CREATE: tools/test-run.mjs` - the launcher.
- `CREATE: tools/test-run.test.ts` - the launcher's cases.
- `UPDATE: tools/test-tmpdir.ts` - takes `AHPD_TEST_RUN` and the run folder from the launcher when they are set, and makes its own when not.
- `UPDATE: tools/test-reap.ts` - `reap` callable from a plain Node script, if it is not.

## Steps

1. Read `git show 5325323da:tools/test-run.mjs` and its test in `/github/ahpd`.
2. Make the run folder, and set `TMPDIR`, `TEMP`, `TMP`, `HOME`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME` and `XDG_STATE_HOME` under it.
3. Set `AHPD_TEST_RUN` to a new UUID.
4. Start vitest as a child in its own process group, with those variables.
5. Pass SIGINT and SIGTERM on to vitest, and wait for it to exit.
6. Call `reap` with the run id after vitest exits, on success, failure, a signal or SIGKILL.
7. Remove the run folder, and say a folder Windows holds, as `test-tmpdir.ts` does.
8. Exit with vitest's code, or 128 plus its signal.
9. Reuse the run id and folder in `test-tmpdir.ts` when the launcher sets them.
10. Write `test-run.test.ts` with beorn's cases on ahpd's reaper.

## Validation

- `test-run.test.ts`: a run leaves no detached grandchild, on success, on failure, on SIGINT and on SIGTERM.
- `test-run.test.ts`: after a SIGKILL to vitest, the launcher stops its processes and removes its labelled container.
- `test-run.test.ts`: the run's `HOME` is the run folder.
- The launcher's exit code is vitest's.

## Resume

Done 2026-11-29.
`tools/test-run.mjs` runs `vitest run` with its arguments as a child, in a process group of its own on Linux and macOS.
The run gets a folder from `mkdtemp`, by its long name, and a new UUID in `AHPD_TEST_RUN`.
`TMPDIR`, `TEMP` and `TMP` name the folder, and `HOME` is its `home` folder.
`XDG_CONFIG_HOME`, `XDG_CACHE_HOME` and `XDG_STATE_HOME` are its `config`, `cache` and `state` folders, so the config folder is the one `test-tmpdir.ts` already set.
`AHPD_TEST_RUN_DIR` names the folder for the setup.
The first `SIGINT` or `SIGTERM` goes to vitest's group, and a second one sends `SIGKILL` to the group.
On Windows there is no group, and vitest gets a Ctrl-C through the console that it shares.
There, a second signal stops the vitest tree with `taskkill /T /F`.
After vitest exits, the launcher calls `reap` with the run id, then `removeRun`, and exits with vitest's code or 128 plus its signal.
`tools/test-tmpdir.ts` takes the folder and the id when both are set, and leaves the folder to the launcher.
It deletes `AHPD_TEST_RUN_DIR` before any worker starts, so a vitest that a test starts makes a run of its own.
`removeRun` is the old folder removal of the teardown, exported for the launcher.
`tools/test-reap.ts` is unchanged: a plain Node 22.18 script imports it, because Node strips the types.
`tools/test-run.test.ts` has 7 cases.
Five cases on Linux and macOS stop a detached grandchild after success, failure, `SIGINT`, `SIGTERM` and a `SIGKILL` to vitest.
The exit codes are 0, 1, 130, 143 and 137.
The `SIGKILL` case also checks that the labelled container and volume are gone where Docker answers.
Two cases check the run's home and folders and the exit code on every platform.
With the launcher's `reap` taken out, the `SIGINT`, `SIGTERM` and `SIGKILL` cases fail.
On Windows the launcher also sets `USERPROFILE` to the run's home, which `os.homedir()` reads there, and the home case checks `homedir()` on every platform.
The setup sets `core.longpaths=true` for git beside `core.autocrlf`, because the run's home has no global git config.
