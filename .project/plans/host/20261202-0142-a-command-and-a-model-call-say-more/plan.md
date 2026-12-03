---
title: A command and a model call say more
domain: host
status: planned
priority: low
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-tool-call-and-a-server-say-more.md
  - "[code://packages/agent-claude/src/kinds.ts#L23-L27](../../../../packages/agent-claude/src/kinds.ts#L23-L27) - Claude's `Bash` as a `terminal` tool call"
  - "[code://packages/agent-claude/src/session/query.ts#L155-L175](../../../../packages/agent-claude/src/session/query.ts#L155-L175) - `Bash` aliased to the host's shell tool when the host runs the shell"
  - "[code://packages/sdk/src/machines/terminals.ts#L489-L558](../../../../packages/sdk/src/machines/terminals.ts#L489-L558) - the host's terminal knows its shell's directory from shell integration"
  - "[code://packages/sdk/src/tools/shell.ts#L109-L110](../../../../packages/sdk/src/tools/shell.ts#L109-L110) - the host's shell keeps its directory between commands"
  - "[code://packages/sdk/src/types/agent.ts#L214-L215](../../../../packages/sdk/src/types/agent.ts#L214-L215) - `Start.computer`, the session's computer"
  - "[code://packages/agent-acp/src/session/handlers.ts#L633](../../../../packages/agent-acp/src/session/handlers.ts#L633) - `requestPermission`, where an ACP agent asks"
  - "[code://packages/agent-acp/src/mapping.ts#L174-L183](../../../../packages/agent-acp/src/mapping.ts#L174-L183) - an ACP tool call's `_meta.toolKind`"
  - "[code://packages/agent-claude/src/session/stream.ts#L158-L186](../../../../packages/agent-claude/src/session/stream.ts#L158-L186) - Claude's usage at each call's `message_start` and `message_delta`"
  - "[code://packages/agent-claude/src/session/parts.ts#L159-L169](../../../../packages/agent-claude/src/session/parts.ts#L159-L169) - `sayUsage`, the turn's total on each `chat/usage`"
  - "[ideas/turn-and-model-call-diagnostics.md](../../../ideas/turn-and-model-call-diagnostics.md) - the idea that holds `vscode.modelCall` and a turn tracker; this plan covers the first"
  - npm://@anthropic-ai/claude-agent-sdk@0.3.325 - `sdk.d.ts#L241-L320` `CanUseTool` and `sdk-tools.d.ts#L807` `BashInput`, with no directory; `#L5966-L5975` a stream event's `session_id`, `uuid` and `ttft_ms`
  - npm://@agentclientprotocol/codex-acp@1.13.1 - `commandToolCall` puts the command's `cwd` in `rawInput`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentToolCallMeta.ts#L56-L63 - `vscode.terminalWorkingDirectory` and `vscode.terminalEnvironment`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexAgent.ts#L4312 - Codex sets both from its approval request
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentModelCallMeta.ts - `vscode.modelCall` and its required ids
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/chat/browser/agentSessions/agentHost/stateToProgressAdapter.ts#L1164-L1170 - the response stats read it
---

## Goal

A command's approval card says the folder it runs in, and where it runs when that is a computer, not the host.
A running response shows how fast the model writes, from each model call's duration and output tokens.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "terminalWorkingDirectory|vscode.modelCall" packages/` - nothing.
- The Claude SDK's `CanUseTool` and `BashInput` - no directory, so a `Bash` call on the CLI's own shell has none to send.
- codex-acp 1.13.1 - a command's permission request carries `rawInput.cwd`.

### Runtime path

```
terminal tool call asks -> directory (host shell or rawInput.cwd) + computer name -> _meta -> approval card
message_start .. message_delta -> duration, output tokens, ids -> usage._meta['vscode.modelCall'] -> response stats
```

### Gaps

- No `terminal` tool call carries a directory or an environment.
- No usage report carries `vscode.modelCall`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A `terminal` tool call carries `vscode.terminalWorkingDirectory` where the backend knows the directory when it asks | Softov, in the brief, 2026-12-01 | 01 |
| For the host's shell tool, the directory is the shell's at that moment | Softov, in the brief, 2026-12-01 | 01 |
| A command in a computer carries the computer's name in `vscode.terminalEnvironment` | Softov, 2026-12-01: "Yes, the computer's name" | 01 |
| An ACP call reads its directory from `rawInput.cwd` where it is a string | (defaulted: codex-acp sends it there; ACP has no field) | 01 |
| A `Bash` call on the CLI's own shell sends no directory | (defaulted: the SDK names none) | 01 |
| Each Claude model call's usage carries `vscode.modelCall`, `schemaVersion: 1`, with its duration and output tokens | Softov, in the brief, 2026-12-01 | 02 |
| `sdkSessionId` is the stream event's `session_id`, `eventId` the `message_start` event's `uuid`, `providerCallId` the `message.id`, `timeToFirstTokenMs` the `ttft_ms` | (defaulted: the ids the SDK gives) | 02 |
| `durationMs` runs from `message_start` to the call's last `message_delta` | (defaulted: the call's own span) | 02 |
| The idea `turn-and-model-call-diagnostics` stays for its turn tracker | (defaulted: this plan covers only `vscode.modelCall`) | - |

## Proposed architecture

- **Data flow** - each backend puts the directory and the environment on a `terminal` call's `_meta`. `sayUsage` puts the model call on the usage.
- **Layer responsibilities** - sdk: the shell's directory and the computer's name on `Start` · agent-claude, agent-acp: the keys.
- **Source-of-truth files** - [`code://packages/agent-claude/src/session/parts.ts`](../../../../packages/agent-claude/src/session/parts.ts), [`code://packages/agent-acp/src/mapping.ts`](../../../../packages/agent-acp/src/mapping.ts).

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-command-names-its-directory](task-01-a-command-names-its-directory.md) | todo | - |
| [02 - a-model-call-says-its-speed](task-02-a-model-call-says-its-speed.md) | todo | - |

## Risks and tradeoffs

- pi's `bash` and cofold's `shell_exec` know only their session's folder, not a `cd` inside a command. Task 01 sends what each knows when it asks.
- `vscode.modelCall` rides on the turn's running total, so a client reads the latest call's speed, as VS Code does.

## Resume state

- **Done so far:** planned 2026-12-02 from the brief.
- **Next action:** [task-01-a-command-names-its-directory.md](task-01-a-command-names-its-directory.md).
- **Open questions:** none.
- **Watch out for:** a directory goes in its own environment's path syntax: a computer's path, not the host's.

## Final verification checklist

- [ ] A Claude command on the host's shell shows its directory on VS Code's approval card.
- [ ] A command in a computer shows the computer's name.
- [ ] VS Code's response stats show a speed for a Claude turn.
