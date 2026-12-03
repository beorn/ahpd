---
title: A changed submodule lists its files
domain: host
status: active
priority: low
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-chats-folders-change-and-each-folder-has-its-own-git.md
  - "[code://packages/sdk/src/sessions/changes.ts#L910-L925](../../../../packages/sdk/src/sessions/changes.ts#L910-L925) - `look`: `git status` names a changed submodule as one row"
  - "[code://packages/sdk/src/sessions/changes.ts#L2011-L2046](../../../../packages/sdk/src/sessions/changes.ts#L2011-L2046) - discard, which restores from the outer repository"
  - "[code://packages/sdk/src/sessions/checkpoints.ts#L80-L100](../../../../packages/sdk/src/sessions/checkpoints.ts#L80-L100) - the baseline trees"
  - git://db2dbefa9dbf - VS Code lists the files changed inside a submodule
---

## Goal

A changeset lists the files changed inside a changed submodule, instead of one `lib +0 -0` row.
Discard, baselines and the fingerprint read the submodule's own repository.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "submodule" packages/sdk/src/sessions` - nothing.

### Runtime path

```
git status -> a row of type submodule -> git status inside it -> its files as rows under the submodule path
```

### Gaps

- A changed submodule is one row with no lines.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The changesets list the files changed inside a changed submodule | Softov, 2026-12-01, in the brief | 01 |
| Discard and baselines use the submodule | Softov, 2026-12-01, in the brief | 01 |
| The fingerprint uses the submodule | git://db2dbefa9dbf | 01 |

## Proposed architecture

- **Data flow** - `look` reads each changed submodule with the same function, and prefixes its rows with the submodule's path.
- **Layer responsibilities** - sdk sessions only.
- **Source-of-truth files** - [`code://packages/sdk/src/sessions/changes.ts`](../../../../packages/sdk/src/sessions/changes.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-submodule-lists-its-own-files](task-01-a-submodule-lists-its-own-files.md) | done | - |

## Risks and tradeoffs

- A submodule of a submodule. - The read follows VS Code's commit for depth, which the task reads first.

## Resume state

- **Done so far:** [task-01-a-submodule-lists-its-own-files.md](task-01-a-submodule-lists-its-own-files.md) is done: a changed submodule's row is the files changed inside it, discard runs in the submodule, and checkpoints are written and read there.
- **Next action:** none in this plan. The reviewer runs the sdk suite.
- **Open questions:** none.
- **Watch out for:** the hardened `--ignore-submodules` means `all`, which hides a changed submodule from `status`; the reads that need one append `--ignore-submodules=none` after it, because git keeps the last flag.

## Final verification checklist

- [ ] A file changed inside a submodule shows as its own row with its lines.
- [ ] Discard of that row restores it inside the submodule.
- [ ] The sdk suite passes.
