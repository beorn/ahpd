---
title: A turn says the working directories
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L3186-L3320](../../../../packages/sdk/src/host/tooling.ts#L3186-L3320) - `turnInstructions`, the block and the told state"
  - "[code://packages/sdk/src/host/history.ts#L592-L600](../../../../packages/sdk/src/host/history.ts#L592-L600) - the truncation"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/workingDirectoriesContext/workingDirectoriesContextContribution.ts#L45-L200 - the block, word for word
---

## Objective

A chat with more than one folder sends `<working_directories>` with its turn when the list was not told yet.

## Files

- `UPDATE: packages/sdk/src/host/tooling.ts:3186-3320` - `turnInstructions` takes the chat, builds the block, and records the list as told once the turn reached the agent.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:2246-2293` - the send waits for the turn's options where the folders' roots are read, and sends in the same tick otherwise.
- `UPDATE: packages/sdk/src/host/history.ts:592-600` - a reload's truncation clears the chat's told list.
- `UPDATE: packages/sdk/src/host/chatactions.ts:2579-2582` - a client's `chat/truncated` clears it too.
- `UPDATE: packages/sdk/test/session-instructions.test.ts` - two folders, one folder, a folder change, a truncation, a quote and a `<` in a path, and a folder with no Git.

## Steps

1. Copy VS Code's block text, its order and its "Not a Git repository." line.
2. Put the primary folder first, then each other folder with its Git root and GitHub repository.
3. Quote each path with `JSON.stringify`, and escape `<` and `>`.
4. Resolve the Git roots four at a time.
5. Add the block when the chat has two or more folders and its list differs from the last told.
6. Record the list as told when the turn reaches the agent, not when the host builds the block.
7. Clear the told list on a truncation.
8. Write the cases.

## Validation

- `session-instructions.test.ts`: the first turn of a two-folder chat holds the block, and the second does not.
- `session-instructions.test.ts`: a path with `</working_directories>` in it cannot end the block.
- Run the sdk suite through the test queue. It passes.

## Resume

Done and verified. The block, the four-at-a-time roots, the told state and the truncation clears are in.
The block is appended to the turn's other instructions. A chat of one folder, or a list already told, is still sent in the same tick.
`session-instructions.test.ts` passes all 8 tests. `tsc --noEmit` and `pnpm boundary` are clean.
The reviewer runs the sdk suite and deletes `vscode-ref/` before committing.
