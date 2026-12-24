---
title: A missing program is unavailable
status: done
depends: []
layer: "sdk, agent-acp"
refs:
  - "[code://packages/sdk/src/agents/channel.ts#L459-L505](../../../../packages/sdk/src/agents/channel.ts#L459-L505) - `stateOf` and `row`"
  - "[code://packages/sdk/src/types/agent.ts#L1220-L1228](../../../../packages/sdk/src/types/agent.ts#L1220-L1228) - `missingProgram`, beside which `installHint` goes"
  - "[code://packages/agent-acp/src/agent.ts#L177-L186](../../../../packages/agent-acp/src/agent.ts#L177-L186) - agent-acp's answer, which reads the options it was built with"
---

## Objective

A record whose agent names a missing program reads `unavailable`, with a `program` alert that says the sentence.
The host checks it again on each read, on Check, and every 30 s while it is missing.
So a later install makes it `ready` without a restart.

## Files

- `UPDATE: packages/sdk/src/types/agent.ts:1220-1228` - add `installHint?()`, the line or page a person is told installs the missing program.
- `UPDATE: packages/sdk/src/machines/agents.ts` - add `notInstalled(program, hint)`, the one sentence, and let `installLine` take any value with an `install`.
- `UPDATE: packages/sdk/src/index.ts` - export `notInstalled`.
- `UPDATE: packages/sdk/src/agents/channel.ts` - check the open agent's program in `row`, raise or drop the `program` alert, answer `unavailable`, and re-check missing records on a timer.
- `UPDATE: packages/agent-acp/src/types.ts` - add `installHint` to `AcpOptions`.
- `UPDATE: packages/agent-acp/src/plugin.ts` - hand a record's `install` line or `page`, else its shipped row's, to the agent as `installHint`.
- `UPDATE: packages/agent-acp/src/session/opening.ts` - add `installHint` to the keys a fresh read puts on a session's options.
- `UPDATE: packages/agent-acp/src/agent.ts` - answer `missingProgram` and `installHint` from the options as the record says them now.
- `CREATE: packages/sdk/test/agents-missing-program.test.ts` - the row of a record whose program is missing, then installed.
- `UPDATE: packages/agent-acp/test/agent-acp-missing-program.test.ts` - the hint, and a machine block that does not hide a missing program.

## Steps

1. Add `installHint?(): string | undefined` to `Agent`, documented beside `missingProgram`.
2. Add `notInstalled(program, hint)` to `machines/agents.ts` with the two sentences the plan's *Answers* give.
3. In `channel.ts`, add `programOf(record)`, which asks the open agent's `missingProgram` and `installHint`.
4. Raise an `error` alert with `ref: program` and the sentence for a missing program.
5. Drop that alert when the agent finds its program.
6. Keep the missing ids in a map.
7. Answer `unavailable` from `stateOf` for an id in the map, after the `failed` and `invalid` checks.
8. Call `programOf` in `row` for each open record whose mode is on or paused.
9. Start an unref'd interval of `recheckMs`, 30 s by default, while the map holds an id.
10. Stop the interval when the map is empty.
11. On each tick, refresh the channel when any missing id's agent now finds its program.
12. In agent-acp, read `missingProgram` and `installHint` from `presetOf()`, else from the options.
13. Answer `installHint` from the record's `install` line, then its `page`, then the shipped row's.

## Validation

- `packages/sdk/test/agents-missing-program.test.ts` holds these cases:
  - A missing program reads `unavailable` with the sentence.
  - A program found later reads `ready` on the next read, and after the timer.
  - A record that is off carries no `program` alert.
- `packages/agent-acp/test/agent-acp-missing-program.test.ts` holds these cases:
  - The hint is the record's line, then its page, then none.
  - A record with a `machine` block still names its missing program.
- `node tools/test-run.mjs <file>` for each file.

## Resume

Done 2026-12-06.
The hint is one string on `AcpOptions`, `installHint`, which `optionsOfRecord` builds, rather than the record's `install` and `page` objects.
`missingOf` in `agent.ts` is the check, exported for task 02.

