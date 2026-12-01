---
title: A left-behind case waits 5 s
domain: container
status: planned
priority: high
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - git://e8e521820 - the rc.4 bump, CI run 46371146482, job processes (2/2), where the case failed
  - "[code://packages/computer/test/computer-disposable.test.ts#L122-L130](../../../../packages/computer/test/computer-disposable.test.ts#L122-L130) - `until`, 1000 tries of 5 ms by default"
  - "[code://packages/computer/test/computer-disposable.test.ts#L1116](../../../../packages/computer/test/computer-disposable.test.ts#L1116) - a wait of 400 tries"
  - "[code://packages/computer/test/computer-disposable.test.ts#L1141](../../../../packages/computer/test/computer-disposable.test.ts#L1141) - a wait of 400 tries"
  - "[code://packages/computer/test/computer-disposable.test.ts#L1157](../../../../packages/computer/test/computer-disposable.test.ts#L1157) - the wait that failed, 400 tries"
---

## Goal

The left-behind machine cases pass on a busy runner.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `cd74fcd35`.

### Gaps

- On 2026-11-30, `ignores a leave for a session the machine does not hold` failed with `still waiting after 400 tries` at line 1157.
- The case waits 400 tries of 5 ms, 2 s, for the removal subprocess of the scripted Docker.
- Three waits in the file use 400 tries. The other 38 use the default of 1000 tries, and two use 4000.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The three waits take the default of 1000 tries | Softov, 2026-11-30: "The default, 1000" | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-waits-take-the-default](task-01-the-waits-take-the-default.md) | implemented | - |

## Risks and tradeoffs

- A runner slower than 5 s for the removal fails the case again.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** every CI job on the PR, then Softov's review.
- **Open questions:** none.
- **Watch out for:** nothing.

## Final verification checklist

- [ ] Every CI job passes on the fix's PR, `processes` included.
