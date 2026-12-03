---
title: A turn says the working directories
status: todo
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/tooling.ts#L3152-L3170](../../../../packages/sdk/src/host/tooling.ts#L3152-L3170) - `turnInstructions`"
  - "[code://packages/sdk/src/host/history.ts#L590-L600](../../../../packages/sdk/src/host/history.ts#L590-L600) - the truncation"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/workingDirectoriesContext/workingDirectoriesContextContribution.ts#L45-L200 - the block, word for word
---

## Objective

A chat with more than one folder sends `<working_directories>` with its turn when the list was not told yet.

## Files

- `UPDATE: packages/sdk/src/host/tooling.ts:3152-3170` - `turnInstructions` takes the chat, builds the block, and records the list as told once the turn reached the agent.
- `UPDATE: packages/sdk/src/host/history.ts:590-600` - a truncation clears the chat's told list.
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
