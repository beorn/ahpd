---
title: Worktrees do not get stuck
domain: host
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261129-1021-a-remote-base-is-fetched-before-the-cut/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/worktrees-do-not-get-stuck.md
  - "[code://packages/sdk/src/repo/worktrees.ts#L47-L57](../../../../packages/sdk/src/repo/worktrees.ts#L47-L57) - `git`: a failure's message is git's whole stderr"
  - "[code://packages/sdk/src/repo/worktrees.ts#L204-L224](../../../../packages/sdk/src/repo/worktrees.ts#L204-L224) - `create` runs `git worktree add` once"
  - "[code://packages/sdk/src/repo/worktrees.ts#L279-L305](../../../../packages/sdk/src/repo/worktrees.ts#L279-L305) - `remove`, with `--force` for a removal a person confirmed"
  - "[code://packages/sdk/src/repo/worktrees.ts#L316-L324](../../../../packages/sdk/src/repo/worktrees.ts#L316-L324) - `commit` runs `git commit --quiet -m` with the person's config"
  - "[code://packages/sdk/src/types/worktrees.ts#L89-L146](../../../../packages/sdk/src/types/worktrees.ts#L89-L146) - the `Worktrees` port"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1657-L1716](../../../../packages/sdk/src/host/lifecycle.ts#L1657-L1716) - `cutTree`, where a failed `create` ends the session's start"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1917-L1933](../../../../packages/sdk/src/host/lifecycle.ts#L1917-L1933) - the archive commit and the removal after it"
  - "[code://packages/sdk/src/host/lifecycle.ts#L1950-L1975](../../../../packages/sdk/src/host/lifecycle.ts#L1950-L1975) - `removeManagedTree`, a forced removal with no commit before it"
  - "[code://packages/sdk/src/host/vscodemethods.ts#L615-L640](../../../../packages/sdk/src/host/vscodemethods.ts#L615-L640) - `takeDown`, the cleanup method's commit"
  - "[code://packages/sdk/src/host/tooling.ts#L3152-L3161](../../../../packages/sdk/src/host/tooling.ts#L3152-L3161) - `turnInstructions`, where the agent is told about pointer files"
  - "[code://packages/sdk/src/sessions/steer.ts#L11-L25](../../../../packages/sdk/src/sessions/steer.ts#L11-L25) - a `systemNotification` part as ahpd already writes one"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L869-L885 - `commit` with `--no-gpg-sign` and `--no-verify`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L645-L680 - the commit before a forced removal, to a hidden ref, retried with the host identity
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L1573-L1587 - `commitTree` and the host identity
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L452-L493 - `_runWorktreeAdd`: the `-B` retry with the LFS filter off
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L2441-L2481 - the git-lfs test, and the plain messages for known failures
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/worktreeIsolation.ts#L334-L349 - the `worktreeGitLfsUnavailable` notice
---

## Goal

A worktree session starts and is removed without a person fixing git by hand.
A kept commit does not ask for a signing passphrase or run hooks, and it works on a machine with no git identity.
A forced removal keeps the work in a hidden ref.
A repository that needs git-lfs starts with pointer files when git-lfs is missing.
A known `git worktree add` failure says why in plain words.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg -i "lfs" packages/sdk/src` - nothing.
- `rg "worktreeGitLfsUnavailable" packages` - nothing.
- `rg "LC_ALL|LANG" packages/sdk/src/repo` - nothing: git runs in the person's locale.

### Runtime path

```
first send -> cutTree -> fetchBranch (remote-base plan) -> port.create -> git worktree add [-> retry with LFS off] -> notice in the chat
archive or cleanup -> port.commit -> port.remove [--force -> commit-tree + update-ref first]
```

### Gaps

- `commit` uses the person's signing and hook config, and fails with no `user.email`.
- A forced removal deletes the tree with no commit before it.
- `create` runs once, so a missing git-lfs ends the session's start.
- A failure's message is git's whole stderr.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A kept commit runs with `--no-gpg-sign` and `--no-verify` | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L869-L885 | 01 |
| The archive commit retries with the host identity when the person's identity fails | Softov, 2026-12-01: "Yes, retry it" | 01 |
| The host identity is `ahpd <ahpd@localhost>`, fixed in code | Softov, 2026-12-01: "ahpd, ahpd@localhost" | 01, 02 |
| A forced removal first commits the work to a hidden ref | Softov, 2026-12-01: "Yes, keep the work" | 02 |
| The hidden ref is `refs/vscode-preserved-worktrees/<uuid>` | Softov, 2026-12-01: "VS Code's name" | 02 |
| A preserve commit that fails stops the forced removal | (defaulted: VS Code throws before it removes) | 02 |
| The LFS retry uses `-B`, the three `filter.lfs` settings, and an index refresh | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L452-L493 | 03 |
| The retry lives in the git port's `create`, after the remote-base plan's fetch | (defaulted, 2026-12-01, in the brief) | 03 |
| The notice is VS Code's text with `_meta` kind `worktreeGitLfsUnavailable`, severity Warning | (defaulted: VS Code's words, which a window reads) | 03 |
| The agent's pointer-file line goes through `turnInstructions` | [code://packages/sdk/src/host/tooling.ts#L3152-L3161](../../../../packages/sdk/src/host/tooling.ts#L3152-L3161) | 03 |
| `git worktree add` runs with `LANG=C LC_ALL=C`, and VS Code's plain messages replace a known failure | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostGitService.ts#L2441-L2481 | 04 |

## Proposed architecture

- **Data flow** - the git port owns every git command; `lifecycle.ts` reads one answer from `create` that says the tree has pointer files.
- **Event flow** - a tree with pointer files puts one `systemNotification` part in the chat that started it.
- **State flow** - a preserved commit lives only in the repository's refs; nothing in ahpd's store names it.
- **Layer responsibilities** - sdk repo: commands, retry and messages · sdk host: notice and instruction.
- **Source-of-truth files** - [`code://packages/sdk/src/repo/worktrees.ts`](../../../../packages/sdk/src/repo/worktrees.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-kept-commit-skips-signing-and-hooks](task-01-a-kept-commit-skips-signing-and-hooks.md) | done | - |
| [02 - a-forced-removal-keeps-the-work](task-02-a-forced-removal-keeps-the-work.md) | done | 01 |
| [03 - a-missing-git-lfs-leaves-pointer-files](task-03-a-missing-git-lfs-leaves-pointer-files.md) | done | - |
| [04 - a-known-worktree-failure-says-why](task-04-a-known-worktree-failure-says-why.md) | done | 03 |

## Risks and tradeoffs

- A commit by `ahpd` can land on the person's branch. - It shows in history and in a pull request, and the person can amend it.
- Preserved refs are never removed. - The log line names each one and says how to recover it.
- A tree with pointer files cannot commit those files. - The notice and the instruction say so.

## Resume state

- **Done so far:** [task-01-a-kept-commit-skips-signing-and-hooks.md](task-01-a-kept-commit-skips-signing-and-hooks.md), [task-02-a-forced-removal-keeps-the-work.md](task-02-a-forced-removal-keeps-the-work.md), [task-03-a-missing-git-lfs-leaves-pointer-files.md](task-03-a-missing-git-lfs-leaves-pointer-files.md), [task-04-a-known-worktree-failure-says-why.md](task-04-a-known-worktree-failure-says-why.md).
- **Next action:** Softov's review. The reviewer ran the sdk, server and computer suites on 2026-12-02, and all pass; two computer cases that failed once under load passed alone. The texts and checks follow VS Code at `9f04a0193e28`.
- **Open questions:** none.
- **Watch out for:** git keeps the worktree when only LFS's post-checkout hook failed, so the retry runs only when the tree is not there.

## Final verification checklist

- [ ] An archive commit in a repository with `commit.gpgsign` on and a failing `pre-commit` hook succeeds.
- [ ] An archive commit with no `user.email` commits as `ahpd <ahpd@localhost>`.
- [ ] A forced removal of a dirty tree leaves a commit under `refs/vscode-preserved-worktrees/`.
- [ ] A repository with an LFS file starts a worktree session with no git-lfs on the PATH, and the chat shows the notice.
- [ ] The sdk suite passes, and `check-windows` passes.
