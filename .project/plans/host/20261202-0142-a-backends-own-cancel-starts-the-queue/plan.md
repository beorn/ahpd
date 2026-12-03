---
title: A backend's own cancel can start the queue
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
problems:
  - problems/a-refused-back-turn-stays-working-in-another-window.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-refused-or-cancelled-turn-leaves-the-chat-working.md
  - "git://8d1835282 - beorn's fork ends a refused start with `chat/error`, which ahpd does not take"
  - "git://0b23f7638 - beorn's fork drains the queue after a cancel that carries `reason: 'cancelled'`"
  - https://github.com/ahpio/ahpd/issues/558 - beorn's report of a refused start, and Softov's answer of 2026-12-01
  - "[code://packages/sdk/src/host.ts#L1345-L1358](../../../../packages/sdk/src/host.ts#L1345-L1358) - `refuse`: the refused action goes to every subscriber with `rejectionReason`, and no `chat/error` follows"
  - "[code://packages/sdk/src/host.ts#L1205-L1206](../../../../packages/sdk/src/host.ts#L1205-L1206) - the turn's end goes to the drain without its origin"
  - "[code://packages/sdk/src/host.ts#L1112-L1114](../../../../packages/sdk/src/host.ts#L1112-L1114) - `cancelledTurns` records every cancel, a client's or a backend's"
  - "[code://packages/sdk/src/host/queuedrain.ts#L289-L309](../../../../packages/sdk/src/host/queuedrain.ts#L289-L309) - `turnEnded`: a cancel takes steering out and starts nothing"
  - "[code://packages/sdk/src/host/queuedrain.ts#L163-L178](../../../../packages/sdk/src/host/queuedrain.ts#L163-L178) - `tryConsume` and the checks that hold the queue"
  - "[code://packages/sdk/src/host/chatactions.ts#L1009-L1020](../../../../packages/sdk/src/host/chatactions.ts#L1009-L1020) - `stopped`: a client's stop is said with the client's origin"
  - "[code://packages/sdk/src/host/automations.ts#L397-L404](../../../../packages/sdk/src/host/automations.ts#L397-L404) - an automation run's stop aborts the backend and says no stop on the chat"
  - "[code://packages/sdk/src/host/sleep.ts#L262-L270](../../../../packages/sdk/src/host/sleep.ts#L262-L270) - the host's own stop for an agent turned off, with no origin"
  - "[code://packages/bot/src/plugin.ts#L609-L612](../../../../packages/bot/src/plugin.ts#L609-L612) - the bot plugin stops a turn through its own client connection, so its stop has an origin"
  - "[code://packages/agent-acp/src/session/turn.ts#L388-L390](../../../../packages/agent-acp/src/session/turn.ts#L388-L390) - agent-acp ends a cancelled turn whether or not a person asked"
  - "[code://packages/server/src/config.ts#L387-L396](../../../../packages/server/src/config.ts#L387-L396) - `silentClients` and `agentOffSessions`, the shape of a daemon key with named values"
  - "[code://packages/server/src/rootconfig.ts#L38-L46](../../../../packages/server/src/rootconfig.ts#L38-L46) - `DAEMON_KEYS` and `LIVE`"
  - "[code://packages/sdk/src/host/actions.ts#L641-L646](../../../../packages/sdk/src/host/actions.ts#L641-L646) - a live daemon key read again on a root config change"
  - "[code://docs/sdk/CHATS.md#L49](../../../../docs/sdk/CHATS.md#L49) - the docs say a stopped turn starts nothing"
  - "[code://docs/sdk/AHP.md#L444-L451](../../../../docs/sdk/AHP.md#L444-L451) - what a refusal is"
  - https://github.com/ahpio/ahpw/blob/d452be486c23b45d81faa96b77ad76ab7099a872/src/bridges/data.ts#L761-L788 - ahpw reduces every action envelope, a rejected one included; the fix is ahpw's own change
  - https://github.com/ahpio/ahpc/blob/cd2faea198252638dbf3098894d808b6fd66e11c/src/ahp/channels.ts#L268-L297 - ahpc drops a rejected envelope, as AHP's reconciliation says
  - https://github.com/microsoft/agent-host-protocol/blob/v1.1.0/docs/guide/reconciliation.md#L29-L30 - a rejected action is removed from pending and its effect reverted
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L64-L87 - VS Code's drain starts the head only after a success or a local command
---

## Goal

A turn that a backend cancels on its own can start the next queued message, when the owner turns a setting on.
A person's stop still starts nothing.
A refused `chat/turnStarted` stays its own end, with no `chat/error`, and a test holds that.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Gaps

- The drain does not know who ended a turn, so a backend's own cancel and a person's stop both start nothing.
- An automation run's stop has no origin on the chat, so it would read as a backend's own cancel.
- No test holds that a refused start gets no `chat/error`.
- ahpw applies a rejected action of another client, which draws a refused start as running. That is the cause of the open problem, and its fix is ahpw's.

### Runtime path

```
backend chat/turnCancelled -> host.ts apply (origin undefined) -> ctx.turnEnded(chat, action, origin) -> queuedrain turnEnded -> tryConsume
```

## Answers

| What | Source | Task |
| --- | --- | --- |
| A daemon key `queueAfterOwnCancel` takes `wait` or `start`, and `wait` is the default | Softov, 2026-12-01: "queueAfterOwnCancel wait/start" | 01 |
| A `chat/turnCancelled` with a client's origin is a person's stop, and starts nothing | Softov, 2026-12-01, in the brief | 01 |
| A `chat/turnCancelled` with no origin is a backend's own cancel; under `start` it takes the steering out and starts the head | Softov, 2026-12-01, in the brief | 01 |
| An automation run's Stop counts as a person's stop | Softov, 2026-12-01: "Count it as a stop" | 01 |
| The refusal is pinned in ahpd with a test and a docs line, the problem file gets its cause, and the ahpw fix is ahpw's own change | Softov, 2026-12-01: "Pin it here, fix in ahpw" | 02 |
| A refused `chat/turnStarted` gets no `chat/error` | Softov, 2026-12-01, on #558 | 02 |
| No wire field is added to `chat/turnCancelled` | Softov, 2026-12-01, in the brief | 01 |
| The checks in `tryConsume` still hold the queue: an agent off or paused, and a resumable failure | [code://packages/sdk/src/host/queuedrain.ts#L163-L178](../../../../packages/sdk/src/host/queuedrain.ts#L163-L178) | 01 |
| The key is one daemon key in `DAEMON_KEYS` and `LIVE`, read at each turn end, as `agentOffSessions` is | (defaulted: the shape every behaviour key of the daemon has) | 01 |
| The host's stop for an agent turned off stays a cancel with no origin | (defaulted: the drain already holds while the agent is off) | 01 |

## Proposed architecture

- **Data flow** - `host.ts` hands `turnEnded` the origin it already holds. An automation run's stop marks its turn as asked before it aborts.
- **State flow** - the drain holds a set of turn ids per chat whose stop this host asked for, cleared at the turn's end.
- **Layer responsibilities** - sdk: the drain and the origin · server: the key, its flag and its schema · docs: `CHATS.md`, `AHP.md`, `CONFIGURE.md`, `HOST.md`.
- **Source-of-truth files** - [`code://packages/sdk/src/host/queuedrain.ts`](../../../../packages/sdk/src/host/queuedrain.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-backends-cancel-can-start-the-queue](task-01-a-backends-cancel-can-start-the-queue.md) | done | - |
| [02 - a-refused-start-is-its-own-end](task-02-a-refused-start-is-its-own-end.md) | done | - |

## Risks and tradeoffs

- A backend that cancels on its own in a loop could run the whole queue under `start`. - The default is `wait`, as VS Code.
- Three plans of this round add a daemon key to the same lists. - A merge keeps every entry.
- [A removed person loses live access](../20261202-0142-a-removed-person-loses-live-access/plan.md) changes the same `tryConsume`. - The second plan to build keeps both checks.

## Resume state

- **Done so far:** tasks 01 and 02, with their sdk, server and docs changes, the problem file's cause and fix, and their tests passing.
- **Next action:** the final verification checklist, which is the reviewer's.
- **Open questions:** none.
- **Watch out for:** a person's stop is said with the client's origin before the backend is told. The backend's own `chat/turnCancelled` that follows ends no turn, so it never reaches the drain.

## Final verification checklist

- [ ] Under `wait`, a backend's own cancel starts nothing, as today.
- [ ] Under `start`, a backend's own cancel starts the head of the queue.
- [ ] A person's stop and an automation run's stop start nothing under either value.
- [ ] A refused start reaches every subscriber with `rejectionReason`, and no `chat/error` follows.
- [ ] The sdk and server suites pass, and `check-windows` passes.
