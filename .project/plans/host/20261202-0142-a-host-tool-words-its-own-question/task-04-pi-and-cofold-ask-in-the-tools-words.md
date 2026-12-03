---
title: pi and cofold ask in the tool's words
status: done
depends: [task-01-a-host-tool-carries-its-display.md]
layer: "agent-pi, agent-cofold"
refs:
  - "[code://packages/agent-pi/src/session.ts#L655-L680](../../../../packages/agent-pi/src/session.ts#L655-L680) - pi's question"
  - "[code://packages/agent-pi/src/session.ts#L175-L177](../../../../packages/agent-pi/src/session.ts#L175-L177) - the bound tools pi is offered"
  - "[code://packages/agent-cofold/src/mapping.ts#L625-L655](../../../../packages/agent-cofold/src/mapping.ts#L625-L655) - cofold's question"
  - "[code://packages/agent-cofold/src/session.ts#L209-L229](../../../../packages/agent-cofold/src/session.ts#L209-L229) - the bound tools cofold is offered"
---

## Objective

pi's and cofold's questions about a host tool use the tool's display.

## Files

- `UPDATE: packages/agent-pi/src/session.ts:655-680` - the title, the sentence and the hide flag from the bound tool's display, else `Run <name>?`.
- `UPDATE: packages/agent-cofold/src/mapping.ts:625-655` - the same, else the event's prompt or `Run <name>?`.
- `UPDATE: packages/agent-pi/test/agent-pi-asking.test.ts` - a host tool with a display, and one with the hide flag.
- `UPDATE: packages/agent-cofold/test/agent-cofold-approval.test.ts` - the same two cases.

## Steps

1. Find the bound tool by the name pi asks about, and read its display with the call's input.
2. Use its title and sentence on pi's `chat/toolCallReady`, and drop the input when hidden.
3. Do the same in cofold's `approval.requested` mapping.
4. Write the cases in both packages.

## Validation

- `agent-pi-asking.test.ts` and `agent-cofold-approval.test.ts`: the question carries the tool's words, and no input when hidden.
- Run the agent-pi and agent-cofold suites through the test queue. They pass.

## Resume

- pi's `askBefore` finds the bound tool in `offering` and reads its `display(input)`. It puts the title and sentence on the ready and the row, dropping the input when hidden.
- cofold's `approval.requested` does the same through a new `toolOf` option on `TurnMappingOptions`, answered in `turns.ts` from `ctx.offered`. That is a small addition beyond the plan's listed files, because the mapping cannot reach `ctx.offered` on its own.
- Tests: two cases each in `agent-pi-asking.test.ts` and `agent-cofold-approval.test.ts`.
- `node tools/test-run.mjs packages/agent-pi/test/agent-pi-asking.test.ts` passes (40 tests); `node tools/test-run.mjs packages/agent-cofold/test/agent-cofold-approval.test.ts` passes (23 tests); `pnpm exec tsc -p tsconfig.json --noEmit` and `pnpm boundary` pass.
