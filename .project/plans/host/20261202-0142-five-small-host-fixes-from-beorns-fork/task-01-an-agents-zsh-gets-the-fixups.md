---
title: An agent's zsh gets the fixups
status: done
depends: []
layer: "sdk machines"
refs:
  - "[code://packages/sdk/src/machines/terminals.ts#L440-L460](../../../../packages/sdk/src/machines/terminals.ts#L440-L460) - where a shell's flags are set"
  - "[code://packages/server/shellintegration/shellIntegration-rc.zsh#L109-L116](../../../../packages/server/shellintegration/shellIntegration-rc.zsh#L109-L116) - the script that reads the variable"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostTerminalManager.ts#L339-L343 - VS Code's rule
---

## Objective

A terminal that a session claims gets `VSCODE_AGENT_ZSH_FIXUPS=1` when its shell is zsh.
A client's terminal and a bash shell do not get it.

## Files

- `UPDATE: packages/sdk/src/machines/terminals.ts:440-460` - set the variable for a session's claim on zsh, beside `VSCODE_PREVENT_SHELL_HISTORY`.
- `UPDATE: packages/sdk/test/pty.test.ts` - the cases, beside the `PROMPT_EOL_MARK` cases at line 619.

## Steps

1. Read the kind of the terminal's `claim` where the code sets the flags.
2. Set `environment.VSCODE_AGENT_ZSH_FIXUPS = '1'` when the claim's kind is `session` and the shell's file is `zsh` or `zsh.exe`.
3. Extend the comment above the flags with VS Code's link for this rule.

## Validation

- A zsh with a session's claim starts with `VSCODE_AGENT_ZSH_FIXUPS=1`.
- A zsh with a user's claim, and a bash with a session's claim, start without it.
- `node tools/test-run.mjs packages/sdk/test/pty.test.ts` passes.
- By hand, on a machine with zsh: an agent's `echo "a!b" # note` prints `a!b`.

## Resume

- Done: `environment.VSCODE_AGENT_ZSH_FIXUPS = '1'` is set when the claim's kind is `session` and the shell's file is `zsh` or `zsh.exe`. VS Code's link sits in the comment. Cases were added beside the `PROMPT_EOL_MARK` case.
- Checked: `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass; `node tools/test-run.mjs packages/sdk/test/pty.test.ts` passes (51 tests).
- By hand: not run, which needs a machine with zsh.
