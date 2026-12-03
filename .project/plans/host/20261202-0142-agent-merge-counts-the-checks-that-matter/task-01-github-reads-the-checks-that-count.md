---
title: GitHub reads the checks that count
status: done
depends: []
layer: "sdk, server"
refs:
  - "[code://packages/sdk/src/repo/github.ts#L475-L525](../../../../packages/sdk/src/repo/github.ts#L475-L525) - `checksIn`"
  - "[code://packages/sdk/src/types/github.ts#L146-L161](../../../../packages/sdk/src/types/github.ts#L146-L161) - the check types"
  - "[code://packages/server/src/commands/run.ts#L1416](../../../../packages/server/src/commands/run.ts#L1416) - the port made by the daemon"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/github/common/pullRequestQueryService.ts#L465-L512 - protection and rulesets
---

## Objective

`checksIn` answers every check on the head and the contexts the base requires.
It also answers the jobs each required check waits for, and the check suites expected to report.

## Files

- `UPDATE: packages/sdk/src/types/github.ts:146-161` - `requiredContexts`, the `needs` of a required check, and `expectedSuites` with whether they were read.
- `UPDATE: packages/sdk/src/repo/github.ts:83` - `githubPullRequests({ parseYaml? })`.
- `UPDATE: packages/sdk/src/repo/github.ts:475-525` - the new reads.
- `UPDATE: packages/server/src/commands/run.ts:1416` - hand in `parseYaml` from `@cofold/yaml`.
- `UPDATE: packages/sdk/test/` - the GitHub port suite; find it with `rg -ln "checksIn|check-runs" packages/sdk/test`.

## Steps

1. Read the required contexts from `branches/<base>`, as `protection.required_status_checks`.
2. Add the contexts the rulesets of `rules/branches/<base>` require.
3. Read every page of check runs, not only the first 100.
4. Read `commits/<sha>/check-suites`, and say whether GitHub refused it.
5. For each required check a workflow reports, read the workflow file and list the jobs in its `needs:`.
6. Without `parseYaml`, list no `needs:`, as before.
7. Keep the case of the branch name in the cache key.

## Validation

- A base with protection read through `branches/<base>` gives its contexts.
- A ruleset's context joins them.
- A 250-run head answers 250 checks.
- A workflow whose `gate` needs `build` and `test` lists both behind `gate`.
- A refused check-suites read says so.

## Resume

- The workflow jobs of a run are kept per head and run, so a poll that finds a required check still pending rereads neither the run nor its file.

