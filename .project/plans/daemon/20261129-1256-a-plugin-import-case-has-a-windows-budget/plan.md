---
title: A plugin import case has a Windows budget
domain: daemon
status: planned
priority: high
created: 2026-11-29
revalidated: 2026-11-29
refs:
  - git://a2377ad7a - the last commit that holds the problem `plugin-import-cases-time-out-at-twenty-seconds-on-windows.md`, with its sightings
  - "[code://tools/wait.ts#L21-L29](../../../../tools/wait.ts#L21-L29) - `IMPORT_CASE_MS`, 20 s on every platform"
  - "[code://vitest.config.ts#L29-L38](../../../../vitest.config.ts#L29-L38) - `testTimeout`, the pattern of a longer limit on Windows"
  - "[code://packages/server/test/plugin-load.test.ts#L313-L369](../../../../packages/server/test/plugin-load.test.ts#L313-L369) - the first-party plugin cases that time out"
  - "[code://packages/server/test/plugin-ids.test.ts#L4](../../../../packages/server/test/plugin-ids.test.ts#L4) - another file on the same budget"
  - "[code://packages/agent-pi/test/agent-pi-lazy.test.ts#L10](../../../../packages/agent-pi/test/agent-pi-lazy.test.ts#L10) - another file on the same budget"
---

## Goal

A case whose first import of a plugin's source is the work under test has time for that import on a Windows runner.
#528 cannot merge while `check-windows` fails on such a case.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `a2377ad7a`.

### Gaps

- `IMPORT_CASE_MS` is 20 s on every platform.
- On Windows, `loads computer with the options schema in its package.json` took 12340 ms and 14857 ms in two passing runs, and more than 20000 ms on #528 and #429.
- On #528, `loads agent-pi with the options schema in its package.json` took 16680 ms in the same job.

## Answers

| What | Source | Task |
| --- | --- | --- |
| `IMPORT_CASE_MS` is 60 s on Windows and stays 20 s elsewhere | Softov, 2026-11-29: "A Windows budget of 60 s" | 01 |
| The cases keep loading each first-party plugin through the loader | Softov, 2026-11-29: "A Windows budget of 60 s", over reading the schema without the import | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-import-budget-is-60-s-on-windows](task-01-the-import-budget-is-60-s-on-windows.md) | implemented | - |

## Risks and tradeoffs

- The cases stay slow on Windows. - A runner four times slower than a passing run still fails, and gets a problem file.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** `check-windows` on the PR, then Softov's review.
- **Open questions:** none.
- **Watch out for:** `agent-pi-lazy.test.ts` also bounds its import with `within(..., IMPORT_CASE_MS)`, so that bound grows too.

## Final verification checklist

- [ ] `check-windows` passes on the fix's PR.
- [ ] `check-windows` passes on #528 once the fix is on main.
