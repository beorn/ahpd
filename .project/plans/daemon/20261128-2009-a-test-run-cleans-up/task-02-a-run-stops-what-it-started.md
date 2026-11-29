---
title: A run stops what it started
status: done
depends: [task-01-a-run-has-an-id-and-labels.md]
layer: "tools"
refs:
  - "[code://tools/test-tmpdir.ts](../../../../tools/test-tmpdir.ts) - the teardown"
---

## Objective

The teardown stops the run's processes and removes its labelled Docker objects, on every platform and on a signal.

## Files

- `UPDATE: tools/test-tmpdir.ts` - the teardown stops processes and removes containers and volumes.
- `CREATE: tools/test-reap.ts` - finds the run's processes on each platform and stops them.
- `CREATE: tools/test-reap.test.ts` - a detached grandchild, a container and a volume, on success and on SIGINT.
- `DELETE: .project/problems/a-git-fetch-case-leaves-its-machine-in-docker.md` - this plan ends it.

## Steps

1. Find the run's processes by `AHPD_TEST_RUN` in their environment on Linux, macOS and Windows.
2. Stop them by process group on Linux and macOS, and with `taskkill /T` on Windows.
3. Remove containers and volumes with the run label, with `docker rm -f` and `docker volume rm`.
4. Run the teardown on SIGINT and SIGTERM too.
5. Write one line for each thing the teardown cannot stop or remove.
6. Write the tests, and delete the problem file.

## Validation

- `tools/test-reap.test.ts`: nothing of the run stays after success and after SIGINT.
- The full suite leaves no `ahpd-gitfetch-*` container behind.
- `check` and `check-windows` pass.

## Resume

Done 2026-11-28.
`tools/test-reap.ts` finds the run's processes by `AHPD_TEST_RUN` in `/proc` on Linux and in `ps -E` on macOS.
It stops a process group whose leader carries the id, never the runner's own group.
On Windows it reads no environment, by Softov's choice of "Tree kill only".
It stops each tree under the runner with `taskkill /T /F`, from a CIM list of parents and start times.
It then removes the labelled containers, their own `ahpd-git-<name>` volumes, and the labelled volumes.
The teardown leaves the runner's own workers, which close after it.
A run stopped by a signal runs the same cleanup in the `exit` handler, because vitest answers `SIGINT` and `SIGTERM` with `process.exit()`.
Each failure is one `test-reap:` line.
`tools/test-reap.test.ts` has four cases.
The case of a process whose parent has exited is skipped on Windows, where no tree holds it.
The `SIGINT` case is skipped on Windows, which cannot send a `SIGINT` to another process.

