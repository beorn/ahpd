---
title: A Claude steer reaches its turn - implemented
date: 2026-12-03
refs:
  - git://c9c72f72ee8bd255db852fa2c8cfa80e6f9b811d
  - "[code://packages/agent-claude/src/session/query.ts](../../../../packages/agent-claude/src/session/query.ts)"
  - "[code://packages/agent-claude/test/agent-claude-late-steer.test.ts](../../../../packages/agent-claude/test/agent-claude-late-steer.test.ts)"
---

A steer sent to a running Claude turn now reaches that turn at once.
Before, it waited until the turn ended, and a second steer could fail the turn.
Both are fixed in `query.ts`.

## What was built

- [`code://packages/agent-claude/src/session/query.ts`](../../../../packages/agent-claude/src/session/query.ts) - a `result` that names no prompt ends no turn, when the CLI has named prompts before and the command's own frame named none. A failed turn's result still ends it.
- The same file - an `error_during_execution` result with `aborted_streaming`, while a steer of that turn is with the CLI, ends nothing and shows nothing. Any other error still fails the turn.
- [`code://packages/agent-claude/test/agent-claude-late-steer.test.ts`](../../../../packages/agent-claude/test/agent-claude-late-steer.test.ts) - six new cases.
- `packages/agent-claude/test/fixtures/claude-steer-*-2-1-325.jsonl` - four captures made on CLI 2.1.325.

## Verified

- `agent-claude`: 80 files, 786 tests pass.
- `packages/sdk`: 332 files, 5911 tests pass, 7 skipped.
- `tsc` is clean.
- The two fix cases fail with each fix put back.

## Departures from the plan

- No bisect of `v0.15.0..origin/main` was run, since no case failed on the steer path itself.
- The cause was not the host's handoff or the decline. It was a result that named no prompt, from a background task's notification.

## Left for later

- Nothing the plan named was left out.
