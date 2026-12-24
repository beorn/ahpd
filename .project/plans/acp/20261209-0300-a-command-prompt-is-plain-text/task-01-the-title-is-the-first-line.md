---
title: The permission title is the first line
status: done
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/handlers.ts#L818-L830](../../../../packages/agent-acp/src/session/handlers.ts#L818-L830) - where the permission request words the question"
  - "[code://packages/agent-acp/src/mapping.ts#L64-L68](../../../../packages/agent-acp/src/mapping.ts#L64-L68) - `glossOf`, reused for the title"
  - "[code://packages/agent-acp/test/fixtures/acp-server.mjs#L1375](../../../../packages/agent-acp/test/fixtures/acp-server.mjs#L1375) - `heredocgate`, which asks for a raw multi-line command"
---

## Objective

A permission request whose ACP title is a whole multi-line command sends the first line as its `confirmationTitle` and `invocationMessage`.
The whole command stays in `toolInput`.

## Files

- `UPDATE: packages/agent-acp/src/session/handlers.ts:818-830` - `confirmationTitle` uses `glossOf(title)`; the comment says why.
- `UPDATE: packages/agent-acp/test/fixtures/acp-server.mjs` - `heredocgate` asks for a heredoc titled with the whole command.
- `UPDATE: packages/agent-acp/test/agent-acp-tool-title.test.ts` - the script cases expect the first line, and a heredoc case holds no new line, `#` or URL.
- `UPDATE: docs/updates/v0_17.md` - one line under its area.

## Steps

1. Set `call.confirmationTitle` to `glossOf(title)` when a title is there, and to `call.displayName` when it is not.
2. Add a `heredocgate` branch to the fixture that holds a comment line and a URL.
3. Change the two script cases to expect `cd packages/agent-acp`, and add the heredoc case.
4. Add the release note.

## Validation

- `agent-acp-tool-title.test.ts`: the heredoc case fails without the fix and passes with it.
- `node tools/test-run.mjs packages/agent-acp` passes.
- `node tools/test-run.mjs packages/sdk` passes after `node tools/schema.mjs`.
- `pnpm typecheck` and `pnpm boundary` pass.

## Resume

- Done.
- `confirmationTitle` stays a plain string, because `spawn.ts:675` reads a string title for host permission rules.
- The full command is in `toolInput` as the agent's `rawInput`, unchanged.
