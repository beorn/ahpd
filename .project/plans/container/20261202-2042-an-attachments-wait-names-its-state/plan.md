---
title: An attachments wait names its state
domain: container
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
problems:
  - problems/an-attachments-case-hangs-on-windows.md
refs:
  - "[code://packages/computer/test/computer-attachments.test.ts#L96-L131](../../../../packages/computer/test/computer-attachments.test.ts#L96-L131) - `until` counts tries, and `advanceUntil` counts turns of the clock"
  - "[code://packages/computer/test/computer-attachments.test.ts#L64-L72](../../../../packages/computer/test/computer-attachments.test.ts#L64-L72) - `held`, the scripted Docker's state as a case reads it"
  - "[code://packages/computer/test/fixtures/docker.mjs#L49-L105](../../../../packages/computer/test/fixtures/docker.mjs#L49-L105) - the lock a call holds, and the state written beside the file and renamed over it"
  - "[code://packages/computer/test/fixtures/lock.mjs#L43-L56](../../../../packages/computer/test/fixtures/lock.mjs#L43-L56) - `takeLock`, which waits up to 10 s for a lock a dead call left"
  - "[code://tools/wait.ts#L1-L10](../../../../tools/wait.ts#L1-L10) - `WAIT_MS`, a wait by the clock that fails before the case's 20 s"
  - https://github.com/ahpio/ahpd/actions/runs/46879529967 - #598's run, the disposable case timed out at 20 000 ms
---

## Goal

A wait in the attachments cases fails by the clock, inside the case's own budget.
Its error says what it waited for and what the scripted CLIs held at that moment.
The next Windows sighting then names the cause, which no run has recorded so far.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `origin/main` on 2026-12-02.

### Gaps

- `until` waits `Math.ceil(ms / 5)` tries of a 5 ms timer. A Windows timer fires at about 15.6 ms, so a 15 s wait lasts about 47 s. Vitest ends the case at 20 s first. The case fails as a time out, with no word from the wait.
- `advanceUntil` counts 400 turns of 5 real ms and one faked second each, so its real length has no bound either.
- Neither error names the condition, and neither records the state files the condition reads.
- The problem's second candidate is built already: `docker.mjs` writes its state beside the file and renames it over, with retries on a Windows refusal.
- A call killed while it holds `<state>.lock` runs no exit handler on Windows, so each later call waits up to 10 s in `takeLock`. Not proven: no run recorded a lock.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Plan the fix of the attachments hang now | Softov, 2026-12-02: "Plan it now" | 01 |
| The first task makes the waits name what they waited for and records the scripted CLI's state | Softov, 2026-12-02, with the problem's first candidate | 01 |
| A wait ends by the real clock at `WAIT_MS`, not by a count of tries | (defaulted: `tools/wait.ts` says a wait fails with its own words before vitest ends the case) | 01 |
| The cause gets its own fix once a run records it; this plan does not guess one | (defaulted: the problem says the cause is not proven) | - |

## Proposed architecture

- **State flow** - each case names the state files it gave the scripted CLIs. At a time out the wait reads each one and puts its account in the error. The account holds the last calls, the machines, the count of commands, and the lock folder with its age.
- **Layer responsibilities** - `computer-attachments.test.ts` alone. The fixtures and `tools/wait.ts` stay as they are.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A wait names what it waited for](task-01-a-wait-names-what-it-waited-for.md) | done | - |

## Risks and tradeoffs

- A wait now fails at 15 s, where a slow runner once had 20 s - each case passes in under 1.3 s on Windows.
- The account reads each state file again at the time out - a failed read is one line of it, under the wait's own error.

## Resume state

- **Done so far:** task 01, on 2026-12-02.
- **Next action:** read the account in the next Windows sighting, and plan the fix of its cause.
- **Open questions:** none.
- **Watch out for:** the disposable case fakes `setTimeout`, so a real wait uses `realSetTimeout`. `Date.now` is not faked there.

## Final verification checklist

- [x] Every `until` and `advanceUntil` in the file names what it waits for.
- [x] A wait that never holds fails at about `WAIT_MS` with the name and the account, before vitest's 20 s.
- [x] `node tools/test-run.mjs packages/computer/test/computer-attachments.test.ts` passes.
