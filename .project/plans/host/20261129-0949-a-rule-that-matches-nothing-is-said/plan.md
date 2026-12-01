---
title: A rule that matches nothing is said
domain: host
status: planned
priority: low
created: 2026-11-29
revalidated: 2026-11-29
refs:
  - git://db7da5e35 - the last commit that holds the brief `a-permission-rule-that-matches-nothing-is-said.md`
  - git://86d8dd111 - beorn's fork: `permissionRuleProblem`, and one warning per rule as the host reads the rules
  - "[code://packages/sdk/src/access/permissionrules.ts#L88](../../../../packages/sdk/src/access/permissionrules.ts#L88) - `matchesPermissionRule`, which answers a rule it cannot read with a plain no"
  - "[code://packages/sdk/src/access/permissionrules.ts#L183](../../../../packages/sdk/src/access/permissionrules.ts#L183) - `parseRule`, private to the file"
  - "[code://packages/sdk/src/host/spawn.ts#L650](../../../../packages/sdk/src/host/spawn.ts#L650) - where the host reads the rules for a question"
  - https://github.com/microsoft/vscode/blob/6d819674258f/src/vs/platform/agentHost/common/permissionRules.ts - VS Code's matcher, which ahpd's follows and which says nothing of such a rule
---

## Goal

A permission rule that can match no tool, such as `mcp__board__*`, is said once in the log, with why and the form that works.
No answer changes: the rule still matches nothing.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at ahpd `db7da5e35` and beorn's fork `e26825d9d`.

### Gaps

- `parseRule` is private, and nothing reports a rule that it cannot read.
- A bare tool name with a wildcard is compared with a tool's whole name, so it matches no tool. Only a specifier reads a wildcard.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The host logs each such rule once, by name, and changes no answer | Softov, 2026-11-29: "Log it once, as beorn" | 01 |
| A rule that does not parse and a bare name with a wildcard are said; an MCP tool glob names `Mcp(<server>)` and `Mcp(<server>/<tool>)` | git://86d8dd111 | 01 |
| The warning is `ctx.log.warn`, once per rule text for the life of the daemon | git://86d8dd111 | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-rule-that-matches-nothing-is-logged](task-01-a-rule-that-matches-nothing-is-logged.md) | implemented | - |

## Risks and tradeoffs

- A rule file with many such rules writes many lines once. - Each rule is said once, not per question.

## Resume state

- **Done so far:** task 01, every step, and its tests. The task is `implemented`.
- **Next action:** review and merge; no task is open.
- **Open questions:** none.
- **Watch out for:** the matcher is VS Code's; do not change what a rule matches.

## Final verification checklist

- [ ] `mcp__board__*` in a rule is said once, with the `Mcp(board)` form.
- [ ] A rule that does not parse is said once.
- [ ] No permission answer changes.
- [ ] The sdk suite passes, and `check-windows` passes.
