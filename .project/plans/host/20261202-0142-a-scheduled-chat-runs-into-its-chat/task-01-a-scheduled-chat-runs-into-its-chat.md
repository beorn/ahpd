---
title: A scheduled chat runs into its chat
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/automations/targets.ts#L16-L24](../../../../packages/sdk/src/automations/targets.ts#L16-L24) - `targetOf`"
  - "[code://packages/sdk/src/host/handshake.ts#L627-L632](../../../../packages/sdk/src/host/handshake.ts#L627-L632) - the automation flags"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostAutomationsMeta.ts#L84-L120 - the flag and the marker
---

## Objective

`initialize` advertises scheduled chats into an existing chat, and a definition marked so runs into that chat.

## Files

- `CREATE: packages/sdk/src/vscode/scheduledchat.ts` - VS Code's keys, `scheduledChatOf(definition)` and `withOneTimeRun(meta, run)`.
- `UPDATE: packages/sdk/src/automations/targets.ts:16-24` - a marker with a `conversation` answers `{ kind: 'chat', session, chat }`.
- `UPDATE: packages/sdk/src/host/handshake.ts:627-632` - add `vscode.scheduledChatExistingConversation: true` where automations are on.
- `UPDATE: packages/sdk/test/` - the automation targets suite; find it with `rg -ln "targetOf" packages/sdk/test`.

## Steps

1. Port `getAgentHostScheduledChat`: `true` is a marker with no conversation, and a bad shape is `null`.
2. In `targetOf`, read the marker first; a conversation becomes the `chat` target.
3. Leave a marker with no conversation, or a bad one, to the definition's own target.
4. Advertise the flag beside the four automation flags.

## Validation

- A one-time definition marked with a conversation runs a turn in that chat.
- A marked definition with no conversation runs as its target says.
- `initialize` carries the flag only where automations are on.

## Resume

Done in `packages/sdk/src/vscode/scheduledchat.ts`, `packages/sdk/src/automations/targets.ts` and `packages/sdk/src/host/handshake.ts`, with tests in `packages/sdk/test/automations.test.ts`.
The marker reads before `target`, and a marker with no conversation or a bad shape leaves the definition to its target.
The flag rides in the automation block of `initialize` `_meta`.
`pnpm exec tsc -p tsconfig.json --noEmit` passed, and `node tools/test-run.mjs packages/sdk/test/automations.test.ts` passed.

