---
title: A session carries its own totals
created: 2026-12-04
refs:
  - git://f5631559ab8ec4163210ed1fbaaa896a072d9c8e - the commit of this repository the facts were checked at
  - "[code://packages/sdk/src/sessions/paging.ts#L15-L27](../../packages/sdk/src/sessions/paging.ts#L15-L27) - `PAGE`, fifty turns, the size of a window that names no count"
  - "[code://packages/sdk/src/sessions/paging.ts#L44-L57](../../packages/sdk/src/sessions/paging.ts#L44-L57) - `windowOf`: no view answers every turn, a view answers the newest and `turnsNextCursor`"
  - "[code://packages/sdk/src/sessions/paging.ts#L59-L76](../../packages/sdk/src/sessions/paging.ts#L59-L76) - `older`, the page before a cursor that `fetchTurns` answers"
  - "[code://packages/sdk/src/host/snapshots.ts#L106-L119](../../packages/sdk/src/host/snapshots.ts#L106-L119) - `windowed`: the held state keeps every retained turn, and the cut is per subscription"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L825-L833](../../packages/sdk/src/host/sessionmethods.ts#L825-L833) - a subscribe reads its `view`, and no view is owed every retained turn"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L971-L991](../../packages/sdk/src/host/sessionmethods.ts#L971-L991) - `fetchTurns` pages older turns as `chat/turnsLoaded`"
  - "[code://packages/agent-claude/src/transcript.ts#L65-L67](../../packages/agent-claude/src/transcript.ts#L65-L67) - a Claude session reads back every turn it ran, compactions included"
  - "[code://packages/agent-claude/src/transcript.ts#L171-L187](../../packages/agent-claude/src/transcript.ts#L171-L187) - `withEarlierSegments`: a failed read leaves the turns from the last compaction only"
  - "[code://packages/agent-claude/src/transcript.ts#L1061](../../packages/agent-claude/src/transcript.ts#L1061) - a turn read back gets its `duration`"
  - "[code://packages/agent-claude/src/transcript.ts#L1017](../../packages/agent-claude/src/transcript.ts#L1017) - a turn read back gets its summed `usage`"
  - "[code://packages/sdk/src/host/history.ts#L385-L391](../../packages/sdk/src/host/history.ts#L385-L391) - `restoreSession`, which reads a stored session's turns"
  - "[code://packages/sdk/src/host.ts#L1039-L1051](../../packages/sdk/src/host.ts#L1039-L1051) - a resumed turn's usage and duration merged across its runs"
  - "[code://packages/sdk/src/host.ts#L1088-L1092](../../packages/sdk/src/host.ts#L1088-L1092) - the three turn endings, which every backend's end passes through"
  - "[code://packages/sdk/src/host.ts#L1171-L1181](../../packages/sdk/src/host.ts#L1171-L1181) - `session/metaChanged` always carries the map `describes` composes"
  - "[code://packages/sdk/src/host/facts.ts#L746-L761](../../packages/sdk/src/host/facts.ts#L746-L761) - `agentMeta`, the backend's own keys, such as `ahpd.context`"
  - "[code://packages/sdk/src/host/facts.ts#L782-L864](../../packages/sdk/src/host/facts.ts#L782-L864) - `describes`, the one `_meta` of a session's state and of its row"
  - "[code://packages/sdk/src/host/catalogue.ts#L1040-L1052](../../packages/sdk/src/host/catalogue.ts#L1040-L1052) - `changesetsAndMetaChanged`, which dispatches `session/metaChanged` only when the map moved"
  - "[code://packages/sdk/src/host/catalogue.ts#L1165-L1174](../../packages/sdk/src/host/catalogue.ts#L1165-L1174) - the row's `changes`, read where they move and kept with `setChanges`"
  - "[code://packages/sdk/src/host/catalogue.ts#L1695-L1708](../../packages/sdk/src/host/catalogue.ts#L1695-L1708) - the row of a session nothing runs spreads `describes` too"
  - "[code://packages/sdk/src/types/sessions.ts#L601-L619](../../packages/sdk/src/types/sessions.ts#L601-L619) - `changes` and `setChanges`, a per-session figure the store keeps for a row nothing runs"
  - "[code://packages/sdk/src/sessions/sessions.ts#L753-L778](../../packages/sdk/src/sessions/sessions.ts#L753-L778) - `fileSessions`, one file per session, written after each change"
  - "[code://packages/sdk/src/sessions/catalog.ts#L210-L250](../../packages/sdk/src/sessions/catalog.ts#L210-L250) - `mergeLogicalTurnUsage`, the usage `_meta` keys `ahpd.cost` and `ahpd.connectors`"
  - "[code://packages/sdk/src/usage/meter.ts#L95-L125](../../packages/sdk/src/usage/meter.ts#L95-L125) - `ahpd.cacheWriteTokens` and `ahpd.cost` ride a turn's usage `_meta`"
  - "[code://docs/sdk/AHP.md#L320](../../docs/sdk/AHP.md#L320) - the documented usage `_meta` keys, `ahpd.reasoningTokens` among them"
  - npm://@microsoft/agent-host-protocol@1.1.0 - `ChatState` holds `turns`, `SessionState` and `SessionSummary` hold `_meta`, and no action changes a chat's `_meta`
  - npm://@anthropic-ai/claude-agent-sdk@0.3.325 - each result carries the running `total_cost_usd`, `num_turns` and `duration_ms`, to be read rather than summed
  - file:///github/ahpw/src/resources/sessions/HeaderInfo.tsx - ahpw's header line and Details, which call `figuresOf` on the loaded turns, at ed82491e1
  - file:///github/ahpw/src/resources/sessions/figures.ts - `figuresOf`, the sum over loaded turns and the active turn, at ed82491e1
  - file:///github/ahpw/src/resources/sessions/facts.tsx - the Details `turns` fact, `totalsOf` with a `+` when a cursor is left, at ed82491e1
  - file:///github/ahpw/src/bridges/chat-view.ts - `CHAT_VIEW_TURNS`, the view of twenty turns ahpw sends, at ed82491e1
  - file:///github/ahpapp/src/session-analysis.ts - `summaryOf`, ahpapp's sum over the one chat it holds, at 9aa314bfb
  - file:///github/ahpapp/src/usage-meta.ts - how ahpapp reads ahpd's `_meta` usage keys, at 9aa314bfb
  - file:///github/ahpapp/src/ahpd-meta.ts - `ahpdKey`, which reads `ahpd.<name>` and the bare name, at 9aa314bfb
---

# A session carries its own totals

ahpw shows totals that are too small for a long session, because it sums only the turns it loaded.
The session "Ahpd builders batch for ahpw" showed 22+ turns, 1h1m and 29.1M tokens in ahpw.
ahpapp, which subscribes with no view, showed 200 turns and 17h37m for the same session.
Softov decided on 2026-12-04 that ahpd sends a session's totals, and that clients read them instead of summing the turns they loaded.
The totals are the session's turns, working time, tokens and tool calls, whatever window a client asked for.

## What others do

- The Claude Agent SDK puts a running total on each result message: `num_turns`, `duration_ms`, `duration_api_ms` and `total_cost_usd` (`npm://@anthropic-ai/claude-agent-sdk@0.3.325`, `sdk.d.ts`).
  Its own comment says to read the latest result rather than sum across results.
  This brief follows that model: the host keeps the running figure, and a client reads it.
- AHP 1.1.0 carries usage and a duration on each turn and has no field for a session's totals.
  VS Code's host carries per-turn figures in a turn's usage `_meta`, such as `turnTokenTotals`, as [the wire diff](../research/vscode-host-wire-diff-2026-10-06.md) lists.
  Neither names a session-wide figure, so the key is ahpd's own, under `ahpd.`.

## What ahpd has today

**Windowing.**
A subscribe with no `view` gets every turn the chat retains, and one with a `view` gets the newest turns and `turnsNextCursor` ([`code://packages/sdk/src/sessions/paging.ts`](../../packages/sdk/src/sessions/paging.ts#L44-L57), [`code://packages/sdk/src/host/sessionmethods.ts`](../../packages/sdk/src/host/sessionmethods.ts#L825-L833)).
A view whose count is not a positive integer gets `PAGE`, fifty turns ([`code://packages/sdk/src/sessions/paging.ts`](../../packages/sdk/src/sessions/paging.ts#L15-L27)).
`fetchTurns` pages older turns with `older` and sends them as `chat/turnsLoaded` ([`code://packages/sdk/src/host/sessionmethods.ts`](../../packages/sdk/src/host/sessionmethods.ts#L971-L991)).
The host's held chat state keeps every retained turn, and the cut is made per subscription ([`code://packages/sdk/src/host/snapshots.ts`](../../packages/sdk/src/host/snapshots.ts#L106-L119)).

**Retention.**
No cap on a chat's turns was found in the host: a search for turn limits, `splice` and `shift` on `turns` in `packages/sdk/src/host` found none.
A Claude session reads back every turn it ran, the turns before each compaction included ([`code://packages/agent-claude/src/transcript.ts`](../../packages/agent-claude/src/transcript.ts#L65-L67)).
When that earlier read fails, the session keeps only the turns from its last compaction ([`code://packages/agent-claude/src/transcript.ts`](../../packages/agent-claude/src/transcript.ts#L171-L187)).
A turn read back carries its summed `usage` and its `duration` ([`code://packages/agent-claude/src/transcript.ts`](../../packages/agent-claude/src/transcript.ts#L1017), [`code://packages/agent-claude/src/transcript.ts`](../../packages/agent-claude/src/transcript.ts#L1061)).
So a sum over the turns the host holds is complete, except after a failed earlier read.

**Per-turn figures.**
A turn has `duration`, `state` and `usage` with `inputTokens`, `outputTokens` and `cacheReadTokens` (`npm://@microsoft/agent-host-protocol@1.1.0`).
Its usage `_meta` adds `ahpd.cacheWriteTokens`, `ahpd.reasoningTokens`, `ahpd.cost` and `ahpd.connectors` where a backend reports them ([`code://docs/sdk/AHP.md`](../../docs/sdk/AHP.md#L320), [`code://packages/sdk/src/usage/meter.ts`](../../packages/sdk/src/usage/meter.ts#L95-L125)).
A resumed turn's usage and duration are merged across its runs before they are said ([`code://packages/sdk/src/host.ts`](../../packages/sdk/src/host.ts#L1039-L1051), [`code://packages/sdk/src/sessions/catalog.ts`](../../packages/sdk/src/sessions/catalog.ts#L210-L250)).
Every turn ending, `chat/turnComplete`, `chat/turnCancelled` or `chat/error`, passes through one branch of the host's dispatch ([`code://packages/sdk/src/host.ts`](../../packages/sdk/src/host.ts#L1088-L1092)).

**Where `_meta` is written.**
`describes` composes one `_meta` for a session from the backend's keys, the folder's facts, plugins, the sandbox and the host's own keys ([`code://packages/sdk/src/host/facts.ts`](../../packages/sdk/src/host/facts.ts#L782-L864)).
The same map goes into `SessionState`, into the `SessionSummary` row of a running session and into the row of a session nothing runs ([`code://packages/sdk/src/host/catalogue.ts`](../../packages/sdk/src/host/catalogue.ts#L1695-L1708)).
Every `session/metaChanged` is rewritten to carry that whole map ([`code://packages/sdk/src/host.ts`](../../packages/sdk/src/host.ts#L1171-L1181)).
The backend's keys, such as `ahpd.context` and `ahpd.account`, come from `agentMeta` ([`code://packages/sdk/src/host/facts.ts`](../../packages/sdk/src/host/facts.ts#L746-L761)).
The host's own keys today are `ahpd.owner`, `ahpd.pullRequests`, the origin keys and the sandbox keys.
`ChatState` has a `_meta`, but AHP has no action that changes it, so a figure that moves per turn cannot live there.

**A kept figure.**
A row's `changes` is the precedent: read where it moves, kept with `setChanges`, and read back for a row nothing runs ([`code://packages/sdk/src/types/sessions.ts`](../../packages/sdk/src/types/sessions.ts#L601-L619), [`code://packages/sdk/src/host/catalogue.ts`](../../packages/sdk/src/host/catalogue.ts#L1165-L1174)).
The file store writes one file per session in the sessions folder, after each change ([`code://packages/sdk/src/sessions/sessions.ts`](../../packages/sdk/src/sessions/sessions.ts#L753-L778)).
`changesetsAndMetaChanged` dispatches `session/metaChanged` only when the composed map moved ([`code://packages/sdk/src/host/catalogue.ts`](../../packages/sdk/src/host/catalogue.ts#L1040-L1052)).

**The clients.**
ahpw rewrites every chat subscribe to `view: { turns: 20 }` (`CHAT_VIEW_TURNS` in `src/bridges/chat-view.ts`).
Its header line and its Details call `figuresOf` on `chat.turns` and `chat.activeTurn`, and add `+` to the turn count when a cursor is left (`src/resources/sessions/HeaderInfo.tsx`).
`figuresOf` sums turns, cancelled turns, working time, fresh input, output, cached input, steps, tool calls and a per-tool list (`src/resources/sessions/figures.ts`).
ahpapp subscribes with no view and sums every retained turn of the one chat it holds (`src/session-analysis.ts`).
Its header says the protocol carries nothing per session, and that a figure nobody sent is `null`, not `0`.
ahpapp reads ahpd's keys under `ahpd.<name>` first and the bare name second (`src/ahpd-meta.ts`).

## Who writes

- **The main checkout `/github/ahpd`** holds uncommitted `.project` work: two briefs, an idea, a deleted idea and two problems. None touches a file this change touches.
- **`origin/main` at `e32fd1423`** is 47 commits past the commit checked here. It changes `host.ts`, `facts.ts`, `catalogue.ts`, `types/sessions.ts` and `sessions/sessions.ts`.
  `ea4b5d79d` (a plugin session is reserved before it starts) adds `creation` to the session store, beside the field this change adds.
  `865044a53` (artifact subscriptions) adds a line to `setArtifacts` in `facts.ts`, next to `describes`.
  `54a07b2d7`, `bfe4f61dd`, `5db3f2265`, `b055f1b08`, `6896028a2` and `96081843b` change `host.ts` away from the turn-ending branch.
  A plan from this brief starts from `origin/main` and takes the store's new fields as they stand there.
- **Open branches.** `fork/host-124-shell-integration` and `host/20261101-0329-maycxc-union` change `host.ts`, `snapshots.ts` and `catalogue.ts`; both date from October and have no worktree.
  No other branch with commits past `origin/main` touches these files.
- **ahpw** (`/github/ahpw`, `ed82491e1`): the session files read by this change are clean in every worktree.
- **ahpapp** (`/github/ahpapp`, `9aa314bfb`): the worktree `filter-search` has uncommitted edits to `src/session-analysis.ts`, on `chat/20261204-transcript-filter-and-search`.
  ahpapp's change to read the key lands after that work, or on top of it.

## The change

**The key.**
ahpd adds `ahpd.totals` to a session's `_meta`, composed in `describes`.
It is on `SessionState._meta` and on the `SessionSummary` row, so a list can show it too.
It costs one object per row, and the row already moves at each turn end.

**Its fields.**
Each is a number, and each counts every chat of the session, its workers' chats included.

| Field | What it counts |
|---|---|
| `turns` | Finished turns: complete, cancelled and failed. |
| `cancelled` | Turns that ended as `cancelled`. |
| `failed` | Turns that ended as `error`. |
| `workingMs` | The sum of the finished turns' `duration`. |
| `inputTokens` | The sum of `usage.inputTokens`, the uncached input. |
| `outputTokens` | The sum of `usage.outputTokens`. |
| `cacheReadTokens` | The sum of `usage.cacheReadTokens`. |
| `cacheWriteTokens` | The sum of `usage._meta['ahpd.cacheWriteTokens']`. |
| `reasoningTokens` | The sum of `usage._meta['ahpd.reasoningTokens']`. |
| `cost` | `{ amount, currency }`, the sum of `usage._meta['ahpd.cost']`. |
| `toolCalls` | Tool call parts in the finished turns. |
| `failedToolCalls` | Tool calls whose `success` is `false`. |
| `deniedToolCalls` | Tool calls `cancelled` with reason `denied`. |
| `steps` | One per turn message, and one per response part. |

A token field or `cost` is absent when no turn reported it, because a figure nobody sent is not `0`.
`cost` is absent when the turns name more than one currency.

**When it moves.**
It counts finished turns only, and moves once at each turn end, never during a turn.
A client that shows a live figure adds the `activeTurn` it holds, as ahpw and ahpapp already do.
At each turn end, the host folds the turns its held chat states keep into the session's totals.
A fold over the held turns is not an increment, so a resumed turn or a merged usage is never counted twice.
The host keeps the result, dispatches `session/metaChanged` when it moved, and marks the row dirty.

**Across a restart.**
The session store keeps the totals in the session's own file, with `totals(id)` and `setTotals(id, value)`, as it keeps `changes`.
A row of a session nothing runs reads the kept totals through `describes`.
A session with no kept totals gets them the first time its turns are read: when it is opened, or when `restoreSession` reads its transcript.
Until then its row carries no `ahpd.totals`.

**A client without the key.**
A client reads `ahpd.totals` when it is present, and shows it whatever window it loaded.
When the key is absent, the client sums the turns it loaded, as today.
It marks every summed figure as partial while `turnsNextCursor` is set, not only the turn count.
ahpw's `figuresOf` and `totalsOf`, and ahpapp's `summaryOf`, are the reads that change.
The per-tool list and the per-turn lines stay sums over loaded turns, marked partial in the same way.

**Docs.**
`docs/sdk/SESSIONS.md` names the key and its fields, beside `ahpd.pullRequests`.

## Answers

Softov answered the open points on 2026-12-04, or they are defaulted.

| Point | Answer | Source |
| --- | --- | --- |
| Workers' chats | Counted in the session's totals, and also given apart as `workers: { ... }` with the same fields. The host already walks each chat and knows a worker's chat by its origin, so the second sum costs little. | Softov, 2026-12-04: "It depends how much work we will need to do to achieve that... otherwise kept separate" |
| A truncated chat | The totals keep the work that removed turns did; the turn count follows the history. | Softov, 2026-12-04: "Keep what was spent" |
| A failed earlier read | The host keeps the larger of the kept and the folded totals. | (defaulted: a read that failed must not shrink a figure already shown) |
| A per-chat `chats` map | Not carried. A client sums the open chat from the turns it holds. | (defaulted: no client asks for it yet) |

## Open points

1. Not yet checked: whether the ACP, cofold and pi backends read back every turn and its usage after a restart.
2. Not yet checked: whether a Claude turn's usage already includes its workers' usage, which would count tokens twice in the session's figure.

