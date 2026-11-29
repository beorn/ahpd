---
title: A permission rule that matches nothing is said
created: 2026-11-29
refs:
  - git://bae7f6087 - the ahpd main the facts were checked at
  - git://86d8dd111 - beorn's fork: `permissionRuleProblem`, and one warning per rule as the host reads the rules
  - "[code://packages/sdk/src/access/permissionrules.ts#L88](../../packages/sdk/src/access/permissionrules.ts#L88) - `matchesPermissionRule`, which answers a rule it cannot read with a plain no"
  - "[code://packages/sdk/src/access/permissionrules.ts#L183](../../packages/sdk/src/access/permissionrules.ts#L183) - `parseRule`"
  - "[code://packages/sdk/src/host/spawn.ts#L650](../../packages/sdk/src/host/spawn.ts#L650) - where the host reads the rules for a question"
  - https://github.com/microsoft/vscode/blob/6d819674258f/src/vs/platform/agentHost/common/permissionRules.ts - VS Code's matcher, which ahpd's follows and which says nothing of such a rule
---

# A permission rule that matches nothing is said

A permission rule that can match no tool, such as `mcp__board__*`, allows nothing and says nothing.
A person who writes one finds out only that every call still asks.
The host says such a rule once, by name, and gives the form that works.

## What others do

- beorn's fork, `86d8dd111`: `permissionRuleProblem(rule)` names a rule that does not parse, and a bare tool name with a wildcard. For an MCP tool glob it names `Mcp(<server>)` and `Mcp(<server>/<tool>)`. The host logs each such rule once as it reads the rules.
- VS Code at `6d819674258f`: the matcher answers such a rule with a plain no, and logs nothing.

## What ahpd has today

- ahpd's matcher follows VS Code's, so a wildcard counts only inside a specifier.
- `parseRule` is private to `permissionrules.ts`, and nothing reports a rule it cannot read.
- `spawn.ts:650` reads the session's, the person's and the host's rules for each question, with no check.

## Who writes

- `packages/sdk/src/host/spawn.ts`: the sleep plan does not touch it. No open plan does.

## The change

- A function in `permissionrules.ts` names why a rule can match nothing, in beorn's words.
- The host logs each such rule once, where it reads the rules, and changes no answer.
