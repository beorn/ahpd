---
title: An undo keeps the person's own edits
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-the-working-set-keeps-and-undoes-edits/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/the-working-set-keeps-and-undoes-an-agents-edits.md, whose id table this plan finishes
  - "[code://packages/sdk/src/sessions/changes.ts#L2011-L2046](../../../../packages/sdk/src/sessions/changes.ts#L2011-L2046) - `revert` writes the whole `before` side back"
  - "[code://packages/sdk/src/sessions/changes.ts#L893-L905](../../../../packages/sdk/src/sessions/changes.ts#L893-L905) - `capturedFor`, the sides a captured scope holds"
  - "[code://packages/sdk/src/sessions/changes.ts#L1857-L1880](../../../../packages/sdk/src/sessions/changes.ts#L1857-L1880) - `operations`: `revert` on Session and This Turn"
  - "[code://packages/sdk/src/host/tooling.ts#L3152-L3170](../../../../packages/sdk/src/host/tooling.ts#L3152-L3170) - `discardedNotes`, how the agent hears of an undo"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L148 - Discard Changes on This Turn and on Session Changes
---

## Goal

Discard Changes on Session Changes and on This Turn undoes only the agent's edits to a file.
The person's own changes to that file stay, as they do in the Working Set.
Before, `revert` wrote back the whole file the agent found.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "'revert'" packages/sdk/src` - the operation and its run in `changes.ts` only.

### Runtime path

```
discard-changes on This Turn or Session -> the turn's captured hunks reversed on the file now -> discarded note to the agent -> rows read again
```

### Gaps

- `revert` loses a change the person made after the agent.
- Nothing stops an undo while a turn runs, or one of a file another chat also edited.

## Answers

| What | Source | Task |
| --- | --- | --- |
| `discard-changes` on Session Changes and This Turn undoes only the agent's edits | Softov, 2026-12-01: "Agent's edits only" | 01, 02 |
| On This Turn it is offered for the chat's latest turn only | Softov, 2026-12-01: "Agent's edits only", whose option named the latest-turn rule | 01 |
| A hunk that a later edit overlaps leaves the file untouched, with a refusal naming it | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L148 | 01, 02 |
| A file another chat of the session also edited is refused | Softov, 2026-12-01: "Agent's edits only", whose option named the refusal | 01, 02 |
| Session Changes is refused while a turn runs in any chat of the session | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L148 | 02 |
| A file the session created is removed | https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/agentHost/AGENT_HOST_SESSIONS_PROVIDER.md#L146-L148 | 01, 02 |
| The hunk reversal is the Working Set's, shared | (defaulted: one undo for three changesets) | 01 |
| `revert` stays listed beside `discard-changes` until ahpapp moves | Softov, 2026-12-01: "Keep them advertised" | 01 |

## Proposed architecture

- **Data flow** - one reversal function from the Working Set plan takes a list of captured hunks and the file now.
- **State flow** - an undone turn edit is marked undone, so the row leaves This Turn and Session Changes.
- **Layer responsibilities** - sdk sessions: the operation and its checks.
- **Source-of-truth files** - [`code://packages/sdk/src/sessions/changes.ts`](../../../../packages/sdk/src/sessions/changes.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - this-turn-undoes-only-its-edits](task-01-this-turn-undoes-only-its-edits.md) | done | - |
| [02 - session-changes-undoes-only-agent-edits](task-02-session-changes-undoes-only-agent-edits.md) | done | 01 |

## Risks and tradeoffs

- A restart loses the turn edits held in memory. - The operation is not offered on a file with no captured edits.

## Resume state

- **Done so far:** [task 01](task-01-this-turn-undoes-only-its-edits.md) and [task 02](task-02-session-changes-undoes-only-agent-edits.md) on 2026-12-02. Both scopes undo only the agent's tracked edits, refuse an overlap and another chat's file, and remove a created file. Session Changes skips a turn already undone and refuses a rename. Docs and the 0.17 notes line are written.
- **Next action:** none. The reviewer runs the suites and closes the plan.
- **Open questions:** none.
- **Watch out for:** `revert` and `discard-changes` both stay in the list, and `revert` keeps its whole-file behaviour until it is removed. An empty `before` is also an existing empty file, so a discard removes a file whose edit started empty only when git does not track it, in the Working Set too; a tracked empty file is written back empty. This Turn refuses an older turn a client asks for, though it is offered on the latest alone.

## Final verification checklist

- [ ] A line the person added after the agent's edit stays after Discard Changes on This Turn.
- [ ] An older turn does not offer Discard Changes.
- [ ] Session Changes refuses an undo while a turn runs.
- [ ] The sdk suite passes, and `check-windows` passes.
