---
title: The host offers an empty side chat
status: done
depends: []
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/handshake.ts#L575-L602](../../../../packages/sdk/src/host/handshake.ts#L575-L602) - the `initialize` flags"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1765-L1857](../../../../packages/sdk/src/host/sessionmethods.ts#L1765-L1857) - the `source` branch of `createChat`"
  - "[code://packages/sdk/src/host/chatrecord.ts#L155-L175](../../../../packages/sdk/src/host/chatrecord.ts#L155-L175) - `keepChat`"
---

## Objective

`initialize` advertises `vscode.sideChatWithoutContext` while a loaded agent can start a side chat.
`createChat` takes the flag on a side chat, leaves the source turn's text out of the first prompt, and stores the choice with the chat.

## Files

- `UPDATE: packages/sdk/src/host/handshake.ts:598-602` - the flag, gated on an agent with `chats.sideChat`.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts:1765-1857` - read and check `params._meta['vscode.sideChatWithoutContext']`, and drop the source text when it is `true`.
- `UPDATE: packages/sdk/src/types/sessions.ts:123-170` - `StoredChat.withoutSourceContext`, set only when `true`.
- `UPDATE: packages/sdk/src/host/chatrecord.ts:155-175` - `keepChat` writes the choice from a host-held map, as it writes the origin.
- `UPDATE: packages/sdk/src/host/context.ts:292` - the host-held map of chats made without source context, beside `madeFrom`.
- `UPDATE: packages/sdk/test/host-chats.test.ts` - the flag cases; find the side chat cases with `rg -n "sideChat" packages/sdk/test/host-chats.test.ts`.
- `UPDATE: packages/sdk/test/session-import.test.ts` - the advertised flag, beside `vscode.createSessionImport`.

## Steps

1. Add `'vscode.sideChatWithoutContext': true` to `initialize` `_meta` when some loaded agent has `chats.sideChat === true`.
2. In `createChat`, read the flag from `params._meta` before you read the source.
3. Refuse a flag that is present and not a boolean with `INVALID_PARAMS` and "Invalid createChat side-chat context metadata".
4. Refuse a present flag on a chat whose `source.kind` is not `sideChat` with the same error.
5. With the flag `true`, set the side chat's context to no source text, and keep the plugins' preamble.
6. Keep the origin with the source chat, the turn and the selection, as today.
7. Put the chat in the host-held map, and have `keepChat` write `withoutSourceContext: true` into its record.
8. Check that a restart reads the record back with the field.

## Validation

- `initialize` carries the flag with Claude loaded, and not with an agent that has no `chats.sideChat`.
- A flagged side chat's first prompt has no source turn text, and has a plugin's preamble.
- A string flag, and a flag on a chat with no source, each get `InvalidParams`.
- The chat's record holds `withoutSourceContext: true` after a reload.
- `node tools/test-run.mjs packages/sdk/test/host-chats.test.ts packages/sdk/test/session-import.test.ts` passes.

## Resume
