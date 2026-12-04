---
title: A command and a model call say more - implemented
date: 2026-12-02
refs:
  - git://b22dde22a00150d62056f3fa052e4f110e53ff5e
  - "[code://packages/sdk/src/host/spawn.ts](../../../../packages/sdk/src/host/spawn.ts)"
  - "[code://packages/agent-claude/src/session/stream.ts](../../../../packages/agent-claude/src/session/stream.ts)"
  - "[code://packages/agent-claude/src/session/parts.ts](../../../../packages/agent-claude/src/session/parts.ts)"
---

A command's approval card says the folder it runs in, and the computer when it runs on one.
A running response shows how fast the model writes, from each model call's duration and output tokens.

## What was built

- [`code://packages/sdk/src/types/agent.ts`](../../../../packages/sdk/src/types/agent.ts) and [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - `Start` answers the session shell's directory and the computer's name.
- A `terminal` tool call that asks carries `vscode.terminalWorkingDirectory` in the directory's own path syntax, and `vscode.terminalEnvironment` with the computer's name in a computer.
- [`code://packages/agent-claude/src/session/asking.ts`](../../../../packages/agent-claude/src/session/asking.ts) - a host shell call adds the keys. A Claude `Bash` call on the CLI's own shell has neither.
- [`code://packages/agent-acp/src/session/handlers.ts`](../../../../packages/agent-acp/src/session/handlers.ts) - an `execute` call takes the directory from `rawInput.cwd`.
- `agent-pi` and `agent-cofold` add the session folder to a `bash` or `shell_exec` call that asks.
- [`code://packages/agent-claude/src/session/stream.ts`](../../../../packages/agent-claude/src/session/stream.ts) - notes each model call's start time, ids and first-token time, and its output tokens at `message_delta`.
- [`code://packages/agent-claude/src/session/parts.ts`](../../../../packages/agent-claude/src/session/parts.ts) - each `chat/usage` after a call carries `_meta['vscode.modelCall']` with `schemaVersion: 1`.

## Verified

- New cases in `agent-claude-host-shell-tool.test.ts`, `agent-acp-ports.test.ts` and `agent-claude-usage.test.ts`.
- The PR body states no counts or suite run.

## Departures from the plan

- None.

## Left for later

- Nothing.
