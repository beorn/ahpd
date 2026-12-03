---
title: The small VS Code fixes after 0.16
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261128-2009-archive-and-agent-off-sleep/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/the-small-vscode-fixes-after-0-16.md
  - "[code://packages/sdk/src/host/chatactions.ts#L47-L87](../../../../packages/sdk/src/host/chatactions.ts#L47-L87) - `sessionFlag`: an archive moves the bit and no time"
  - "[code://packages/sdk/src/host/chatactions.ts#L131-L158](../../../../packages/sdk/src/host/chatactions.ts#L131-L158) - `chatFlag`: the same for a chat"
  - "[code://packages/sdk/src/host/catalogue.ts#L651-L663](../../../../packages/sdk/src/host/catalogue.ts#L651-L663) - `modifiedOf`: a session's time from its chats, forward only"
  - "[code://packages/sdk/src/host/sleep.ts#L391-L393](../../../../packages/sdk/src/host/sleep.ts#L391-L393) - a sleeping session's time, kept in memory only"
  - "[code://packages/sdk/src/host/catalogue.ts#L1613](../../../../packages/sdk/src/host/catalogue.ts#L1613) - the time a backend's listing gives after a restart"
  - "[code://packages/sdk/src/types/sessions.ts#L237](../../../../packages/sdk/src/types/sessions.ts#L237) - `setFlags`, the store a session's bits are kept in"
  - "[code://packages/agent-pi/src/mapping.ts#L532-L555](../../../../packages/agent-pi/src/mapping.ts#L532-L555) - `bash_execution_update` sends the whole output on each delta"
  - "[code://packages/sdk/src/host/changesets.ts#L757-L770](../../../../packages/sdk/src/host/changesets.ts#L757-L770) - a chat's catalogue leaves out Session Changes"
  - "[code://packages/sdk/src/automations/automations.ts#L776-L826](../../../../packages/sdk/src/automations/automations.ts#L776-L826) - a patch merges its keys over the definition"
  - "[code://packages/server/src/scheduled.ts#L285-L305](../../../../packages/server/src/scheduled.ts#L285-L305) - the automation file writes every key"
  - "[code://UPSTREAM.md#L221](../../../../UPSTREAM.md#L221) - Pass 6, a nested session's Session Changes"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostStateManager.ts#L136-L143 - `archivedModifiedAt`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexMapAppServerEvents.ts#L1021-L1033 - `appendStreamedOutput`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexTerminalOutput.ts#L8-L19 - the limit of 80,000 characters
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/changesetUri.ts#L130-L170 - a chat with its own Session Changes keeps it
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/changesetUri.ts#L418-L428 - peer chats advertise their own Session Changes
  - https://github.com/microsoft/agent-host-protocol/blob/5c4fd945/types/channels-automation/actions.ts#L25-L29 - unknown members kept on replacement objects
---

## Goal

Four small changes VS Code made after 0.16 reach ahpd.
Archiving moves a session's or a chat's last-change time, so a list sorted by it shows the newest archive first.
A long pi command no longer resends its whole output on every line.
A peer chat shows its own Session Changes.
A test pins that an automation patch keeps a field ahpd does not know.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- pi `1.5.2`, `dist/core/tools/bash.js#L204-L213` - `tool_execution_update` for bash already sends a tail capped at 50 KB or 2,000 lines, so only `bash_execution_update` needs the fix.
- ahpw `src/resources/sessions/sorting.ts#L63` and ahpc `src/ahp/status.ts#L52` - both sort by `modifiedAt`, so an archived session moves to the top.

### Runtime path

```
session/isArchivedChanged -> sessionFlag -> kept flags + kept archive time -> catalogue modifiedAt -> clients
bash_execution_update -> call.output (whole) -> newest 80,000 characters -> chat/toolCallContentChanged
```

### Gaps

- No archive or restore moves `modifiedAt`, and a sleeping session's time is not kept across a restart.
- A peer chat's catalogue has no Session Changes.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The brief's six items are two plans; the `multipleChatProviders` flag is built in `host/20261202-0142-the-root-config-catches-up-with-vscode` | Softov, 2026-12-01: "Two plans, flag moved" | - |
| Archiving or restoring a session or a chat moves its `modifiedAt` to now, never back, loaded or asleep | Softov, in the brief, 2026-12-01 | 01 |
| The host's store keeps the archive time beside the session's and the chat's flags | (defaulted: a sleeping session's time lives in memory only, and VS Code records it per chat) | 01 |
| Each `bash_execution_update` sends only the newest 80,000 characters; the full output stays for the result | Softov, in the brief, 2026-12-01 | 02 |
| A chat other than the default advertises its own Session Changes, scoped to its own edits | Softov, in the brief, 2026-12-01 | 03 |
| A test checks that a patch keeps an unknown nested field through the store and its file | Softov, in the brief, 2026-12-01 | 04 |

## Proposed architecture

- **Data flow** - each task changes one place: `chatactions.ts` and the store, pi's mapping, the chat catalogue in `changesets.ts`, and a test.
- **Layer responsibilities** - sdk: tasks 01, 03, 04 · agent-pi: task 02 · server: the store file for task 01.
- **Source-of-truth files** - [`code://packages/sdk/src/host/chatactions.ts`](../../../../packages/sdk/src/host/chatactions.ts), [`code://packages/sdk/src/host/changesets.ts`](../../../../packages/sdk/src/host/changesets.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - an-archive-moves-the-modified-time](task-01-an-archive-moves-the-modified-time.md) | done | - |
| [02 - pi-sends-the-newest-80000-characters](task-02-pi-sends-the-newest-80000-characters.md) | done | - |
| [03 - a-peer-chat-has-its-own-session-changes](task-03-a-peer-chat-has-its-own-session-changes.md) | done | - |
| [04 - a-patch-keeps-an-unknown-nested-field](task-04-a-patch-keeps-an-unknown-nested-field.md) | done | - |

## Risks and tradeoffs

- In ahpw's "changed" sort and in ahpc's list, an archived session now moves to the top. That is VS Code's meaning of the time.
- `changesets.ts` is also changed by `host/20261202-0142-branch-changes-picks-its-base`, `host/20261202-0142-the-working-set-keeps-and-undoes-edits` and `host/20261202-0142-changesets-list-every-repositorys-changes`. Rebase before task 03.

## Resume state

- **Done so far:** planned 2026-12-02 from the brief; all four tasks are done.
- **Next action:** the reviewer rebases at commit time and closes the plan.
- **Open questions:** none.
- **Watch out for:** a session's `modifiedAt` moves forward only in `modifiedOf`; the archive time must feed that, not replace it. The reviewer rebases at commit time and resolves `changesets.ts` against what has merged, so this was built on the current tree.

## Final verification checklist

- [ ] An archived session asleep keeps its new `modifiedAt` across a daemon restart.
- [ ] A pi command with 200,000 characters of output sends 80,000 per update, and its result holds all of it.
- [ ] A peer chat's catalogue lists Session Changes with only its own edits.
- [ ] The patch test passes.
