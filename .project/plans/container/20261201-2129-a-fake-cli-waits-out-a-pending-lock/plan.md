---
title: A fake CLI waits out a pending lock
domain: container
status: planned
priority: high
created: 2026-12-01
revalidated: 2026-12-01
refs:
  - git://9976c1869 - the last commit that holds the problem file `a-userstate-up-answers-only-progress-on-windows.md`
  - "[code://packages/computer/test/fixtures/devcontainer.mjs#L36-L55](../../../../packages/computer/test/fixtures/devcontainer.mjs#L36-L55) - `locked`, which throws on any refusal but `EEXIST`"
  - "[code://packages/computer/test/fixtures/devcontainer.mjs#L144-L156](../../../../packages/computer/test/fixtures/devcontainer.mjs#L144-L156) - the `.up` folder, made the same way"
  - "[code://packages/computer/test/fixtures/docker.mjs#L56-L100](../../../../packages/computer/test/fixtures/docker.mjs#L56-L100) - the same lock, which already waits out `EPERM` and `EACCES` for 5 s"
  - "[code://packages/computer/test/userstate.test.ts#L211-L222](../../../../packages/computer/test/userstate.test.ts#L211-L222) - the case that failed"
  - "[code://packages/computer/src/devcontainer.ts#L1513-L1529](../../../../packages/computer/src/devcontainer.ts#L1513-L1529) - the error, which shows stdout before stderr"
  - https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/devContainerAgentHostService.ts#L436-L438 - VS Code's error for an invalid `up` result, with the same words
---

## Goal

The fake `devcontainer` CLI waits out a lock that another call is still letting go on Windows, as the fake `docker` CLI already does.
A Windows CI job then stops failing at random on a computer case.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `9976c1869`.

### Symptom

| Case | Run | What it said |
| --- | --- | --- |
| links a container that already has a state volume with the setting off | 46685467879, `windows (4/4)`, #563 at `e52ddb49b` | `Dev Container CLI returned an invalid result: {"type":"progress","step":"building"}` at line 218 |

### Cause

- The fake `up` writes its progress line, then takes the docker lock in `locked`, then writes its result.
- `locked` makes the lock folder with `mkdirSync`, and throws on any refusal other than `EEXIST`.
- On Windows, `mkdirSync` of a folder whose `rmdir` is still pending fails with `EPERM` or `EACCES`. A waiting call's `statSync` of the lock holds the folder open.
- The throw ends the fake with exit 1 and a stack on stderr. Its stdout holds only the progress line.
- The launcher's error shows stdout before stderr, as VS Code's does, so the log showed only the progress line.
- `docker.mjs` takes the same lock, and it already tries `EPERM` and `EACCES` again for 5 s. Its comment names this race.
- The `.up` folder of the fake `up` is made the same way, and can meet the same refusal.

### Gaps

- `Not found: a shared lock for the fakes - searched "mkdirSync(lock" in packages/*/test.` Each fake has its own loop.
- `virsh.mjs` tries every refusal again with no bound, so it does not throw. It is not in this plan.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fix the fake's lock only, with one helper for `docker.mjs` and `devcontainer.mjs`, and the `.up` folder the same way | Softov, 2026-12-01: "Fix the fake's lock only" | 01 |
| The launcher's error keeps VS Code's words | Softov, 2026-12-01: "Fix the fake's lock only" | - |
| A refusal is tried again for 5 s, as `docker.mjs` does now | (defaulted: the bound that `docker.mjs` already has) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-fakes-share-one-lock](task-01-the-fakes-share-one-lock.md) | implemented | - |

## Risks and tradeoffs

- The race is rare, and only Windows CI shows it. No case reproduces it on demand, so the proof is the code and the CI runs after the merge.

## Resume state

- **Done so far:** task 01 is implemented, and [implemented.md](implemented.md) records what was built and verified.
- **Next action:** close the plan once `check-windows` passes on the PR.
- **Open questions:** none.
- **Watch out for:** `agent-acp` and `sdk` tests run `docker.mjs` by its path. The helper sits beside it, and the fakes import it by a relative path. Nothing in this worktree proves the Windows race; only the PR's `check-windows` job does.

## Final verification checklist

- [ ] `docker.mjs` and `devcontainer.mjs` take the lock through one helper.
- [ ] A refusal of `EPERM` or `EACCES` is tried again for 5 s, then thrown.
- [ ] The `.up` folder waits out the same refusal.
- [ ] The computer, `agent-acp` machine and `sdk` nested start suites pass on Linux.
- [ ] `check-windows` passes on the PR.
