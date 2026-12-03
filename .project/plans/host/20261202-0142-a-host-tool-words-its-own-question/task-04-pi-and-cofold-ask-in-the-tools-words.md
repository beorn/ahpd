---
title: pi and cofold ask in the tool's words
status: todo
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
