---
title: A prompt has a silence bound
status: done
depends: [task-01-an-opening-call-has-a-silence-bound.md]
layer: "agent-acp"
refs:
  - "[code://packages/agent-acp/src/session/turn.ts#L470-L500](../../../../packages/agent-acp/src/session/turn.ts#L470-L500) - the prompt path"
---

## Objective

A prompt fails by name when its server is silent past its bound.
An open tool call or a wait on a person does not count as silence.

## Files

- `UPDATE: packages/agent-acp/src/session/turn.ts:470-500` - the prompt races the silence clock, with the longer bound after its first output.
- `UPDATE: packages/agent-acp/src/session/handlers.ts` - each update restarts the clock, and an open tool call holds its own clock.
- `UPDATE: packages/agent-acp/src/plugin.ts` - the `promptQuietMs` and `toolQuietMs` options.
- `UPDATE: packages/agent-acp/test/agent-acp-quiet.test.ts` - the prompt cases.
- `UPDATE: packages/agent-acp/README.md` - the three options.
- `UPDATE: docs/updates/v0_16.md` - one line in the rc.2 section, under the heading of its area.

## Steps

1. Race `session/prompt` against the clock with `openingQuietMs` until the first output.
2. Switch the clock to `promptQuietMs` at the first output.
3. Give each open tool call its own clock at `toolQuietMs`, which its updates restart.
4. Hold the prompt clock while a tool call is open, and while a permission or a question waits.
5. Keep one clock armed whenever the turn waits on the server alone.
6. Fail the turn with the call, its age and the bound in the reason.
7. Add the options, the README lines and the release note.

## Validation

- `agent-acp-quiet.test.ts`: a prompt with no output fails; one that answered, then went quiet, fails at the longer bound.
- A long tool call with updates does not fail; one that goes quiet past `toolQuietMs` does.
- A pending permission holds the turn with no bound.
- The agent-acp suite passes.

## Resume

Built on 2026-11-28. An open tool call holds the prompt clock, and the server's silence then runs against `toolQuietMs`.

