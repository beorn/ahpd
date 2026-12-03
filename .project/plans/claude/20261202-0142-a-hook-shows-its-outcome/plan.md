---
title: A hook shows its outcome
domain: claude
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-hook-shows-its-outcome.md
  - "[code://packages/agent-claude/package.json#L64](../../../../packages/agent-claude/package.json#L64) - the SDK ahpd asks for, `^0.3.325`"
  - "[code://packages/agent-claude/src/session/query.ts#L606-L609](../../../../packages/agent-claude/src/session/query.ts#L606-L609) - ahpd's own callback hooks, on UserPromptSubmit and Stop"
  - "[code://packages/agent-claude/src/session/query.ts#L1139-L1368](../../../../packages/agent-claude/src/session/query.ts#L1139-L1368) - the system messages ahpd reads, none of them a hook's"
  - "[code://packages/agent-claude/src/session/query.ts#L1400](../../../../packages/agent-claude/src/session/query.ts#L1400) - where the turn's `result` is read"
  - "[code://packages/agent-claude/src/session/stream.ts#L208-L213](../../../../packages/agent-claude/src/session/stream.ts#L208-L213) - ahpd's one system notification with a `_meta.kind`, the pattern"
  - "[code://packages/agent-claude/src/session/stream.ts#L779](../../../../packages/agent-claude/src/session/stream.ts#L779) - a tool call's completion"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L340-L346](../../../../packages/sdk/src/vscoderootconfig.ts#L340-L346) - `hooksEnabled`, declared and read by nothing"
  - npm://@anthropic-ai/claude-agent-sdk@0.3.325 - `sdk.d.ts#L1979-L1988` `includeHookEvents`; `#L5667-L5703` the hook messages; `#L5705-L5730` `informational`; `#L5995-L5999` `SDKPermissionDenial`; `#L6002` what `permission_denied` does not cover
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSystemNotificationMeta.ts#L40-L80 - kind `hook`, the outcomes and the severities
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentSystemNotificationMeta.ts#L111-L121 - where kind, severity and hook sit in `_meta`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentToolCallMeta.ts#L44-L45 - `vscode.deniedByHook`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentToolCallMeta.ts#L135-L141 - its shape, `{hookType, source?}`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/copilot/copilotHookNotices.ts - the notices and their words
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/stateToProgressAdapter.ts#L813-L874 - how the window draws each outcome
---

## Goal

A VS Code chat on ahpd shows what a person's hook did.
A hook that failed or warned shows a warning, and a hook that blocked a prompt shows why, as an error.
A tool call a PreToolUse hook denied reads as blocked by the hook, not as an ordinary failure.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "includeHookEvents|deniedByHook" packages/` - nothing.
- The CLI binary of `claude-agent-sdk-linux-x64@0.3.325`:
  - a callback hook is named `<Event>:Callback`;
  - a PreToolUse hook's `hook_name` is `PreToolUse:<tool>`;
  - `hook_response` has `outcome: 'error'` and `exit_code` for a failed hook.
- `sdk.d.ts#L6002` - `permission_denied` does not cover a PreToolUse hook's denial; `result.permission_denials` is the record of every denial.

### Runtime path

```
SDK system hook_* / informational -> query.ts -> systemNotification { _meta: { kind: 'hook', severity, hook } } -> window
SDK result.permission_denials -> the hook's denied call -> _meta['vscode.deniedByHook'] -> window
```

### Gaps

- ahpd does not set `includeHookEvents`, and reads no `hook_*` or `informational` message.
- A denied call carries no mark.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Hook events are named as Claude names them, such as `PreToolUse` | Softov, 2026-12-01: "Claude's names" | 01, 02 |
| A failed hook is `outcome: 'failed'`, `severity: 'warning'`; a blocked prompt `blocked`, `error`, in that prompt's turn; a warning `warned`, `warning` | Softov, in the brief, 2026-12-01 | 01 |
| The content is plain text in VS Code's words | Softov, in the brief, 2026-12-01 | 01 |
| A failure of ahpd's own callback hooks is not shown | Softov, in the brief, 2026-12-01 | 01 |
| `hooksEnabled` stays unread | Softov, 2026-11-30, in the brief | - |
| The backend sets `includeHookEvents: true` | (defaulted: nothing else reports the hook events) | 01 |
| A hook named `<Event>:Callback` is ahpd's own | (defaulted: the CLI binary names a callback hook so) | 01 |
| A subagent's notice goes to the subagent's chat | (defaulted: as VS Code's Copilot notices) | 01 |
| Task 02 runs a real CLI with a denying PreToolUse hook, and checks whether `result.permission_denials` names the call's `tool_use_id` | Softov, 2026-12-01 | 02 |
| If it does, the call that is in `permission_denials` and not one of ahpd's own or a `permission_denied` denial carries `vscode.deniedByHook` | Softov, 2026-12-01 | 02 |
| If no message carries the call's id, the task stops with the run's findings | Softov, 2026-12-01: "Stop and ask me" | 02 |
| A hook-denied call waits until the SDK puts the call id on the hook's message or emits the denial before the call completes | Softov, 2026-12-02: "Wait for the SDK" | 02 |

## Proposed architecture

- **Data flow** - `query.ts` reads the hook messages and hands a notice to `stream.ts`, which adds the part to the turn.
- **State flow** - the turn keeps the ids ahpd denied itself and the ids `permission_denied` named, so `result` leaves the hook's.
- **Layer responsibilities** - agent-claude only.
- **Source-of-truth files** - [`code://packages/agent-claude/src/session/query.ts`](../../../../packages/agent-claude/src/session/query.ts), `packages/agent-claude/src/session/hooknotices.ts` (new).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-hook-outcome-is-a-notice](task-01-a-hook-outcome-is-a-notice.md) | done | - |
| [02 - a-hook-denied-call-is-marked](task-02-a-hook-denied-call-is-marked.md) | todo | 01 |

## Risks and tradeoffs

- The window labels only Copilot's event names, so a failure shows ahpd's own text and a warning the raw Claude name.
- `result` comes at the end of the turn, after the denied call completed. Task 02 checks that the mark can still reach the call.

## Resume state

- **Done so far:** task 01 is done from a real CLI run, and its findings are in its Resume.
- **Next action:** [task-02-a-hook-denied-call-is-marked.md](task-02-a-hook-denied-call-is-marked.md), which waits for the SDK to put the call id on the hook's message, or emit the denial first.
- **Open questions:** none; task 02 waits for the SDK.
- **Watch out for:** `query.ts` is also changed by `claude/20261128-0534-one-cli-runs-a-conversation` and `claude/20261124-0943-an-mcp-servers-skills-show-and-load`, both in review.

## Final verification checklist

- [ ] A UserPromptSubmit hook that blocks shows "A hook blocked this prompt: <reason>" as an error in VS Code.
- [ ] A hook that exits 1 shows a warning; ahpd's own callback hooks never do.
- [ ] VS Code shows a Read call a PreToolUse hook denied as blocked by a hook, and counts it as blocked.
