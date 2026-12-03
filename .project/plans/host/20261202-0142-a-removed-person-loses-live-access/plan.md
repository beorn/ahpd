---
title: A removed person loses live access
domain: host
status: active
priority: high
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-a-web-page-cannot-open-a-socket/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/a-removed-person-loses-live-access.md
  - "git://04aa08292 - beorn's fork closes a removed person's socket with 4403 `principal-removed` and refuses their queued work"
  - "git://c3b258baf - beorn's fork keeps the principal that queued a turn and reads its standing again before the turn starts"
  - "git://331c13ae0 - beorn's fork changes the `ahpd user rm` text and the revocation row of the docs"
  - "[code://packages/sdk/src/types/users.ts#L106-L115](../../../../packages/sdk/src/types/users.ts#L106-L115) - `standing`, which a removed person answers false"
  - "[code://packages/sdk/src/host/admission.ts#L376-L384](../../../../packages/sdk/src/host/admission.ts#L376-L384) - a command refused `-32007` once `standing()` is false"
  - "[code://packages/sdk/src/host.ts#L718-L726](../../../../packages/sdk/src/host.ts#L718-L726) - `broadcast`, which reads no standing"
  - "[code://packages/sdk/src/host.ts#L2077-L2087](../../../../packages/sdk/src/host.ts#L2077-L2087) - the users watch, opened only for `users_changed` listeners or agent owners"
  - "[code://packages/sdk/src/listen.ts#L329-L334](../../../../packages/sdk/src/listen.ts#L329-L334) - the Bun branch's transport `close`, with no code"
  - "[code://packages/sdk/src/listen.ts#L423](../../../../packages/sdk/src/listen.ts#L423) - the Deno branch's transport `close`"
  - "[code://packages/sdk/src/listen.ts#L529](../../../../packages/sdk/src/listen.ts#L529) - the Node branch's transport `close`"
  - "[code://packages/sdk/src/rpc.ts#L222](../../../../packages/sdk/src/rpc.ts#L222) - the peer's close"
  - "[code://packages/sdk/src/host/queuedrain.ts#L33-L36](../../../../packages/sdk/src/host/queuedrain.ts#L33-L36) - `Sender`: the connection and the owner"
  - "[code://packages/sdk/src/host/queuedrain.ts#L203-L245](../../../../packages/sdk/src/host/queuedrain.ts#L203-L245) - `ended`, the drain's own end of a turn, and the start through `beginOrRun`"
  - "[code://packages/sdk/src/host/lifecycle.ts#L2333-L2356](../../../../packages/sdk/src/host/lifecycle.ts#L2333-L2356) - `beginOrRun`, which every turn passes"
  - "[code://packages/sdk/src/host/owners.ts#L81-L90](../../../../packages/sdk/src/host/owners.ts#L81-L90) - the principal kept for each owner"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1550-L1556](../../../../packages/sdk/src/plugins/plugins.ts#L1550-L1556) - a plugin's principal has no `standing`"
  - "[code://packages/server/src/commands/user.ts#L221](../../../../packages/server/src/commands/user.ts#L221) - `ahpd user rm` says \"Their socket stays open\""
  - "[code://docs/sdk/AUTHENTICATION.md#L24](../../../../docs/sdk/AUTHENTICATION.md#L24) - the docs' revocation row"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/chatContributions/queueDrain/queueDrainContribution.ts#L326-L361 - VS Code resolves the sender just before a queued turn starts
---

## Goal

A person removed from the users file loses what they can still do now, not only what they do next.
The host closes their sockets, so their subscriptions stop, and a turn they queued starts only while they still stand.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref.

### Searches performed

- `rg "principal-removed|4403" packages/sdk/src` - none.
- `rg "standing" packages/sdk/src` - read by `admit`, the dispatch gate and the relay, never by the drain.
- `rg "4403|event.code" /github/ahpc/src /github/ahpw/src` - no client reads the close code. Each reconnects, and the door refuses a removed token, or a nameless socket gets `-32007`.

### Runtime path

```
users file changes -> users watch -> each connection whose principal no longer stands -> close 4403 principal-removed
queued message -> tryConsume -> beginOrRun -> standing at start and before the backend -> rejected principal-removed
```

### Gaps

- The users watch does not open for signed-in people, and closes nothing.
- The drain keeps no principal, and `beginOrRun` reads no standing.
- `ahpd user rm` and the docs say the socket stays open.

## Answers

| What | Source | Task |
| --- | --- | --- |
| When the users file changes, each connection whose person no longer stands closes with 4403 `principal-removed` | Softov, 2026-12-01, in the brief | 01 |
| The close releases subscriptions through the normal close path, and a running turn goes on | Softov, 2026-12-01, in the brief | 01 |
| The drain keeps each queued message's principal, and `beginOrRun` reads its standing at the start and before the backend gets the turn | Softov, 2026-12-01, in the brief | 02 |
| A queued turn whose sender no longer stands ends `rejected` with `errorType` `principal-removed`, and the drain goes on | Softov, 2026-12-01, in the brief | 02 |
| `ahpd user rm` and the docs say removal closes live connections | Softov, 2026-12-01, in the brief | 03 |
| A role change closes nothing: a person keeps their subscriptions until they reconnect | Softov, 2026-12-01: "wait for a reconnect" | - |
| The end goes through the drain's own `ended('rejected', ...)`, which the #558 concern about a client's turn id does not touch | [code://packages/sdk/src/host/queuedrain.ts#L203-L219](../../../../packages/sdk/src/host/queuedrain.ts#L203-L219) | 02 |
| A message the host queued for an owner reads the principal kept for that owner; with none kept, it starts as today | (defaulted: [code://packages/sdk/src/host/owners.ts#L81-L90](../../../../packages/sdk/src/host/owners.ts#L81-L90) is the one place an owner's principal lives) | 02 |
| A plugin's connection is never closed this way; an unload closes it | [code://packages/sdk/src/plugins/plugins.ts#L1550-L1556](../../../../packages/sdk/src/plugins/plugins.ts#L1550-L1556) | 01 |
| No client change: ahpc, ahpw and VS Code reconnect on any close | (defaulted: checked in their sources; the door refuses what comes back) | - |
| The words of `ahpd user rm`: "Removed <id>. Their credentials are revoked and their live connections are closed." | (defaulted: beorn's text, `git://331c13ae0`, with the brief's change) | 03 |

## Proposed architecture

- **Data flow** - a connection's principal answers `standing()`. The drain's `Sender` keeps a principal.
- **Event flow** - the users watch closes connections; `beginOrRun` refuses a turn whose principal no longer stands.
- **State flow** - nothing new outlives the process.
- **Layer responsibilities** - sdk: the watch, the close code, the drain, `beginOrRun`. · server: the `user rm` text.
- **Source-of-truth files** - [`code://packages/sdk/src/host.ts`](../../../../packages/sdk/src/host.ts), [`code://packages/sdk/src/host/queuedrain.ts`](../../../../packages/sdk/src/host/queuedrain.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-removed-persons-socket-closes](task-01-a-removed-persons-socket-closes.md) | done | - |
| [02 - a-queued-turn-checks-its-sender](task-02-a-queued-turn-checks-its-sender.md) | done | - |
| [03 - user-rm-says-the-socket-closes](task-03-user-rm-says-the-socket-closes.md) | done | 01, 02 |

## Risks and tradeoffs

- A demoted person keeps reading what they subscribed to until they reconnect. That is the answer chosen.
- Plan [a-backends-own-cancel-starts-the-queue](../20261202-0142-a-backends-own-cancel-starts-the-queue/plan.md) changes `tryConsume` too. Build the two one after the other.
- Plan `host/20261129-0131-a-plugin-session-is-reserved-before-it-starts` changes `lifecycle.ts`, where `beginOrRun` lives.

## Resume state

- **Done so far:** tasks 01, 02 and 03; every task is done.
- **Next action:** Softov's review. The reviewer ran the sdk, server and computer suites on 2026-12-02, and all pass.
- **Open questions:** none.
- **Watch out for:** the users watch is replaced on a live plugin fold; the new condition must survive `replace`.

## Final verification checklist

- [ ] Removing a signed-in person closes their socket with 4403 on Node, Bun and Deno.
- [ ] Their queued message ends `rejected` with `principal-removed`, and the next message starts.
- [ ] Their running turn goes on to its end.
