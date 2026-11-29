---
title: The reap case holds without Docker
status: done
depends: [task-02-a-run-stops-what-it-started.md]
layer: "tools"
refs:
  - "[code://tools/test-reap.ts#L281-L306](../../../../tools/test-reap.ts#L281-L306) - `removeDocker`, which says a listing it could not make"
  - "[code://tools/test-reap.test.ts](../../../../tools/test-reap.test.ts) - the cases that expected the reaper to say nothing"
---

## Objective

The reap cases pass on a machine whose `docker` command is there and whose Docker engine does not answer.
The reaper still says each listing it could not make.

## Files

- `UPDATE: tools/test-reap.test.ts` - `spoken`, which drops the lines that say Docker could not be listed where Docker does not answer, in three cases.

## Steps

1. Add `spoken(said)` beside `engine`.
2. Make `spoken` drop each line that says a listing failed, where Docker does not answer.
3. Check what the reaper said through `spoken` in the three cases that expected nothing.

## Validation

- A `docker` stub answers `--version` and fails every other call.
- With it, the three cases fail on the old test and pass on the new one.
- With the real Docker on Linux, the four cases pass.

## Resume

Done on 2026-11-29.
On 2026-11-29 the Windows runners had the `docker` command and no Docker engine, so `check-windows` failed on #518 and #519.
The reaper said its two listings failed, as task 02 built it, and the cases expected nothing.
A run on such a machine makes nothing in Docker, so the case drops those two lines there.
