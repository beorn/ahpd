---
title: pi sends the newest 80,000 characters
status: done
depends: []
layer: "agent-pi"
refs:
  - "[code://packages/agent-pi/src/mapping.ts#L532-L555](../../../../packages/agent-pi/src/mapping.ts#L532-L555) - `bash_execution_update`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexMapAppServerEvents.ts#L1021-L1033 - `appendStreamedOutput`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/codex/codexTerminalOutput.ts#L8-L19 - the limit
---

## Objective

Each `bash_execution_update` sends at most the newest 80,000 characters of the command's output, and the whole output stays for the result.

## Files

- `UPDATE: packages/agent-pi/src/mapping.ts:532-555` - keep the whole output, send its bounded tail.
- `UPDATE: packages/agent-pi/test/` - the mapping suite; find it with `rg -ln "bash_execution_update" packages/agent-pi/test`.

## Steps

1. Add a constant of 80,000 characters, citing VS Code's `codexTerminalOutput.ts`.
2. Keep the bounded text on the call, built from the bounded previous text and the delta, as `appendStreamedOutput` does.
3. Keep the whole text in `call.output` for the result.
4. Send the bounded text as the content.
5. Update the comment, which cites VS Code at `6b68d3fe7dd`, before the fix.

## Validation

- A delta that takes the output past 80,000 characters sends exactly the newest 80,000.
- The result of that call holds the whole output.
- A short output goes out whole, as before.

## Resume

- `COMMAND_OUTPUT_INLINE_CHAR_LIMIT` is 80,000, citing `codexTerminalOutput.ts`, in `mapping.ts`.
- `PiCall.liveOutput` holds the bounded text, built from the bounded previous text and the delta.
- `call.output` keeps the whole output; `bash_execution_update` sends `call.liveOutput` as its content.
- The comment cites `9f04a0193e28#L1021-L1033`.
- `agent-pi-mapping.test.ts` covers a short output, a delta past 80,000 characters, and the whole output kept on the call; `agent-pi-asking.test.ts` passes.
- `tsc --noEmit` and `pnpm boundary` pass.
