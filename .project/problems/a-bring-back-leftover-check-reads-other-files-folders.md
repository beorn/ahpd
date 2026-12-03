---
title: A bring-back leftover check reads other files' folders
status: open
date: 2026-12-02
severity: minor
refs:
  - "[code://packages/computer/test/computer-git-fetch.test.ts#L258](../../packages/computer/test/computer-git-fetch.test.ts#L258) - `leftOver`, which lists every `ahpd-bringback-` folder in the run's temporary directory"
  - "[code://packages/computer/test/computer-git-fetch.test.ts#L507-L520](../../packages/computer/test/computer-git-fetch.test.ts#L507-L520) - the case that failed"
  - "[code://packages/computer/src/machinegit.ts#L336](../../packages/computer/src/machinegit.ts#L336) - a bring-back makes its scratch folder there"
  - "[code://packages/computer/test/computer-disposable.test.ts#L2160](../../packages/computer/test/computer-disposable.test.ts#L2160) - another file whose machines bring work back in the same run"
---

## Symptom

`computer-git-fetch.test.ts` > "answers nothing to bring back where the machine has committed nothing" failed twice on 2026-12-02, in local runs of the computer suite on two branches that do not touch it (`host/20261202-0142-worktrees-do-not-get-stuck` and `daemon/20261202-0142-a-start-needs-a-token-or-the-flag`):

```
AssertionError: expected [ 'ahpd-bringback-A5C4Cj' ] to deeply equal []
 ❯ packages/computer/test/computer-git-fetch.test.ts:520:24
```

Both runs went through `node tools/test-run.mjs packages/computer` while four builders ran test files beside them. The file alone passed both times, 27 of 27. CI has not shown it.

## Cause

`leftOver` reads every `ahpd-bringback-` folder in `tmpdir()`, which is the whole run's folder, shared by every test file of the run. A bring-back in another file, such as a disposable machine's in `computer-disposable.test.ts`, holds its scratch folder there for a moment, and a check that lands in that moment counts it as this case's. Likely, not proven: the folder's owner was not recorded.

## Impact

A case that fails at random in the computer suite, on a busy machine.

## Workaround

Run the file again alone.

## Fix

Candidates, none chosen:

1. Give the case a temporary folder of its own for the bring-back, and read only that one.
2. Snapshot the `ahpd-bringback-` folders before the case and compare after, so only the folders it made count.
