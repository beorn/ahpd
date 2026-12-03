---
title: A run left running reads interrupted
domain: cofold
status: planned
priority: high
created: 2026-12-01
revalidated: 2026-12-01
refs:
  - git://da2af9b01 - the last commit that holds the problem file `a-resumed-cofold-run-reads-complete-on-windows.md`
  - "[code://packages/agent-cofold/test/agent-cofold-plugin.test.ts#L345-L358](../../../../packages/agent-cofold/test/agent-cofold-plugin.test.ts#L345-L358) - `pausedRun`, which gives up after 400 zero timers with no error"
  - "[code://packages/agent-cofold/test/agent-cofold-plugin.test.ts#L360-L438](../../../../packages/agent-cofold/test/agent-cofold-plugin.test.ts#L360-L438) - the case that failed on Windows"
  - "[code://packages/agent-cofold/src/transcript.ts#L50-L55](../../../../packages/agent-cofold/src/transcript.ts#L50-L55) - `INTERRUPTED`, the error a paused run's turn ends with"
  - "[code://packages/agent-cofold/src/transcript.ts#L289-L299](../../../../packages/agent-cofold/src/transcript.ts#L289-L299) - the turn's state by run status, where `running` reads `complete`"
  - "[code://packages/agent-cofold/src/agent.ts#L1120-L1135](../../../../packages/agent-cofold/src/agent.ts#L1120-L1135) - `transcript`, a past conversation read without starting anything"
  - "[code://packages/agent-cofold/test/agent-cofold-store.test.ts#L637-L760](../../../../packages/agent-cofold/test/agent-cofold-store.test.ts#L637-L760) - the read-back cases, where the new case goes"
  - https://github.com/microsoft/agent-host-protocol/blob/v1.0.0/types/channels-chat/actions.ts#L499-L500 - the turn that ends in an error
---

## Goal

A cofold run that a dead process left `running` reads back as an interrupted turn, not as a finished one.
The case that tests a resumed run waits for its run to pause, and fails with a reason when it never does.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `da2af9b01`.

### Symptom

| Case | Run | What it said |
| --- | --- | --- |
| resumes a paused run and shows the open turn once to a client that subscribes after | 46546600761, `windows (1/4)`, main at `21cb0cd61` | `expected 'complete' to be 'error'` at line 437, after 1594 ms |

### Cause

- `pausedRun` polls the store 400 times with a 0 ms timer, then returns with no error.
- On a slow Windows runner, it returns while the first host's run is still `running`.
- The second host reads the turn through `turnsOf`. A run status other than `failed`, `awaiting` or `cancelled` reads `complete`, so `running` reads `complete`.
- The same read applies to any run a crash left `running`, so a person sees a turn that never ended as finished.

### Gaps

- `turnsOf` has no state for a run that no process runs.
- `stopped` is a run that a limit ended on purpose, so it stays `complete`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fix both the wait and the read-back | Softov, 2026-12-01: "Both: the wait and the read-back" | 01, 02 |
| A run left `running` ends in VS Code's error for a turn cut off | Softov, 2026-12-01: "reads back as an interrupted error, as VS Code reads a turn whose agent went away" | 01 |
| That error is not resumable, because the run has no question to continue on | (defaulted: a resume continues a run on its pending question) | 01 |
| The wait polls every 10 ms for 10 s, then throws | (defaulted: a bound that a slow runner meets, with a reason when it does not) | 02 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-running-run-reads-interrupted](task-01-a-running-run-reads-interrupted.md) | implemented | - |
| [02 - the-case-waits-for-the-pause](task-02-the-case-waits-for-the-pause.md) | implemented | - |

## Risks and tradeoffs

- A turn that a crash cut off now shows an error where it showed a finished turn. This is the change that Softov chose.
- A run that is live in this process is also `running` in the store. Task 01 checks that the host reads a transcript only for a session with no live run.

## Resume state

- **Done so far:** tasks 01 and 02 are implemented. A run left `running` reads back as an error with `executionInterrupted` and no `resumable`. `pausedRun` waits by the clock and throws when the run does not pause.
- **Next action:** nothing in this plan. `implemented.md` records what was built.
- **Open questions:** none.
- **Watch out for:** `INTERRUPTED` says `resumable: true`, and the part for a `running` run must not. `pausedRun` is called with the plugin's store root; the earlier call passed `join(root, 'cofold')`, a folder the store never writes to.

## Final verification checklist

- [ ] A run left `running` reads back as an error, with `executionInterrupted` and no `resumable`.
- [ ] A paused run still reads back resumable.
- [ ] `pausedRun` throws when the run never pauses.
- [ ] The agent-cofold suites pass on Linux, and `check-windows` passes on the PR.
