---
title: Every ACP call has a bound - implemented
date: 2026-11-30
refs:
  - git://a76b10f86598496e50239879dc67295b093f8c46
  - "[code://packages/agent-acp/src/session/quiet.ts](../../../../packages/agent-acp/src/session/quiet.ts)"
  - "[code://packages/agent-acp/src/session/turn.ts](../../../../packages/agent-acp/src/session/turn.ts)"
  - "[code://packages/agent-acp/src/session/handlers.ts](../../../../packages/agent-acp/src/session/handlers.ts)"
  - "[code://packages/agent-acp/src/catalog.ts](../../../../packages/agent-acp/src/catalog.ts)"
---

Every call the ACP bridge makes to its server now has a bound. A file, terminal or client tool call that the host answers does not count as the server's silence. A turn can have a total limit, `turnLimitMs`, off by default. A permission the server withdraws, or that expires, leaves the chat as `skipped` rather than `denied` by host policy. A folder's listing rows are dropped when their window passes. A blank tool title falls back to the tool's name and then the call's id.

## What was built

- [`code://packages/agent-acp/src/session/context.ts`](../../../../packages/agent-acp/src/session/context.ts) and [`code://packages/agent-acp/src/session.ts`](../../../../packages/agent-acp/src/session.ts) - `answering`, a count of the server's requests the host is answering.
- [`code://packages/agent-acp/src/session/handlers.ts`](../../../../packages/agent-acp/src/session/handlers.ts) - the file, terminal and client tool handlers raise `answering`, and the permission abort now cancels the call as `skipped` with no `_meta` source. `confirm` wraps an `answer` that takes the cancelled reason.
- [`code://packages/agent-acp/src/session/clientcalls.ts`](../../../../packages/agent-acp/src/session/clientcalls.ts) - `ranByClient` raises `answering` while a client runs a call.
- [`code://packages/agent-acp/src/session/quiet.ts`](../../../../packages/agent-acp/src/session/quiet.ts) - `quietly` bounds one call by name, and `seconds` is exported for the limit's sentence.
- [`code://packages/agent-acp/src/session/opening.ts`](../../../../packages/agent-acp/src/session/opening.ts), [`code://packages/agent-acp/src/session/config.ts`](../../../../packages/agent-acp/src/session/config.ts) and [`code://packages/agent-acp/src/catalog.ts`](../../../../packages/agent-acp/src/catalog.ts) - `authenticate`, the `set*` calls, and the catalogue's `initialize`, `session/load` and `session/list` take `openingQuietMs`.
- [`code://packages/agent-acp/src/session/turn.ts`](../../../../packages/agent-acp/src/session/turn.ts) - `promptLook` fails a turn past `turnLimitMs`, counted from the prompt.
- [`code://packages/agent-acp/src/types.ts`](../../../../packages/agent-acp/src/types.ts), [`code://packages/agent-acp/src/plugin.ts`](../../../../packages/agent-acp/src/plugin.ts) and [`code://packages/agent-acp/README.md`](../../../../packages/agent-acp/README.md) - the `turnLimitMs` option, read live, in the record schema and in the options table.
- [`code://packages/agent-acp/src/catalog.ts`](../../../../packages/agent-acp/src/catalog.ts) - `sharedRead` takes a `drop` told when the rows' window passes, `rowsInFolder` drops the folder's entry, and `keptFolder` reads that back for the case.
- [`code://packages/agent-acp/src/mapping.ts`](../../../../packages/agent-acp/src/mapping.ts) - a blank title falls back to the update's `name`, then the call's id.
- [`code://packages/agent-acp/test/fixtures/acp-server.mjs`](../../../../packages/agent-acp/test/fixtures/acp-server.mjs) - the `sleepy` terminal that outlives a short bound, and the `chatty` server that writes every second until a cancel.
- [`code://docs/updates/v0_16.md`](../../../../docs/updates/v0_16.md) - the four bullets under 0.16.0's ACP section.

## Verified

- `agent-acp-quiet.test.ts` passes, 20 cases, including the long terminal call, the turn limit, the stop with no limit, and every bounded opening call.
- `agent-acp-owed.test.ts` passes, 6 cases. Both the expiring and the withdrawn permission say `skipped`, and the timed-out call reads back from a fresh snapshot as cancelled with `skipped`.
- `agent-acp-catalog.test.ts` passes, 133 cases, including the folder's rows dropped after `findFreshMs`.
- `agent-acp-tool-title.test.ts` passes, 7 cases, including a blank title named by its tool and by its id.
- `agent-acp-options.test.ts` passes, 6 cases, and `engine.test.ts` passes, 4 cases, each with `turnLimitMs` in its field list.
- `pnpm typecheck` passes under the typecheck lock.

## Departures from the plan

- Task 02 - the holds in `opening.ts` and `config.ts` also read `ctx.answering`, not only a person's permission or question. The server is waiting on the host there too.
- Task 03 - the record schema is `RECORD_FIELDS` in `plugin.ts`, not `package.json`. The options page is `packages/agent-acp/README.md`; no `docs/` page lists the bounds beyond the release note.
- Task 04 - `confirm` was not taught through the SDK's fifth `reason` argument, which is the words told to the model, not the AHP cancellation reason. It wraps an internal `answer` that takes `denied` or `skipped` instead.
- Task 05 - the title fallback uses `named`, not `name`, because `name` itself falls back to the blank title. `keptFolder` was exported so the case can read the dropped entry.

## Left for later

- None from the plan. The `toolRequestBoundMs` default stays 0, as the plan's Resume state asked.
