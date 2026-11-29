---
title: A tool title is one short line - implemented
date: 2026-11-28
refs:
  - "[code://packages/agent-acp/src/mapping.ts](../../../../packages/agent-acp/src/mapping.ts)"
  - "[code://packages/agent-acp/src/session/handlers.ts](../../../../packages/agent-acp/src/session/handlers.ts)"
  - "[code://packages/agent-acp/test/agent-acp-tool-title.test.ts](../../../../packages/agent-acp/test/agent-acp-tool-title.test.ts)"
---

The mapping names an ACP tool call by the first line of its title that is not empty.
A line longer than 80 characters is cut, with an ellipsis.
The name is the call's row, its running line and its done line.
A shell script that Codex puts in the title no longer fills the chat three times.
The call's input is the agent's `rawInput`, unchanged.
A call the agent asks permission for has the same short name and running line, and its question keeps the whole title.

## What was built

- [`code://packages/agent-acp/src/mapping.ts`](../../../../packages/agent-acp/src/mapping.ts) - `glossOf(title)` and `GLOSS_LENGTH`; `callOf` sets `displayName` from `glossOf`, so `invocationMessage` and `pastTenseMessage` follow it.
- [`code://packages/agent-acp/src/session/handlers.ts`](../../../../packages/agent-acp/src/session/handlers.ts) - a permission request names the call and sets `invocationMessage` with `glossOf`; `confirmationTitle` keeps the whole title.
- [`code://packages/agent-acp/test/agent-acp-tool-title.test.ts`](../../../../packages/agent-acp/test/agent-acp-tool-title.test.ts) - a 3-line script, the first line that is not empty, the cut at 80 characters, and a cut that falls on an emoji. Two cases ask permission for a scripted command: one announced first, and one the request opens.
- `packages/agent-acp/test/fixtures/acp-server.mjs` - `scriptgate` asks permission for a command titled with its whole script; `bare` asks without announcing it.

## Verified

- `pnpm -s typecheck` is clean.
- `agent-acp-tool-title.test.ts`: 6 of 6 pass.
- The agent-acp suite: 25 files and 400 tests pass.
- No snapshot under `packages/sdk/test` holds a name longer than 80 characters or a name on more than one line, so no snapshot changed.

## Departures from the plan

- Step 5 - no release note was written; `docs/updates/v0_16.md` is unchanged.
- Files - `session/handlers.ts` and `test/fixtures/acp-server.mjs` changed too, which the plan did not name. The permission path named a call by its whole title.
- Step 3 - nothing was added to the input. The input is the agent's `rawInput`, which the mapping already keeps whole. The test checks that it is unchanged.

## Left for later

- none.
