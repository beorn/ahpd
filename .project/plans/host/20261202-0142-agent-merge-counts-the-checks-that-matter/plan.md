---
title: Agent Merge counts the checks that matter
domain: host
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/agent-merge-counts-the-checks-that-matter.md
  - "[code://packages/sdk/src/host/agentmerge.ts#L200-L222](../../../../packages/sdk/src/host/agentmerge.ts#L200-L222) - `classifyChecks`, which counts only the checks marked required"
  - "[code://packages/sdk/src/host/agentmerge.ts#L347-L362](../../../../packages/sdk/src/host/agentmerge.ts#L347-L362) - the merge gate, which takes `UNSTABLE`"
  - "[code://packages/sdk/src/repo/github.ts#L475-L525](../../../../packages/sdk/src/repo/github.ts#L475-L525) - `checksIn`: branch protection only, the first 100 check runs, no check suites"
  - "[code://packages/sdk/src/repo/github.ts#L83](../../../../packages/sdk/src/repo/github.ts#L83) - `githubPullRequests()`, which takes no options"
  - "[code://packages/sdk/src/types/github.ts#L146-L161](../../../../packages/sdk/src/types/github.ts#L146-L161) - `PullRequestCheck` and `PullRequestChecks`"
  - "[code://packages/server/src/commands/run.ts#L1416](../../../../packages/server/src/commands/run.ts#L1416) - where the daemon makes the GitHub port"
  - "[code://packages/agent-claude/src/session/disk.ts#L93-L97](../../../../packages/agent-claude/src/session/disk.ts#L93-L97) - the pattern for a YAML reader handed in from the daemon"
  - "[code://UPSTREAM.md#L45-L54](../../../../UPSTREAM.md#L45-L54) - Pass 8, *Agent Merge*"
  - git://3db55542a238 - VS Code: jobs behind required checks count, and every check counts when none is required
  - git://72d200ac14e8 - VS Code: unread check suites keep the checks pending, and the required-contexts cache keeps the branch's case
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestRequiredChecks.ts#L183-L231 - `classifyRequiredPullRequestChecks`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentMerge.ts#L1249-L1270 - `classifyAgentMergeRequiredChecks`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestQueryService.ts#L465-L512 - required checks from branch protection and rulesets
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestResourceService.ts#L90-L92 - 15 s, 60 s and 300 s check polls
---

## Goal

Agent Merge stops merging a pull request with red checks.
On a base branch that requires no check, every check counts, and a required check that never reported keeps the merge waiting.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `gh api repos/microsoft/vscode/branches/main/protection/required_status_checks` as a non-admin - 404, so `checksIn` reads no required check there.
- `gh api repos/microsoft/vscode/branches/main` - `protected: true`, with three required contexts.
- VS Code's pull request resource service - Agent Merge polls in the background, every 60 s while a check is pending, which equals ahpd's `BACKSTOP`.

### Runtime path

```
watch tick -> checksIn (branches/<base>, rulesets, workflow needs:, check suites, every page) -> classifyChecks -> gate -> merge or wait
```

### Gaps

- A base that requires nothing counts no check, so a red pull request passes the gate.
- No rulesets, no workflow `needs:`, no check suites, and no page past 100 check runs.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Two plans; this one, the check fix, first at high priority | Softov, 2026-12-01: "Two plans" | - |
| When the base requires no check, every check counts, a check suite that has not reported included | Softov, in the brief, 2026-12-01 | 02 |
| Required checks come from branch protection and rulesets, and from the `needs:` of the workflows that report them | Softov, in the brief, 2026-12-01 | 01 |
| While a required check has not finished, the jobs it waits for count | Softov, in the brief, 2026-12-01 | 02 |
| A required check that never reported is pending | Softov, in the brief, 2026-12-01 | 02 |
| When every check counts and GitHub refuses the check suites, the checks stay pending, and known failures are still repaired | Softov, in the brief, 2026-12-01 | 02 |
| Protection is read from `branches/<base>`, which a non-admin can read | (defaulted: as VS Code; the protection endpoint answers a non-admin 404) | 01 |
| Rulesets are read from `repos/<o>/<r>/rules/branches/<base>` | (defaulted: as VS Code's query service) | 01 |
| Workflow YAML is parsed with the daemon's `@cofold/yaml`, handed to `githubPullRequests` as an option | (defaulted: the sdk keeps no YAML dependency; agent-claude takes `parseYaml` the same way) | 01 |
| The cache of required contexts keeps the branch name's case | (defaulted: as VS Code `72d200ac14e8`) | 01 |
| The watch stays at 60 s | (defaulted: VS Code's background interval for a pending check) | - |

## Proposed architecture

- **Data flow** - `checksIn` answers every check, the required contexts, the jobs behind them and the expected suites; `classifyChecks` decides as VS Code's classifier.
- **Layer responsibilities** - sdk: the port, the types and the classifier · server: hands the YAML reader in.
- **Source-of-truth files** - [`code://packages/sdk/src/repo/github.ts`](../../../../packages/sdk/src/repo/github.ts), [`code://packages/sdk/src/host/agentmerge.ts`](../../../../packages/sdk/src/host/agentmerge.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - github-reads-the-checks-that-count](task-01-github-reads-the-checks-that-count.md) | done | - |
| [02 - classify-checks-as-vscode](task-02-classify-checks-as-vscode.md) | done | 01 |

## Risks and tradeoffs

- Counting every check on a repository that requires none can keep a merge waiting on a flaky optional check. That is VS Code's choice, and safer than merging red.
- `host/20261202-0142-agent-merge-runs-per-folder` also changes `agentmerge.ts`. Build this plan first.

## Resume state

- **Done so far:** tasks 01 and 02 done: the port reads the checks that count, and the classifier counts them as VS Code does. Typecheck, boundary and the two focused SDK suites pass.
- **Next action:** Softov's review. The reviewer ran the sdk, server and computer suites on 2026-12-02, and all pass.
- **Open questions:** none.
- **Watch out for:** a required check that has finished decides by its own result, since an aggregate gate may tolerate a failed job.

## Final verification checklist

- [ ] On a base with no protection, a pull request with a failed check does not merge, and a repair turn is asked.
- [ ] On microsoft/vscode-like protection read as a non-admin, the required checks are found.
- [ ] A required check with no report keeps the merge waiting.
