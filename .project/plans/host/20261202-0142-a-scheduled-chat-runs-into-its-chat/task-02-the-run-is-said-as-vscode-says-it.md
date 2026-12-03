---
title: The run is said as VS Code says it
status: done
depends:
  - task-01-a-scheduled-chat-runs-into-its-chat.md
layer: "sdk"
refs:
  - "[code://packages/sdk/src/automations/onetime.ts#L30-L39](../../../../packages/sdk/src/automations/onetime.ts#L30-L39) - the run kept on the definition"
  - "[code://packages/sdk/src/automations/automations.ts#L645](../../../../packages/sdk/src/automations/automations.ts#L645) - `entry`"
  - "[code://packages/sdk/src/automations/automations.ts#L979](../../../../packages/sdk/src/automations/automations.ts#L979) - the run's origin"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostAutomationsMeta.ts#L121-L161 - `vscode.oneTimeRun` and `purpose`
---

## Objective

An automation's entry carries `_meta['vscode.oneTimeRun']` once its one-time run exists, and a scheduled chat's run has `purpose: 'scheduledChat'` on its origin.

## Files

- `UPDATE: packages/sdk/src/automations/automations.ts:645` - `entry` adds `vscode.oneTimeRun` from `_meta.ahpd.oneTimeRun`.
- `UPDATE: packages/sdk/src/automations/automations.ts:979` - the origin adds `purpose` for a marked definition.
- `UPDATE: packages/sdk/src/types/sessions.ts:63` - `purpose?: 'scheduledChat'` on the automation origin.
- `UPDATE: packages/sdk/test/` - the one-time suite; find it with `rg -ln "oneTimeRun" packages/sdk/test`.

## Steps

1. Keep `_meta.ahpd.oneTimeRun` on the definition as the record.
2. In `entry`, add `vscode.oneTimeRun` with the same run, keeping the entry's other `_meta` keys.
3. Add `purpose: 'scheduledChat'` to the origin of a run whose definition carries the marker.

## Validation

- A consumed one-time automation's entry carries both keys with one run.
- A scheduled chat's session origin carries `purpose`, and another run's origin does not.
- A reload reads the same entry back from the file.

## Resume

Done in `packages/sdk/src/automations/automations.ts`, `packages/sdk/src/host/automations.ts`, `packages/sdk/src/types/automations.ts`, `packages/sdk/src/types/sessions.ts` and `packages/sdk/src/sessions/sessions.ts`, with tests in `packages/sdk/test/automations.test.ts` and `packages/server/test/scheduled-one-time.test.ts`.
The store keeps `_meta.ahpd.oneTimeRun` on the definition, and `entry` publishes the same run as `_meta['vscode.oneTimeRun']` beside `ahpd.owner`.
The session origin carries `purpose: 'scheduledChat'` through the new-session, pinned and chat-target paths, and the file store reads it back.
`pnpm exec tsc -p tsconfig.json --noEmit` passed, and both test files passed.

