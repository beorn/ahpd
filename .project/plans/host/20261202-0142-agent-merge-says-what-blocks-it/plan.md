---
title: Agent Merge says what blocks it
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-agent-merge-counts-the-checks-that-matter/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/agent-merge-counts-the-checks-that-matter.md
  - "[code://packages/sdk/src/host/agentmerge.ts#L1051-L1066](../../../../packages/sdk/src/host/agentmerge.ts#L1051-L1066) - a rerun of a running workflow answers `deferred` and keeps nothing"
  - "[code://packages/sdk/src/tools/agentmerge.ts#L80](../../../../packages/sdk/src/tools/agentmerge.ts#L80) - the rerun tool says Agent Merge runs a deferred rerun later"
  - "[code://packages/sdk/src/repo/github.ts#L287-L300](../../../../packages/sdk/src/repo/github.ts#L287-L300) - `readByApi`: a refusal with no header read"
  - "[code://packages/sdk/src/repo/github.ts#L303-L315](../../../../packages/sdk/src/repo/github.ts#L303-L315) - `ghApi`, the route with no token"
  - "[code://packages/sdk/src/host/agentmerge.ts#L607-L636](../../../../packages/sdk/src/host/agentmerge.ts#L607-L636) - a tick: no pull request returns, and a refused read is a log line"
  - "[code://packages/sdk/src/host/catalogue.ts#L635-L665](../../../../packages/sdk/src/host/catalogue.ts#L635-L665) - a session's activity is its driving chat's"
  - "[code://packages/sdk/src/host/wakes.ts#L114-L119](../../../../packages/sdk/src/host/wakes.ts#L114-L119) - a repair turn's message, with no Agent Merge mark"
  - "[code://UPSTREAM.md#L45-L54](../../../../UPSTREAM.md#L45-L54) - Pass 8, *Agent Merge*"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeController.ts#L1228-L1253 - deferred reruns kept, pruned and run later
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeController.ts#L2054-L2075 - the single sign-on and missing pull request notices
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/githubTransport.ts#L1255-L1285 - `X-GitHub-SSO` read from a refused request
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/systemTurnActivity.ts#L31-L63 - the activity label of an Agent Merge turn
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostStateManager.ts#L3495-L3504 - the label made with the session summary
---

## Goal

Agent Merge runs a rerun it had to defer, and tells the person what keeps it waiting.
A single sign-on refusal links the page that authorizes the token, and a branch with no pull request is said.
While a repair turn runs, the session list says what it does.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg -i "x-github-sso" packages/` - nothing.
- `gh api -i` at gh 2.46.0 - prints the status line and the headers on a refused request too.
- `rg "Fixing" packages/sdk/src` - no activity label.

### Runtime path

```
rerun deferred -> kept -> attempt ends, CI repair on, head unchanged -> rerun
refused read -> X-GitHub-SSO page -> notice with the link, again after an hour
repair turn message _meta['vscode.chat.agentMerge'] -> session summary activity "Agent Merge: Fixing CI..."
```

### Gaps

- A deferred rerun is dropped, though the tool says it runs later.
- A refusal is a log line, and a branch with no pull request says nothing.
- No activity names a repair turn.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The four changes after the check fix are this second plan | Softov, 2026-12-01: "Two plans" | - |
| A deferred rerun is kept and runs when the attempt ends, only while CI repair is on and the head is unchanged | Softov, in the brief, 2026-12-01 | 01 |
| A deferred rerun is kept when the gate that waits for the deferred jobs reports their failure | Softov, in the brief, 2026-12-01 | 01 |
| A refused read keeps the page in `X-GitHub-SSO`, and Agent Merge posts a notice that links it, again after it expires | Softov, in the brief, 2026-12-01 | 02 |
| The `gh` route reads the header with `gh api -i` | (defaulted: `gh` prints the headers of a refused request) | 02 |
| A single sign-on refusal asks no client to sign in again | (defaulted: ahpd asks for no sign-in on a 403 today; a test pins it) | 02 |
| Agent Merge says when no pull request turns up for its branch after five minutes | Softov, in the brief, 2026-12-01 | 03 |
| While a repair turn runs, the session's `activity` names it in VS Code's words, unless the agent reports its own | Softov, in the brief, 2026-12-01 | 04 |
| A repair turn's message carries `_meta['vscode.chat.agentMerge']` | (defaulted: VS Code finds the turn by it) | 04 |
| The single sign-on and missing pull request notices go into the chat as `agentMergeBlocked` system notifications, in VS Code's words | Softov, 2026-12-02 | 02, 03 |

## Proposed architecture

- **Data flow** - `agentmerge.ts` keeps reruns and notice state per watch; `github.ts` answers the page with a refusal; `catalogue.ts` derives the label from the marked turn.
- **Layer responsibilities** - sdk only.
- **Source-of-truth files** - [`code://packages/sdk/src/host/agentmerge.ts`](../../../../packages/sdk/src/host/agentmerge.ts), `packages/sdk/src/host/systemturnactivity.ts` (new).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-deferred-rerun-runs-later](task-01-a-deferred-rerun-runs-later.md) | done | - |
| [02 - single-sign-on-links-its-page](task-02-single-sign-on-links-its-page.md) | done | - |
| [03 - a-missing-pull-request-is-said](task-03-a-missing-pull-request-is-said.md) | done | - |
| [04 - a-repair-turn-names-its-activity](task-04-a-repair-turn-names-its-activity.md) | done | - |

## Risks and tradeoffs

- A single sign-on refusal cannot be made locally; tests fake the header.
- Artifact integrations later carry Agent Merge and reuse the labels, as `.project/briefs/artifact-integrations.md` says.

## Resume state

- **Done so far:** all four tasks built on the merged check fix.
- **Next action:** Softov's review. The reviewer ran the sdk, server and computer suites on 2026-12-02; all pass but the computer case of [a-bring-back-leftover-check-reads-other-files-folders.md](../../../problems/a-bring-back-leftover-check-reads-other-files-folders.md), which fails at random. The notices go into the chat on his word.
- **Open questions:** none.
- **Watch out for:** activity the agent reports itself wins over the label. The notice wording follows VS Code's and is pinned by the tests; the plan's `refs` point at the pre-merge line numbers.

## Final verification checklist

- [x] A rerun of a running workflow runs once that attempt ends.
- [x] A faked single sign-on refusal posts one notice with the link, and another after an hour.
- [x] A session's row reads "Agent Merge: Fixing CI..." during a CI repair turn.
