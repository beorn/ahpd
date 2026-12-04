---
title: A session tool at its limit asks the person - implemented
date: 2026-12-02
refs:
  - git://241561383569edb2c5402dd06d1179ec04473424
  - "[code://packages/sdk/src/host/tooling.ts](../../../../packages/sdk/src/host/tooling.ts)"
  - "[code://packages/sdk/src/host/asking.ts](../../../../packages/sdk/src/host/asking.ts)"
  - "[code://packages/sdk/src/tools/session.ts](../../../../packages/sdk/src/tools/session.ts)"
---

A session tool that reaches its orchestration limit now asks the person in the calling chat, as VS Code's host does.
Before, the agent got a refusal at once.
Every session tool also loads on demand.

## What was built

- [`code://packages/sdk/src/host/tooling.ts`](../../../../packages/sdk/src/host/tooling.ts) - a call reserves its place in the count before it acts, and gives it back on every end, a thrown one included.
- The same file asks the question for a full count, with VS Code's titles and words. Its answers are Allow N More, Allow for This Session and Don't Allow.
- Calls at the same full count share one question and one answer.
- An allowed call's result carries the `userAllowedMore` sentence. Don't Allow, or a cancel, refuses the call in VS Code's words.
- A call with no running turn, or under auto-reply or autopilot, is refused with no question. Turning the limits off lets every waiting call go ahead.
- [`code://packages/sdk/src/host/asking.ts`](../../../../packages/sdk/src/host/asking.ts) - the host question the gate raises.
- [`code://packages/sdk/src/tools/session.ts`](../../../../packages/sdk/src/tools/session.ts) - `deferLoading: true` on every session tool.
- [`code://docs/sdk/TOOLS.md`](../../../../docs/sdk/TOOLS.md) - describes the question.

## Verified

- Typecheck and the boundary check pass.
- The sdk, server, agent-claude, agent-pi, agent-cofold and agent-acp suites pass.
- [`code://packages/sdk/test/orchestration-ask.test.ts`](../../../../packages/sdk/test/orchestration-ask.test.ts) and [`code://packages/sdk/test/sessiontools.test.ts`](../../../../packages/sdk/test/sessiontools.test.ts) cover the question, the racing calls, the given-back place and the `deferLoading` flag on each tool.

## Departures from the plan

- A call with no running turn is refused at once, not made to wait. This keeps the refusal reachable.
- The question's title, message, `userAllowedMore` sentence and refusal after Don't Allow are VS Code's words, read from `orchestrationLimitGate.ts` and `sessionServerTools.ts`. The first build used its own.
