---
title: A wait names what it waited for
status: done
depends: []
layer: "computer tests"
refs:
  - "[code://packages/computer/test/computer-attachments.test.ts#L96-L131](../../../../packages/computer/test/computer-attachments.test.ts#L96-L131) - the two waits this task changes"
  - "[code://tools/wait.ts#L1-L10](../../../../tools/wait.ts#L1-L10) - the bound every wait takes"
---

## Objective

`until` and `advanceUntil` end by the real clock at `WAIT_MS`. Their error names the condition and gives the account of each state file the case named.

## Files

- `UPDATE: packages/computer/test/computer-attachments.test.ts:96-131` - the two waits take a name and the state files, and end by the clock.
- `UPDATE: packages/computer/test/computer-attachments.test.ts:150-160` - `machine` and `written` pass their name and state file.
- `UPDATE: packages/computer/test/computer-attachments.test.ts:279-540` - each case passes a name and its state files to every wait.

## Steps

1. Add `account(states: string[]): string`, which reads each state file once and never throws.
2. For each file, write its path, the last 10 `calls`, the machine names, and the count of `commands`.
3. For each file, also write whether `<file>.lock` exists, and its age in ms from its `mtimeMs`.
4. Write a file that is missing as `missing`, and a read that fails as its error message.
5. Change `until` to `until(check, what, states = [], ms = WAIT_MS)`, which ends when `Date.now()` passes its start plus `ms`.
6. Make its error `still waiting after <ms> ms for <what>`, then the account on the next lines.
7. Change `advanceUntil` to `advanceUntil(check, what, states = [])`, which also ends at `WAIT_MS` of real time.
8. Give its error the same form as the error of `until`.
9. Pass a name and the case's state files at every call, such as `until(() => writes(dockerState).length === 2, 'two files written', [dockerState])`.

## Validation

- `node tools/test-run.mjs packages/computer/test/computer-attachments.test.ts` passes.
- Change one condition to `() => false` by hand, and run the file.
- Check that the error comes at about 15 s, names the condition and holds the account. Undo the change.
- `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass.

## Resume

Built on 2026-12-02. `account`, `ranOut`, `until` and `advanceUntil` are in the file, and every wait passes its name and its state files. The dev container case also passes the Dev Container CLI's state. The file passes, 8 cases. A wait forced to `() => false` failed at 16 s with `still waiting after 15000 ms for two files written into the machine`, the last calls, the machine, `commands: 2` and `no lock`.
