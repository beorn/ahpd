---
title: A backend hears that a session is watched
domain: host
status: built
priority: medium
created: 2026-12-17
revalidated: 2026-12-17
refs:
  - git://a22a2988d - the commit of ahpd the facts were checked at
  - git://a22a2988d - the last commit that holds .project/briefs/claude-sessions-of-one-account-show-one-plan.md and .project/briefs/an-acp-session-shows-its-account-plan.md
  - "[code://packages/sdk/src/host/sessiongc.ts#L88-L100](../../../../packages/sdk/src/host/sessiongc.ts#L88-L100) - `watchedSession` and `hasSessionSubscribers`: the host knows whether a connection watches a session or a channel of it"
  - "[code://packages/sdk/src/host/sessiongc.ts#L157-L181](../../../../packages/sdk/src/host/sessiongc.ts#L157-L181) - `sessionWatched` and `sessionUnwatched`: the two calls each subscribe and each end of a watch already pass through"
  - "[code://packages/sdk/src/host.ts#L1940-L1950](../../../../packages/sdk/src/host.ts#L1940-L1950) - a subscribe calls `sessionWatched` from `snapshotOf`"
  - "[code://packages/sdk/src/host.ts#L2760-L2790](../../../../packages/sdk/src/host.ts#L2760-L2790) - an unsubscribe calls `sessionUnwatched`"
  - "[code://packages/sdk/src/host.ts#L3080-L3086](../../../../packages/sdk/src/host.ts#L3080-L3086) - a closed connection calls `sessionUnwatched` for each channel it watched"
  - "[code://packages/sdk/src/host/handshake.ts#L1025-L1032](../../../../packages/sdk/src/host/handshake.ts#L1025-L1032) - a reconnect that drops a channel calls `sessionUnwatched`"
  - "[code://packages/sdk/src/types/session.ts#L445](../../../../packages/sdk/src/types/session.ts#L445) - `Session`, whose optional methods a backend may leave out"
---

## Goal

A backend learns when a client starts to watch one of its sessions, and when the last client stops.
The Claude and ACP backends use it to read an account's plan only while a person looks at a session of that account.
Today the host knows who watches a session, and no backend can ask it.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.

### Searches performed

- `rg "activeSubscriptions\.(add|delete|clear)" packages/sdk/src` - a subscribe adds a channel in `handshake.ts`, `sessionmethods.ts` and `tcp.ts`; an unsubscribe and a close remove it in `host.ts`, `handshake.ts` and `tcp.ts`.
- `rg "sessionWatched|sessionUnwatched" packages/sdk/src` - every path that starts or ends a watch of a session channel already calls one of the two.

### Runtime path

```
client subscribe -> snapshotOf -> sessionWatched -> (new) first watcher -> session.watched(true)
client unsubscribe | connection close | reconnect drops a channel -> sessionUnwatched -> (new) no watcher left -> session.watched(false)
```

### Gaps

- `Not found: a way for a backend to ask or hear whether a session is watched - searched "watched", "subscribed", "onSubscribe" in packages/sdk/src/types.`

## Answers

| What | Source | Task |
| --- | --- | --- |
| The host tells the backend, with an optional `Session.watched?(on)` called on the first watcher and when the last one leaves, a closed connection included | Softov, 2026-12-17: "Host tells it (suggested)" | 01 |
| A watch of any channel of the session counts, as `hasSessionSubscribers` counts it | `(defaulted: the same test the session GC uses, so one session has one answer)` | 01 |
| A call that throws is caught and written to the log, and the watch goes on | `(defaulted: a backend's mistake must not break a subscribe)` | 01 |

## Proposed architecture

- **Data flow** - the host keeps one set of the session URIs it last told as watched. It compares that set with `hasSessionSubscribers` at each `sessionWatched` and `sessionUnwatched`.
- **Event flow** - the first watcher calls `watched(true)` once; the last watcher to leave calls `watched(false)` once. A second watcher calls nothing.
- **State flow** - a disposed or removed session leaves the set with no call. A session that is restarted while watched gets `watched(true)` on its new object.
- **Layer responsibilities** - sdk types: the optional method and its contract · sdk host: the set and the two calls.
- **Source-of-truth files** - [`code://packages/sdk/src/host/sessiongc.ts`](../../../../packages/sdk/src/host/sessiongc.ts), [`code://packages/sdk/src/types/session.ts`](../../../../packages/sdk/src/types/session.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the host calls watched](task-01-the-host-calls-watched.md) | done | - |

## Risks and tradeoffs

- A session object that a restart replaces would miss the first call - the restart path tells the new object when the URI is still watched.
- A reconnect drops and adds the same channel in one step - it may send `false` and then `true`. The backend treats both calls as cheap.

## Resume state

- **Done so far:** [task-01-the-host-calls-watched.md](task-01-the-host-calls-watched.md) is done; see [implemented.md](implemented.md).
- **Next action:** none.
- **Open questions:** none.
- **Watch out for:** `sessionWatched` runs inside `snapshotOf`, before or after the channel is in `activeSubscriptions` depending on the path. Test each path with `hasSessionSubscribers`, not with the order of calls.

## Final verification checklist

- [x] A first subscribe calls `watched(true)` once, and a second subscribe calls nothing.
- [x] An unsubscribe of the last watcher, a closed connection and a reconnect that drops the channel each call `watched(false)` once.
- [x] A session with no `watched` method works as before.
- [x] `pnpm typecheck` and `pnpm test packages/sdk` pass.
