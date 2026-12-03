---
title: A repair turn names its activity
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/wakes.ts#L114-L119](../../../../packages/sdk/src/host/wakes.ts#L114-L119) - the repair turn's message"
  - "[code://packages/sdk/src/host/catalogue.ts#L635-L665](../../../../packages/sdk/src/host/catalogue.ts#L635-L665) - the session's activity"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/systemTurnActivity.ts#L31-L63 - the labels to port
---

## Objective

While an Agent Merge repair turn runs, the session summary's `activity` names it in VS Code's words, unless the agent reports its own.

## Files

- `CREATE: packages/sdk/src/host/systemturnactivity.ts` - VS Code's labels for each repair and for several.
- `UPDATE: packages/sdk/src/host/wakes.ts:114-119` - the repair message carries `_meta['vscode.chat.agentMerge']` with its repairs.
- `UPDATE: packages/sdk/src/host/catalogue.ts:635-665` - a running marked turn with no activity of its own takes the label.
- `UPDATE: packages/sdk/test/` - the catalogue suite; find it with `rg -ln "aggregateChatSummaries|activity" packages/sdk/test`.

## Steps

1. Port VS Code's labels from `systemTurnActivity.ts`, one per repair and one for several repairs.
2. Mark the repair turn's message with the repairs it asks for.
3. Derive the label where `catalogue.ts` builds the summary, from the driving chat's running turn.
4. Use the agent's own activity where it reports one.

## Validation

- A CI repair turn's session reads "Agent Merge: Fixing CI..." while it runs, and nothing after.
- A turn with two repairs reads "Agent Merge: Fixing Pull Request...".
- An agent's own activity wins.

## Resume

Built. `systemturnactivity.ts` holds VS Code's labels and the `vscode.chat.agentMerge` `_meta` key. `wakes.ts` takes an optional `meta` on `beginWakeTurn`, and `agentmerge.ts` marks its repair message with the actions. `catalogue.ts` derives the session summary's activity from the driving chat's running marked turn, unless the agent reports its own. Tests in `host-catalogue.test.ts` cover one repair, several repairs, the agent's own activity, and nothing after the turn.