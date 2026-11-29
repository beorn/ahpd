---
title: The name is the first line
status: done
depends: []
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/mapping.ts#L140-L165](../../../../packages/agent-acp/src/mapping.ts#L140-L165) - where the title is read"
---

## Objective

A tool call's name, running line and done line are the title's first line, at most 80 characters.

## Files

- `UPDATE: packages/agent-acp/src/mapping.ts:140-165` - a `glossOf(title)` helper sets `displayName`.
- `CREATE: packages/agent-acp/test/agent-acp-tool-title.test.ts` - a long multi-line title, and one cut inside an emoji.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.

## Steps

1. Write `glossOf`: the first line, trimmed, cut at 80 characters with `Array.from`, and an ellipsis when cut.
2. Use it for `displayName` at both places in `mapping.ts`.
3. Keep the whole title in the call's input.
4. Write the tests.
5. Add the release note.

## Validation

- `agent-acp-tool-title.test.ts`: a 3-line script becomes its first line; a cut never leaves half an emoji.
- The agent-acp suite passes.

## Resume

- `glossOf` in `mapping.ts` sets `displayName` in `callOf`, so the start, the ready and the completion carry the short name.
- The call's input is the agent's `rawInput`, unchanged, so the whole command stays in it.
- The release note step was skipped: the release notes stay as they are on this branch.
- `session/handlers.ts` uses `glossOf` for the name and the running line of a call the agent asks permission for.
- The question keeps the whole title as its `confirmationTitle`, so the person who allows the call reads the whole command.
