---
title: A command names its directory
status: done
depends: []
layer: "sdk, agent-claude, agent-acp"
refs:
  - "[code://packages/sdk/src/machines/terminals.ts#L489-L558](../../../../packages/sdk/src/machines/terminals.ts#L489-L558) - the shell's directory"
  - "[code://packages/agent-claude/src/session/query.ts#L155-L175](../../../../packages/agent-claude/src/session/query.ts#L155-L175) - when the host runs the shell"
  - "[code://packages/agent-acp/src/session/handlers.ts#L633](../../../../packages/agent-acp/src/session/handlers.ts#L633) - ACP's permission request"
  - "[code://packages/sdk/src/types/agent.ts#L214-L215](../../../../packages/sdk/src/types/agent.ts#L214-L215) - `Start.computer`"
---

## Objective

A `terminal` tool call that asks carries `vscode.terminalWorkingDirectory` where its backend knows the directory, and `vscode.terminalEnvironment` with the computer's name in a computer.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts` - a `Start` function that answers the session shell's directory, and the computer's name.
- `UPDATE: packages/sdk/src/host/spawn.ts` - fill both from the session's terminal and its computer.
- `UPDATE: packages/agent-claude/src/session/asking.ts` - add the keys to a host shell call that asks.
- `UPDATE: packages/agent-acp/src/session/handlers.ts:633` - add the keys from `rawInput.cwd` to an `execute` call that asks.
- `UPDATE: packages/agent-pi/src/session.ts` - add the session folder to a `bash` call that asks.
- `UPDATE: packages/agent-cofold/src/mapping.ts` - add the session folder to a `shell_exec` call that asks.
- `UPDATE: packages/agent-claude/test/`, `packages/agent-acp/test/` - one case per backend.

## Steps

1. Find where each backend sets a `terminal` call's `_meta` before it asks, with `rg -n "toolKind" packages/agent-*/src`.
2. Answer the directory from the terminal's shell integration at the moment of the question.
3. Add `vscode.terminalWorkingDirectory` in the directory's own path syntax.
4. Add `vscode.terminalEnvironment` with the computer's name when the session has a computer.
5. Leave both out for a Claude `Bash` call on the CLI's own shell.

## Validation

- Claude on the host's shell, after a `cd sub`, asks with `sub` as its directory.
- An ACP `execute` request with `rawInput.cwd` carries it; one without carries no key.
- A session in a computer carries the computer's name; a session on the host carries no environment.

## Resume

