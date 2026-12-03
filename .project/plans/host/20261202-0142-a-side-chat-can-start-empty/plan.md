---
title: A side chat can start empty
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-side-chat-can-start-empty.md
  - "git://58f5c3a6167c - VS Code: an isolated side chat for the terminal's Explain"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1591-L1600](../../../../packages/sdk/src/host/sessionmethods.ts#L1591-L1600) - `createChat`: a side chat carries the source turn's text on its first prompt"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1836-L1857](../../../../packages/sdk/src/host/sessionmethods.ts#L1836-L1857) - the side chat's context, and its origin with the selection"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1880-L1897](../../../../packages/sdk/src/host/sessionmethods.ts#L1880-L1897) - the plugins' preamble joined to that context"
  - "[code://packages/sdk/src/host/handshake.ts#L575-L602](../../../../packages/sdk/src/host/handshake.ts#L575-L602) - the `vscode.*` flags of `initialize`, and `vscode.createSessionImport` gated on an agent that can"
  - "[code://packages/sdk/src/host/chatrecord.ts#L155-L175](../../../../packages/sdk/src/host/chatrecord.ts#L155-L175) - `keepChat` reads a chat's origin and interactivity from host-held maps"
  - "[code://packages/sdk/src/types/sessions.ts#L123-L170](../../../../packages/sdk/src/types/sessions.ts#L123-L170) - `StoredChat`"
  - "[code://packages/agent-claude/src/claude.ts#L517](../../../../packages/agent-claude/src/claude.ts#L517) - Claude, the one agent that starts a side chat"
  - "[code://packages/agent-claude/src/session/turns.ts#L67](../../../../packages/agent-claude/src/session/turns.ts#L67) - the context is held in memory for the first prompt"
  - "[code://packages/server/src/config.ts#L387-L396](../../../../packages/server/src/config.ts#L387-L396) - `silentClients` and `agentOffSessions`, the shape of a daemon key with named values"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostSideChatMeta.ts#L9-L24 - `vscode.sideChatWithoutContext`, on `initialize` and on `createChat`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/browser/agentHostProtocolClient.ts#L3108-L3117 - the window throws without the flag
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L2613-L2616 - the host refuses a bad flag with "Invalid createChat side-chat context metadata"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L8268-L8272 - the choice is kept with the chat
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/sideChat/sideChatContribution.ts#L42-L56 - the first prompt leaves out the source context and keeps the selection
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/sideChat/sideChatContext.ts#L82-L111 - `injectSideChatContext` puts the selection under "Selected text:"
---

## Goal

The terminal's Explain works against ahpd: a VS Code window can start a side chat that carries no text from its source chat.
A side chat's first prompt carries the person's selected text, unless the owner turns that off.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Gaps

- `initialize` advertises no `vscode.sideChatWithoutContext`, so the window throws before it asks.
- `createChat` has no way to leave the source turn's text out.
- The selection is kept on the origin and never reaches the first prompt.
- ahpd builds the side chat's context once in `createChat`, and only the agent's memory holds it. Nothing rebuilds it after a restart.

## Answers

| What | Source | Task |
| --- | --- | --- |
| `initialize` advertises `_meta['vscode.sideChatWithoutContext']: true` where an agent can start a side chat | Softov, 2026-12-01, in the brief | 01 |
| `createChat` accepts the flag on a side chat, and refuses it with `InvalidParams` when it is not a boolean or the chat is not a side chat | Softov, 2026-12-01, in the brief | 01 |
| With the flag, the first prompt carries no text from the source chat and keeps the plugins' preamble | Softov, 2026-12-01, in the brief | 01 |
| The choice is stored on the chat record, as the brief and VS Code | Softov, 2026-12-01: "store the start-empty choice on the chat record" | 01 |
| The selection's text goes on every side chat's first prompt by default, and a setting turns it off | Softov, 2026-12-01: "Configurable, send as default" | 02 |
| The setting is a daemon key `sideChatSelection` that takes `send` or `omit`, with `send` the default | (defaulted: the shape of `silentClients`) | 02 |
| The flag is advertised only while a loaded agent has `chats.sideChat` | (defaulted: as `vscode.createSessionImport` is gated) | 01 |
| The refusal text is "Invalid createChat side-chat context metadata" | (defaulted: VS Code's words) | 01 |
| The selection goes under a "Selected text:" line, as VS Code's `injectSideChatContext` | (defaulted: the reference's format) | 02 |
| The stored choice is kept in a host-held map that `keepChat` reads, as the origin is | (defaulted: the path the origin takes into the record) | 01 |

## Proposed architecture

- **Data flow** - the window's `createChat` flag decides whether the source turn's text joins the context; the key decides whether the selection does.
- **State flow** - the choice goes into `StoredChat` through `keepChat`.
- **Layer responsibilities** - sdk: `handshake.ts`, `sessionmethods.ts`, `chatrecord.ts` · server: the key · docs: `CONFIGURE.md`, `HOST.md`.
- **Source-of-truth files** - [`code://packages/sdk/src/host/sessionmethods.ts`](../../../../packages/sdk/src/host/sessionmethods.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-host-offers-an-empty-side-chat](task-01-the-host-offers-an-empty-side-chat.md) | done | - |
| [02 - a-side-chat-carries-the-selection](task-02-a-side-chat-carries-the-selection.md) | done | 01 |

## Risks and tradeoffs

- The stored choice has no reader in ahpd yet. - It waits for a rebuild of the context after a restart.
- Sending the selection changes the first prompt of every side chat, flagged or not. - The key turns it off.
- Several plans of this round add keys to the `initialize` `_meta` block in `handshake.ts`. - Each adds one line; a merge keeps all of them.

## Resume state

- **Done so far:** task-01 - the `initialize` flag, the `createChat` flag and its two refusals, the empty context, and `withoutSourceContext` on the record.
- **Done so far:** task-02 - the selection on the side chat's first prompt under `send`, and the `sideChatSelection` key on host, server and docs.
- **Next action:** none - every task is done, and the plan waits for the reviewer.
- **Open questions:** none.
- **Watch out for:** the window seeds an empty selection for Explain, so the selection key does not change Explain.

## Final verification checklist

- [ ] A VS Code window at `9f04a0193e28` or later opens the terminal's Explain against ahpd without the "can't create a side chat" error.
- [ ] A flagged side chat's first prompt holds no text of the source turn.
- [ ] A side chat's first prompt holds the selection under `send`, and not under `omit`.
- [ ] The sdk and server suites pass, and `check-windows` passes.
