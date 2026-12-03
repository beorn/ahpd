---
title: A scheduled chat runs into its chat
domain: host
status: active
priority: low
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/the-small-vscode-fixes-after-0-16.md, whose *Scheduled chat* section this plan builds
  - "[code://packages/sdk/src/automations/onetime.ts#L1-L39](../../../../packages/sdk/src/automations/onetime.ts#L1-L39) - the one-time run kept under `_meta.ahpd.oneTimeRun`, and why"
  - "[code://packages/sdk/src/automations/targets.ts#L16-L24](../../../../packages/sdk/src/automations/targets.ts#L16-L24) - `targetOf`, AHP's `target: chat`"
  - "[code://packages/sdk/src/automations/automations.ts#L645](../../../../packages/sdk/src/automations/automations.ts#L645) - `entry`, the automation as a client reads it"
  - "[code://packages/sdk/src/automations/automations.ts#L979](../../../../packages/sdk/src/automations/automations.ts#L979) - a run's session origin"
  - "[code://packages/sdk/src/host/handshake.ts#L627-L632](../../../../packages/sdk/src/host/handshake.ts#L627-L632) - the automation flags `initialize` advertises"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostAutomationsMeta.ts#L84-L161 - `vscode.scheduledChatExistingConversation`, `vscode.scheduledChat`, `vscode.oneTimeRun` and `purpose`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/providers/remoteAgentHost/browser/remoteAgentHostSessionsProvider.ts#L450-L451 - a remote host gets no one-time automations from a window
---

## Goal

A message scheduled with Send Later runs into the chat it was written in, as VS Code's host runs it.
A client sees which run sent it, and that the run was a scheduled chat.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "vscode.scheduledChat|purpose" packages/` - nothing.
- `rg "ONE_TIME_RUN_KEY" packages/sdk/src` - the run is kept on the definition only.

### Runtime path

```
definition { _meta['vscode.scheduledChat']: { conversation } } -> one-time trigger -> run as target: chat -> origin { kind: automation, purpose: scheduledChat }
entry -> _meta['vscode.oneTimeRun'] from _meta.ahpd.oneTimeRun
```

### Gaps

- `initialize` advertises no `vscode.scheduledChatExistingConversation`.
- The marker, the entry's run key and the origin's `purpose` are not read or written.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The scheduled chat is its own plan | Softov, 2026-12-01: "Two plans, flag moved" | - |
| `initialize` advertises `vscode.scheduledChatExistingConversation` where automations are on | Softov, in the brief, 2026-12-01 | 01 |
| A definition marked `vscode.scheduledChat` with a `conversation` runs into that chat, as `target: chat` does | Softov, in the brief, 2026-12-01 | 01 |
| ahpd keeps its own record and also publishes `vscode.oneTimeRun` on the entry, derived from it | Softov, 2026-12-01: "Both keys" | 02 |
| A scheduled chat's session origin says `purpose: 'scheduledChat'` | Softov, in the brief, 2026-12-01 | 02 |
| A malformed marker is read as no marker, and the definition runs as its target says | (defaulted: as VS Code's `getAgentHostScheduledChat`, which answers `null`) | 01 |

## Proposed architecture

- **Data flow** - `targetOf` reads the marker before the target; the entry and the origin get VS Code's keys.
- **Layer responsibilities** - sdk: the automations and the handshake.
- **Source-of-truth files** - [`code://packages/sdk/src/automations/targets.ts`](../../../../packages/sdk/src/automations/targets.ts), `packages/sdk/src/vscode/scheduledchat.ts` (new).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-scheduled-chat-runs-into-its-chat](task-01-a-scheduled-chat-runs-into-its-chat.md) | done | - |
| [02 - the-run-is-said-as-vscode-says-it](task-02-the-run-is-said-as-vscode-says-it.md) | done | 01 |

## Risks and tradeoffs

- A 1.148 window offers Send Later only on its local host, so this reaches ahpd's own clients and later windows first.
- `handshake.ts` `initialize` `_meta` is also changed by `host/20261202-0142-the-root-config-catches-up-with-vscode`.

## Resume state

- **Done so far:** task 01, the marker and the `initialize` flag; task 02, the entry's `vscode.oneTimeRun` and the origin's `purpose`.
- **Next action:** none. Both tasks are done; the reviewer runs the suites and verifies.
- **Open questions:** none.
- **Watch out for:** VS Code's host neither creates nor owns the target chat's session; the run must not take its ownership.

## Final verification checklist

- [ ] A scheduled chat into an existing chat runs there as a turn, at its time.
- [ ] The entry carries `vscode.oneTimeRun`, and the session origin `purpose: 'scheduledChat'`.
