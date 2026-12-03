---
title: A backend's own cancel can start the queue
status: done
depends: []
layer: "sdk host, server config, docs"
refs:
  - "[code://packages/sdk/src/host.ts#L1205-L1206](../../../../packages/sdk/src/host.ts#L1205-L1206) - where the end is handed to the drain"
  - "[code://packages/sdk/src/host/queuedrain.ts#L289-L309](../../../../packages/sdk/src/host/queuedrain.ts#L289-L309) - `turnEnded`"
  - "[code://packages/sdk/src/host/automations.ts#L397-L404](../../../../packages/sdk/src/host/automations.ts#L397-L404) - an automation run's stop"
  - "[code://packages/server/src/commands/options.ts#L791-L800](../../../../packages/server/src/commands/options.ts#L791-L800) - the schema of `silentClients` and `agentOffSessions`"
---

## Objective

Under `queueAfterOwnCancel: 'start'`, a `chat/turnCancelled` with no origin takes the chat's steering out and starts the head of its queue.
A cancel with a client's origin, and a cancel of a turn whose stop this host asked for, start nothing under either value.

## Files

- `UPDATE: packages/sdk/src/host/queuedrain.ts:76` - `turnEnded` takes the origin of the action that ended the turn.
- `UPDATE: packages/sdk/src/host/queuedrain.ts:289-309` - a cancel with no origin and no asked stop starts the head under `start`.
- `UPDATE: packages/sdk/src/host.ts:1205-1206` - pass `origin` to `ctx.turnEnded`.
- `UPDATE: packages/sdk/src/host/automations.ts:397-404` - mark the active turn as a stop this host asked for, before `chat.abort()`.
- `UPDATE: packages/sdk/src/host/context.ts:465` - `queueAfterOwnCancel` on the context, beside `agentOffSessions`.
- `UPDATE: packages/sdk/src/types/host.ts:1001` - `HostOptions.queueAfterOwnCancel`, with its comment.
- `UPDATE: packages/sdk/src/host.ts:1760` - read the option, with `wait` as the default.
- `UPDATE: packages/sdk/src/host/actions.ts:641-646` - read the key again on a root config change.
- `UPDATE: packages/server/src/config.ts:396` - the key and its comment.
- `UPDATE: packages/server/src/rootconfig.ts:38-46` - the key in `DAEMON_KEYS` and in `LIVE`.
- `UPDATE: packages/server/src/commands/options.ts:791-800` - the schema entry, the `--queue-after-own-cancel` flag and its default.
- `UPDATE: packages/server/src/commands/run.ts:1566` - pass the option to the host.
- `UPDATE: docs/sdk/CHATS.md:49` - say which cancel starts the queue, and under which value.
- `UPDATE: docs/server/CONFIGURE.md:129` - a row for the key.
- `UPDATE: docs/sdk/HOST.md:100` - a row for the key, and the key in the lists at lines 172 and 176.
- `UPDATE: packages/sdk/test/host-input.test.ts` - the drain cases; find the stop cases with `rg -n "turnCancelled" packages/sdk/test/host-input.test.ts`.
- `UPDATE: packages/sdk/test/automations.test.ts` - a run's stop with a queued message.

## Steps

1. Add `origin: Origin | undefined` to `turnEnded` in the drain's interface and its body.
2. Pass the origin from `host.ts:1206`, which holds it already.
3. Give the drain a set of asked stops per chat, and a method that adds a turn id to it.
4. In `automations.ts` `stopTurn`, add the active turn id through that method before `chat.abort()`.
5. In `turnEnded`, keep today's cancel branch, which takes the steering out and starts nothing.
6. After it, start the head with `queueMicrotask(() => tryConsume(chat))` only when the key is `start`.
7. Start the head only for a cancel with no origin, whose turn is not in the asked set.
8. Remove the turn id from the asked set at the turn's end.
9. Add the key to the host options, the context, the live root config read and the server's config.
10. Add the flag and schema entry beside `agentOffSessions`, with `wait` as the default.
11. Write the docs rows and the `CHATS.md` sentence on which cancel starts the queue.

## Validation

- A backend's own cancel with a queued message starts nothing under `wait`.
- The same cancel starts the queued message under `start`, with `queuedMessageId`.
- A client's stop with a queued message starts nothing under `start`.
- An automation run's stop with a queued message starts nothing under `start`.
- Under `start`, a backend's own cancel starts nothing while a person pauses the chat's agent.
- A root config change to `start` takes effect at the next turn end.
- `node tools/test-run.mjs packages/sdk/test/host-input.test.ts packages/sdk/test/automations.test.ts packages/server/test/server-root-config.test.ts` passes.
- `pnpm typecheck` passes.

## Resume

Done. The drain takes the action's origin, the asked stops, the key through the host, the daemon and the docs, and the cases in `host-input.test.ts` and `automations.test.ts` hold the five answers.
