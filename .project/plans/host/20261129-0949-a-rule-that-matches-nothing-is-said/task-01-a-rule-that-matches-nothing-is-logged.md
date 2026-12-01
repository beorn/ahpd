---
title: A rule that matches nothing is logged
status: implemented
depends: []
layer: "sdk"
refs:
  - git://86d8dd111 - beorn's fork: the function, the host's once-per-rule log, and the test
  - "[code://packages/sdk/src/access/permissionrules.ts#L183](../../../../packages/sdk/src/access/permissionrules.ts#L183) - `parseRule`"
  - "[code://packages/sdk/src/host/spawn.ts#L650](../../../../packages/sdk/src/host/spawn.ts#L650) - the rules a question is judged by"
---

## Objective

`permissionRuleProblem(rule)` names why a rule can match nothing, and the host logs each such rule once as it reads the rules for a question.

## Files

- `UPDATE: packages/sdk/src/access/permissionrules.ts:183` - `permissionRuleProblem`, beside `parseRule`, in beorn's words.
- `UPDATE: packages/sdk/src/host/spawn.ts:650` - the rules pass through a once-per-rule check before they judge the question.
- `CREATE: packages/sdk/test/permission-rule-problem.test.ts` - the function's answers, and one warning per rule.
- `UPDATE: docs/updates/v0_16.md` - one line in the newest section, under Sessions or Agent tools.

## Steps

1. Read `git show 86d8dd111` in `/github/ahpd` with the `beorn` remote, and copy its shape.
2. Add `permissionRuleProblem`, which answers a rule that does not parse and a bare name with a wildcard.
3. Name `Mcp(<server>)` and `Mcp(<server>/<tool>)` for a bare `mcp__<server>__` glob.
4. Keep a set of rules already said in `createSpawn`, and warn once per new rule text.
5. Write the test from beorn's cases.
6. Add the notes line.

## Validation

- `permission-rule-problem.test.ts`: the function names `mcp__board__*`, `Shell(x` and `Read*`, and answers nothing for `Mcp(board)` and `Shell(npm run *)`.
- `permission-rule-problem.test.ts`: two questions on the same rules log one line.
- The sdk suite passes through the test queue.

## Resume

- **Done so far:** every step, 1 to 6, and their tests.
  - `permissionRuleProblem(rule)` is in `packages/sdk/src/access/permissionrules.ts`, beside `parseRule`. It answers the unparseable rule, the bare name with a wildcard, and the `mcp__<server>__` glob with `Mcp(<server>)` and `Mcp(<server>/<tool>)`.
  - `createSpawn` keeps `saidRules`, a set of rule texts already said, and `rulesSaid` warns once for each new rule through `ctx.log.warn`. It wraps the rules read for a question in `toolReady`, so no answer changes.
  - `permission-rule-problem.test.ts` has four cases. They cover the unparseable rule, the bare wildcard, the rules the matcher reads, and two questions on one session with one line.
  - `docs/updates/v0_16.md` has one line under Agent tools in the rc.2 section.
- **Next action:** none; the task waits on review.
- **Files:** `packages/sdk/src/access/permissionrules.ts`, `packages/sdk/src/host/spawn.ts`, `packages/sdk/test/permission-rule-problem.test.ts`, `docs/updates/v0_16.md`.
- **Open questions:** none.
- **Departures:** `permissionRuleProblem` sits before `parseRule`'s doc comment, so `parseRule` keeps it. Beorn's diff put the function between the comment and `parseRule`. The test also drives the host with two questions, which beorn's test did not.
- **Watch out for:** the set is in `createSpawn`, so a rule is said once for the life of the daemon, not once per session.
