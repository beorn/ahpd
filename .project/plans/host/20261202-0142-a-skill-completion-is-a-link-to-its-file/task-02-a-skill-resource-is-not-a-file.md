---
title: A skill resource is not a file
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/host/attachments.ts#L100-L106](../../../../packages/sdk/src/host/attachments.ts#L100-L106) - `isRewritableAttachment`"
  - "[code://packages/sdk/src/host/attachments.ts#L118-L127](../../../../packages/sdk/src/host/attachments.ts#L118-L127) - `filesOf`"
  - "[code://packages/sdk/src/resources/attachments.ts#L126-L143](../../../../packages/sdk/src/resources/attachments.ts#L126-L143) - `partsOf` and its reference block"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/claude/claudePromptResolver.ts#L56 - the skip to copy
---

## Objective

A `resource` attachment with `displayKind: 'skill'` is kept on the message as sent, and nothing reads it as a file.

## Files

- `UPDATE: packages/sdk/src/host/attachments.ts:100-106` - a skill resource is not rewritable.
- `UPDATE: packages/sdk/src/host/attachments.ts:118-127` - `filesOf` leaves a skill resource out.
- `UPDATE: packages/sdk/src/resources/attachments.ts:126-143` - `partsOf` drops a skill resource, with no part and no reference line.
- `UPDATE: packages/sdk/test/` - the attachments suites; find them with `rg -ln "partsOf|filesOf" packages/sdk/test`.

## Steps

1. Add `displayKind === 'skill'` to the cases `isRewritableAttachment` answers false.
2. Return nothing for a skill resource in `filesOf`.
3. Skip a skill resource in `partsOf` before `partOf` runs, so `referenceFor` never names it.

## Validation

- A message with a skill resource writes no copy and keeps the attachment as sent.
- `partsOf` answers only the text for a message whose one attachment is a skill resource.
- `filesOf` answers no file for it.

## Resume

Done: `isRewritableAttachment` answers false for a skill resource, and `written` leaves one as sent so a message that carries another attachment still copies nothing. `filesOf` returns no file for it, and `partsOf` skips it before `partOf` runs, so it gets no part and no reference line. Tests in `attachments.test.ts` and `host-attachments.test.ts`.
