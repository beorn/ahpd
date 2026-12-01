---
title: A vault case has a Windows budget
domain: daemon
status: planned
priority: high
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - git://7e6df0717 - the last commit that holds the problem `a-vault-port-case-times-out-on-windows.md`, with its sighting
  - "[code://packages/server/test/vault-port.test.ts#L47-L67](../../../../packages/server/test/vault-port.test.ts#L47-L67) - `cli`, which starts the daemon from source and kills it after 15 s"
  - "[code://packages/server/test/vault-port.test.ts#L72-L96](../../../../packages/server/test/vault-port.test.ts#L72-L96) - the two cases, each with 20 s"
  - "[code://tools/wait.ts#L22-L31](../../../../tools/wait.ts#L22-L31) - `IMPORT_CASE_MS`, the pattern of a budget per platform"
---

## Goal

The cases of `vault-port.test.ts` pass on a busy Windows runner.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `7fe4ca211`.

### Gaps

- Each case starts the daemon from TypeScript source through `scripts/dev.mjs`. The second case starts it twice.
- In four passing Windows runs, the first case took 3.3 s to 7.4 s, and the second 4.2 s to 6.7 s.
- In run 46226948316, the first case took 14.2 s, and the second hit its 20 s limit.
- `cli` kills a daemon after 15 s, so a start of 14.2 s was near that limit too.

## Answers

| What | Source | Task |
| --- | --- | --- |
| On Windows, a start gets 40 s before its kill, and a case gets 40 s for each start it makes | Softov, 2026-11-30: "A Windows budget" | 01 |
| Linux and macOS keep 15 s for a start and 20 s for a case | Softov, 2026-11-30: "A Windows budget" | 01 |
| The cases keep starting the daemon from source | Softov, 2026-11-30: "A Windows budget", over "Start from the built daemon" | - |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-start-has-40-s-on-windows](task-01-a-start-has-40-s-on-windows.md) | implemented | - |

## Risks and tradeoffs

- A stuck daemon on Windows takes 40 s to fail. - The kill still ends it, and the case says what it saw.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** `check-windows` on the PR, then Softov's review.
- **Open questions:** none.
- **Watch out for:** the kill timer and the case budget move together, so a kill always comes before vitest's timeout.

## Final verification checklist

- [ ] `check-windows` passes on the fix's PR.
