---
title: An unused new session is removed
domain: host
status: built
priority: medium
created: 2026-11-12
revalidated: 2026-12-04
requires: []
changes: []
creates: []
refs:
  - git://3f9ccd2d2 - the commit of ahpd this plan was checked at
  - "[code://packages/sdk/src/host/lifecycle.ts#L3307](../../../../packages/sdk/src/host/lifecycle.ts#L3307) - `markSessionProvisional`: a new session stays unlisted until its first message"
  - "[code://packages/sdk/src/host/catalogue.ts#L852-L853](../../../../packages/sdk/src/host/catalogue.ts#L852-L853) - the provisional set, which only a first message or a failed one empties"
  - "[code://packages/sdk/src/host/catalogue.ts#L872-L877](../../../../packages/sdk/src/host/catalogue.ts#L872-L877) - `materialized`, a turn handed to its backend, which ends provisional"
  - "[code://packages/sdk/src/host/lifecycle.ts#L843-L1019](../../../../packages/sdk/src/host/lifecycle.ts#L843-L1019) - `removeSession`, which tears the session down, lets its machine go and removes a provisional session without a word"
  - "[code://packages/sdk/src/host/sleep.ts#L134-L138](../../../../packages/sdk/src/host/sleep.ts#L134-L138) - the timer `options.timer` hands in, the pattern to copy"
  - "[code://packages/sdk/src/host/sleep.ts#L162-L166](../../../../packages/sdk/src/host/sleep.ts#L162-L166) - `residentOf`, a channel's session, to share"
  - "[code://packages/sdk/src/host/sleep.ts#L203-L222](../../../../packages/sdk/src/host/sleep.ts#L203-L222) - `pending` and `watching`, the checks to copy"
  - "[code://packages/sdk/src/host/owners.ts#L82-L86](../../../../packages/sdk/src/host/owners.ts#L82-L86) - `ownerFor`, the owner a connection stands for"
  - "[code://packages/sdk/src/host.ts#L2713-L2745](../../../../packages/sdk/src/host.ts#L2713-L2745) - the `unsubscribe` notification"
  - "[code://packages/sdk/src/host.ts#L2982-L3043](../../../../packages/sdk/src/host.ts#L2982-L3043) - a connection's close"
  - "[code://packages/sdk/src/host/handshake.ts#L1011-L1014](../../../../packages/sdk/src/host/handshake.ts#L1011-L1014) - a reconnect, and the channels it does not ask back for"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L212 - `SESSION_GC_GRACE_MS = 30_000`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L12519-L12545 - `unsubscribe`, which schedules the removal at the last subscriber
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L12626-L12659 - `_maybeScheduleSessionGc` and `_cancelPendingSessionGc`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L12684-L12702 - `_runSessionGc`, the checks again before `disposeSession`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostStateManager.ts#L53-L65 - an unused draft, a flag that latches on first use
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L2197-L2214 - a gone client's subscriptions, each unsubscribed
---

## Goal

A session that is made and never gets a message is removed after a while, and its disposable machine goes with it.
Today it stays unlisted for the life of the daemon, so nobody sees it and nothing removes its machine.
`ahpc session new` with no `prompt` after it, or one whose client timed out, leaves one each time.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "provisional" packages/sdk/src/host` - the set is filled at create and at a chat moved to a new session, and emptied at the first message only.
- `rg "SESSION_GC_GRACE_MS|isUnusedDraft|_maybeScheduleSessionGc" src` in VS Code at `9f04a0193e28` - the trigger in *Proposed architecture*.
- `rg "createProviderSession\(|startSession" packages` - every road that makes a session, checked for a first message sent late, in *Risks and tradeoffs*.

### What moved since 2026-11-12

- The plan was checked at `b4ad32951`; it is now checked at `3f9ccd2d2`.
- `markSessionProvisional` is called at `lifecycle.ts:3307`, was 2676; the set is at `catalogue.ts:852`, was 798.
- `removeSession` starts at `lifecycle.ts:843`, was 870.
- The `sleepAfterMinutes` refs in `config.ts` and `options.ts` are dropped: the grace is a constant, as *Answers* says.
- VS Code was read at `1564f100807a`; it is now read at `9f04a0193e28`, where the rule is the same.

### Runtime path

```
createSession -> create timer 90 s -> (no watch, no message) -> removeSession -> teardown -> leave -> machine removed
owner's last unsubscribe or close -> timer 30 s -> (no watch, no message) -> removeSession -> teardown -> leave -> machine removed
```

### Gaps

- No timer for a provisional session.
- Nothing records that a queued or steering message reached a provisional session.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A session with no message is deleted with its disposable machine 30 s after the last client stops watching it, as VS Code's agent service deletes an unused draft | Softov, 2026-11-12: "Delete as VS Code" | 01 |
| A session also gets a timer at create: it is removed if no client watched it and no message reached it within the create grace | Softov, 2026-12-04: "Timer also at create, 2x or 3x the time so 60 or 90 secs." | 01 |
| The create grace is `SESSION_CREATE_GRACE_MS = 90_000` | (defaulted: 90 s, the longer of Softov's "60 or 90 secs", so an automation, a tool or a script that sends later has the most time) | 01 |
| The 30 s timer starts only when the last client to stop watching is a connection of the session's owner, as `ownerFor` reads it; the create timer runs whoever made the session | (defaulted: the owner rule, accepted by Softov on 2026-12-04) | 01 |
| A pending queued or steering message counts as a message, so the session stays | (defaulted: accepted by Softov on 2026-12-04) | 01 |
| A subscriber to the session's annotations counts as watching it, as in VS Code, and so does a plugin's own connection | (defaulted: accepted by Softov on 2026-12-04) | 01 |
| A session restored from disk is never removed, since the provisional set lives in memory | (defaulted: accepted by Softov on 2026-12-04) | 01 |
| A client that reconnects within the grace and subscribes again cancels the timer | (defaulted: accepted by Softov on 2026-12-04) | 01 |
| The grace is the constant `SESSION_GC_GRACE_MS`, with no setting, so the draft's `unusedSessionMinutes` is dropped | (defaulted: accepted by Softov on 2026-12-04) | 01 |

## Proposed architecture

- **Data flow** - a create starts the 90 s timer.
  The owner's last client to stop watching, by an unsubscribe, a close or a reconnect that drops the channel, starts the 30 s timer.
  A subscribe, a message, or a removal cancels it.
  When it fires, the checks of VS Code's `_runSessionGc` run again, and `removeSession` runs.
- **State flow** - a session is a candidate while it is provisional and no message reached it; that second fact latches, as VS Code's `SessionUse` does.
- **Layer responsibilities** - sdk: the timers, the checks and the removal · docs: the lifetime of a session with no message.
- **Source-of-truth files** - `code://packages/sdk/src/host/sessiongc.ts`, created by task 01.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A provisional session times out](task-01-a-provisional-session-times-out.md) | done | - |

## Risks and tradeoffs

- An automation, a `create_session` tool call or a plugin that sends its first message more than 90 s after create loses its session.
  Checked at `3f9ccd2d2`, no road in this repository does: an automation run, `create_session` and the change words send at create.
  A bot's talk is made by a person's client, which watches it, and `talks.ts` finds no talk in a session that is gone.
  The webhook plugin watches or queues in the same call that makes its session.
  A plugin session reserved through `startSession` with no prompt opens silent, and no plugin in this repository asks for one.
- `ahpc session new` with no prompt leaves a session that goes after 90 s unless a client watches it or sends to it.
- A test clock that fires every armed timer at once also fires these, so a test session with no message is removed.

## Resume state

- **Done so far:** VS Code read at `9f04a0193e28` on 2026-12-04, and every ref checked at `3f9ccd2d2`.
  - Task 01 done on 2026-12-04: `code://packages/sdk/src/host/sessiongc.ts` holds the two timers, and `session-gc.test.ts` proves each rule.
  - Merged as #680. `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **Watch out for:** a test clock that fires every armed timer at once removes a draft that nobody watches; watch its annotations to keep it.

## Final verification checklist

- [ ] A session whose owner stopped watching it is gone after 30 s, and its disposable machine is removed.
- [ ] A session nobody watched or sent to is gone 90 s after its create.
- [ ] A session with a message, a queued message, another watcher, or a last watcher who is not its owner stays.
