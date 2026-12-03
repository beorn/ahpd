---
title: isolate_session takes folders
status: todo
depends: []
layer: "sdk tools"
refs:
  - "[code://packages/sdk/src/tools/session.ts#L875-L914](../../../../packages/sdk/src/tools/session.ts#L875-L914) - the tool"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/sessionIsolationTools.ts#L38-L140 - VS Code's tool, word for word
---

## Objective

`isolate_session` takes a required `folders` array of absolute paths, with VS Code's description, checks, refusals, answers and question.

## Files

- `UPDATE: packages/sdk/src/tools/session.ts:875-914` - VS Code's schema and description, the checks, the refusal that lists the folders the chat can pass, and the `display` from the host-tool wording plan.
- `UPDATE: packages/sdk/test/sessiontools.test.ts` - no `folders`, an extra argument, a folder twice, a folder that is not the chat's, a folder already in a tree, the chat's folder, and another folder.
- `UPDATE: UPSTREAM.md:38` - tick the Pass 8 box, naming this plan.

## Steps

1. Copy VS Code's description and `folders` schema at `9f04a0193e28`.
2. List the chat's folders that are local Git checkouts not yet in a tree, as the folders it can pass.
3. Refuse another argument, an empty list, a relative path, a folder twice, or a folder not in that list.
4. Name the folders the chat can pass in the refusal, in VS Code's words.
5. Hand the chat's folder and the other folders to task 02's move, and answer VS Code's sentence for each case.
6. Give the tool VS Code's display: title, sentence with the full paths, and the hidden input.
7. Write the cases and tick the box.

## Validation

- `sessiontools.test.ts`: each refusal matches VS Code's text and lists the folders.
- `sessiontools.test.ts`: the question carries "Move to a New Worktree?" and no raw input.
- Run the sdk suite through the test queue. It passes.

## Resume
