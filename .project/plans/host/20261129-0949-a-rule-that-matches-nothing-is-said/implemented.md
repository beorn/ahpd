---
title: A rule that matches nothing is said - implemented
date: 2026-11-29
refs:
  - "[code://packages/sdk/src/access/permissionrules.ts](../../../../packages/sdk/src/access/permissionrules.ts)"
  - "[code://packages/sdk/src/host/spawn.ts](../../../../packages/sdk/src/host/spawn.ts)"
---

A permission rule that can match no tool is now logged once, by name, as the host reads the rules for a question. An unparseable rule and a bare name with a wildcard are said with the form that works, and an MCP glob names `Mcp(<server>)` and `Mcp(<server>/<tool>)`. No permission answer changes.

## What was built

- [`code://packages/sdk/src/access/permissionrules.ts`](../../../../packages/sdk/src/access/permissionrules.ts) - `permissionRuleProblem(rule)` answers why a rule can match nothing, or nothing for a rule the matcher reads.
- [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - `createSpawn` keeps the rule texts already said, and `rulesSaid` warns once per new rule text before the rules judge a question.

## Verified

- `permission-rule-problem.test.ts` passes 4 cases: the unparseable `Shell(x`, `mcp__board__*`, `Read*`, the rules the matcher reads, and two questions on the same rules with one warning.
- Every new case fails on the old code: the host case logs no line, and the function cases fail because `permissionRuleProblem` did not exist.
- The sdk suite passes 5493 cases, with 6 skipped.
- `pnpm typecheck` passes.

## Departures from the plan

- `permissionRuleProblem` sits before `parseRule`'s doc comment, so `parseRule` keeps it. Beorn's diff put the function between the comment and `parseRule`.
- The test drives a host with two questions, where beorn's test checked the function alone, because the plan asks for one warning per rule.

## Left for later

- `check-windows` runs in CI, which this branch has not reached.
