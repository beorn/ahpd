---
title: A side chat carries the selection
status: todo
depends: [task-01-the-host-offers-an-empty-side-chat.md]
layer: "sdk host, server config, docs"
refs:
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1836-L1857](../../../../packages/sdk/src/host/sessionmethods.ts#L1836-L1857) - the context and the selection"
  - "[code://packages/server/src/commands/options.ts#L791-L800](../../../../packages/server/src/commands/options.ts#L791-L800) - the schema of `silentClients` and `agentOffSessions`"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/sideChat/sideChatContext.ts#L82-L111 - the reference's format
---

## Objective

Under `sideChatSelection: 'send'`, the default, a side chat's first prompt carries the selection's text under a "Selected text:" line, flagged or not.
Under `omit`, it carries no selection.

## Files

- `UPDATE: packages/sdk/src/host/sessionmethods.ts:1836-1857` - join the selection's text to the side chat's context under `send`.
- `UPDATE: packages/sdk/src/host/context.ts:465` - `sideChatSelection` on the context.
- `UPDATE: packages/sdk/src/types/host.ts:1001` - `HostOptions.sideChatSelection`, with its comment.
- `UPDATE: packages/sdk/src/host.ts:1760` - read the option, with `send` as the default.
- `UPDATE: packages/sdk/src/host/actions.ts:641-646` - read the key again on a root config change.
- `UPDATE: packages/server/src/config.ts:396` - the key and its comment.
- `UPDATE: packages/server/src/rootconfig.ts:38-46` - the key in `DAEMON_KEYS` and in `LIVE`.
- `UPDATE: packages/server/src/commands/options.ts:791-800` - the schema entry, the `--side-chat-selection` flag and its default.
- `UPDATE: packages/server/src/commands/run.ts:1566` - pass the option to the host.
- `UPDATE: docs/server/CONFIGURE.md:129` - a row for the key.
- `UPDATE: docs/sdk/HOST.md:100` - a row for the key, and the key in the lists at lines 172 and 176.
- `UPDATE: packages/sdk/test/host-chats.test.ts` - the selection cases.

## Steps

1. Read the selection from the `picked` value that the origin uses.
2. Under `send`, add a "Selected text:" line and the selection's text to the context, after any source text.
3. Under `omit`, add nothing for the selection.
4. Keep the plugins' preamble ahead of all of it, as `withPreamble` joins it today.
5. Add the key to the host options, the context, the live root config read, the server's config and the docs.

## Validation

- A side chat with a selection has the selection's text on its first prompt under `send`.
- A flagged side chat with a selection has only the preamble and the selection under `send`.
- A side chat with a selection has no selection text under `omit`.
- A side chat with an empty selection adds no "Selected text:" line.
- `node tools/test-run.mjs packages/sdk/test/host-chats.test.ts packages/server/test/server-root-config.test.ts` passes.

## Resume
