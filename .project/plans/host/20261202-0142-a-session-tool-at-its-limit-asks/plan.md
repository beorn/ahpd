---
title: A session tool at its limit asks the person
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/session-tools-at-their-limit-ask-the-person.md
  - "git://873f8bca91f6 - VS Code: a session tool at an orchestration limit asks the person"
  - "git://c5f38fb638a9 - VS Code: per-session sliding limits in `sessionActionLimiter.ts`"
  - "[code://packages/sdk/src/host/tooling.ts#L1412-L1468](../../../../packages/sdk/src/host/tooling.ts#L1412-L1468) - the counts per budget, `budgetOf`, and `room`, which refuses at once"
  - "[code://packages/sdk/src/host/tooling.ts#L2395-L2445](../../../../packages/sdk/src/host/tooling.ts#L2395-L2445) - a send and a session counted after they are made"
  - "[code://packages/sdk/src/host/asking.ts#L1-L60](../../../../packages/sdk/src/host/asking.ts#L1-L60) - the questions a host tool asks a person and waits on"
  - "[code://packages/sdk/src/host/shellauth.ts#L243-L255](../../../../packages/sdk/src/host/shellauth.ts#L243-L255) - `unattended`: autopilot or auto-reply"
  - "[code://packages/sdk/src/tools/session.ts#L851](../../../../packages/sdk/src/tools/session.ts#L851) - `deferLoading` on `set_workspace`, the shape to copy"
  - "[code://UPSTREAM.md#L40-L41](../../../../UPSTREAM.md#L40-L41) - Pass 8, the boxes on per-session limits and `deferLoading`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/orchestrationLimitGate.ts#L48-L114 - the gate: wait, ask or refuse, and one question per limit
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/orchestrationLimitGate.ts#L158-L196 - the question and its three options
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sessionActionLimiter.ts#L46-L90 - reservations, Allow More and Allow Unlimited
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/sessionActionLimiter.ts#L134-L139 - the refusal, with the calls in progress
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/sessionServerTools.ts#L293-L371 - the session tools, each with `deferLoading`
---

## Goal

When `create_session`, `create_chat` or `send_message` reaches its limit, the host asks the person in the calling chat, as VS Code's host does.
Today the agent gets "Refusing to ..." at once.
The session tools that lack `deferLoading: true` get it.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref.

### Searches performed

- `rg "userAllowedMore|Allow 100 More|allowUnlimited" packages` - none.
- `rg "deferLoading" packages/sdk/src/tools/session.ts` - five tools have it.
- `rg "single-select" /github/ahpw/src /github/ahpc/src` - both clients draw and answer a single-select question, so neither changes.

### Runtime path

```
tool call -> reserve room in the budget -> room: act, then commit -> full of calls in progress: wait
-> full: ask in the calling chat (shared per budget and limit) -> Allow N More / Allow for This Session / Don't Allow
-> unattended or no turn: refuse as today
```

### Gaps

- `room` refuses at once and asks nobody.
- Nothing is reserved while a call runs.
- Seven of VS Code's session tools, and `list_agents` and `create_chat`, lack `deferLoading`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A session tool at its limit asks in the calling chat, with VS Code's three options and words, through the host's own questions | Softov, 2026-12-01, in the brief | 02 |
| Calls at one limit of one budget share one question, and each goes ahead only while its own turn runs | Softov, 2026-12-01, in the brief | 02 |
| A call reserves room before it acts, and a call that finds only calls in progress waits for one to end | Softov, 2026-12-01, in the brief | 01 |
| With autopilot, auto-reply or no running turn, the call is refused as today | Softov, 2026-12-01, in the brief | 02 |
| A "Don't Allow" refusal says "Do not retry unless the user asks you to." | Softov, 2026-12-01, in the brief | 02 |
| An allowed call adds `userAllowedMore` to its result | Softov, 2026-12-01, in the brief | 02 |
| The refusal counts the calls in progress | Softov, 2026-12-01, in the brief | 01 |
| "Allow for This Session" lifts the budget that asked: the tree's under the default scope, the session's under `session` | Softov, 2026-12-01: "The budget that asked (Recommended)" | 02 |
| `list_sessions`, `get_current_session`, `list_models`, `create_session`, `send_message`, `get_session_context` and `delete_session` carry `deferLoading: true` | Softov, 2026-12-01, in the brief | 03 |
| `list_agents` and `create_chat` carry it too | Softov, 2026-12-01: "Both too (Recommended)" | 03 |
| N in "Allow N More" is the limit's own maximum | (defaulted: VS Code's `limit.max`) | 02 |
| An allowance lives in memory until the host restarts | (defaulted: VS Code's limiter is in memory, and so are ahpd's counts) | 02 |
| The spawn depth stays a refusal | (defaulted: VS Code's gate covers the three counts only) | 02 |
| `unattended` is exported from shellauth.ts and shared | (defaulted: one reading of who is there to answer) | 02 |
| Turning `agentOrchestrationLimits` off ends every open question | (defaulted: as `git://873f8bca91f6`) | 02 |
| The Pass 8 boxes at UPSTREAM.md lines 40 and 41 are ticked | (defaulted: the record of what ahpd took from VS Code) | 03 |

## Proposed architecture

- **Data flow** - a budget holds committed times, reservations and an allowance per limit.
- **Event flow** - a full budget raises one host question per budget and limit; each answer settles every call waiting on it.
- **State flow** - all in memory, as the counts are today.
- **Layer responsibilities** - sdk host: the budget and the question. · sdk tools: `deferLoading`.
- **Source-of-truth files** - [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-call-reserves-room-before-it-acts](task-01-a-call-reserves-room-before-it-acts.md) | done | - |
| [02 - a-full-budget-asks-in-the-chat](task-02-a-full-budget-asks-in-the-chat.md) | done | 01 |
| [03 - session-tools-load-on-demand](task-03-session-tools-load-on-demand.md) | done | - |

## Risks and tradeoffs

- Under the default scope, "Allow for This Session" also frees the sessions that session made. That is the answer chosen.

## Resume state

- **Done so far:** task-01: `room` takes a place before a call acts, waits where only places fill the budget, commits or gives the place back, and counts the calls in progress in the refusal. task-02: a full budget asks in the calling chat, once per budget and limit, with "Allow N More", "Allow for This Session" and "Don't Allow"; an allowed call's result carries `userAllowedMore`; turning the limits off ends every open question. task-03: every session tool carries `deferLoading: true`, and the two Pass 8 boxes are ticked.
- **Next action:** none. The final verification checklist waits for the reviewer's suites.
- **Open questions:** none.
- **Watch out for:** the question's texts are VS Code's, read by the review; see task 02. A reservation must be given back on every end of a call, a thrown one included.

## Final verification checklist

- [x] The 101st `send_message` in an hour asks the person, and "Allow 100 More" lets it through.
- [x] Under autopilot the same call refuses as today.
- [x] The nine tools carry `deferLoading: true`.
