---
title: A side chat can start empty - implemented
date: 2026-12-02
refs:
  - git://27cf845825f8935f6318c34ec8f075d26ef16d92
  - "[code://packages/sdk/src/host/sessionmethods.ts](../../../../packages/sdk/src/host/sessionmethods.ts)"
  - "[code://packages/sdk/src/host/chatrecord.ts](../../../../packages/sdk/src/host/chatrecord.ts)"
---

A VS Code window can now open a side chat with no text from the source chat, and the host says so in its handshake.
A side chat's selection goes in its first prompt, and a daemon key turns that off.

## What was built

- [`code://packages/sdk/src/host/sessionmethods.ts`](../../../../packages/sdk/src/host/sessionmethods.ts) - `createChat` takes `_meta['vscode.sideChatWithoutContext']` on a side chat. A non-boolean value, or the flag on a chat that is not a side chat, is refused.
- A flagged side chat carries VS Code's preamble and no source text.
- [`code://packages/sdk/src/host/chatrecord.ts`](../../../../packages/sdk/src/host/chatrecord.ts) - the choice is kept on the chat's record and read back after a restart.
- [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts) - the host advertises the capability where an agent takes side chats.
- A side chat's selection goes in its first prompt under `Selected text:`, before the source, as VS Code's `injectSideChatContext` orders them.
- [`code://packages/server/src/config.ts`](../../../../packages/server/src/config.ts) - the daemon key `sideChatSelection`, `send` by default or `omit`, applies live.
- [`code://docs/sdk/HOST.md`](../../../../docs/sdk/HOST.md) and [`code://docs/server/CONFIGURE.md`](../../../../docs/server/CONFIGURE.md) - describe the flag and the key.

## Verified

- Typecheck, the boundary check, and the sdk and server suites pass.
- [`code://packages/sdk/test/host-chats.test.ts`](../../../../packages/sdk/test/host-chats.test.ts) covers the flag, its refusals and the selection order.
- [`code://packages/server/test/server-root-config.test.ts`](../../../../packages/server/test/server-root-config.test.ts) covers the key.
- The checks against a VS Code window stay open in the plan's final checklist.

## Departures from the plan

- The selection comes before the source turn's text, as VS Code orders them. The first build put it after. A case now pins the order.
