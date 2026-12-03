---
title: A listing hides what you cannot read
status: done
depends: [task-02-a-session-not-yours-needs-others.md]
layer: "sdk host"
refs:
  - "[code://packages/sdk/src/host/sessionmethods.ts#L1237-L1280](../../../../packages/sdk/src/host/sessionmethods.ts#L1237-L1280) - `listSessions` and its owner filter"
  - "[code://packages/sdk/src/host/routing.ts#L212-L225](../../../../packages/sdk/src/host/routing.ts#L212-L225) - `sessionVisible`"
  - "[code://packages/sdk/src/tools/session.ts#L687](../../../../packages/sdk/src/tools/session.ts#L687) - the `list_sessions` tool"
---

## Objective

`listSessions`, the root channel's session actions and the `list_sessions` tool show a caller only the sessions it may open.

## Files

- `UPDATE: packages/sdk/src/host/routing.ts:212-225` - `sessionVisible` asks `ownsSession` unless the caller holds `session:others`.
- `UPDATE: packages/sdk/src/host/sessionmethods.ts:1237-1280` - the listing drops the rows `sessionVisible` refuses.
- `UPDATE: packages/sdk/src/tools/session.ts:687` - the tool lists the rows its session's owner may open.
- `UPDATE: packages/sdk/test/owner-filter.test.ts` - the cases in *Validation*.

## Steps

1. Make `sessionVisible` answer false for a session the caller may not open.
2. Keep its older VS Code window checks as they are.
3. Drop those rows in `listSessions` before the cursor and the limit, as the owner filter does.
4. Drop `root/sessionAdded` and `root/sessionSummaryChanged` for such a session in `projectActionForClient`.
5. Filter the `list_sessions` tool's rows by the session owner's principal.

## Validation

- A `member` lists only their own, their team's and the host's sessions.
- An `admin` lists every session.
- A `member` gets no root action about another person's new session.
- A page of `listSessions` with a limit holds only visible rows.
- `node tools/test-run.mjs packages/sdk/test/owner-filter.test.ts` passes.

## Resume

- `sessionVisible` (routing.ts) asks `ownsSession` unless the caller holds `session:others`, gated on `ctx.options.users !== undefined` and skipping the root connection; the older VS Code window checks are unchanged.
- `listSessions` (sessionmethods.ts) already dropped rows through `sessionVisible` before the cursor and the limit, so it now hides a member's non-owned rows with no further change.
- The root session notifications (`root/sessionAdded`, `root/sessionSummaryChanged`, `root/sessionRemoved`) go through `projectNotificationForClient` (host.ts), which now asks `sessionVisible` for every connection, not only older VS Code windows. The plan named `projectActionForClient`; the notification path is the one these three use.
- The `list_sessions` tool filters its rows through a new `ToolCall.mayOpen(session)`, so `at.sessions()` stays the unfiltered catalogue the other tools resolve names against.
- `owner-filter.test.ts` gained the Validation cases; `sessiontools.test.ts` updated for the member's shorter listing and the tool's `mayOpen`.
- Review fix, 2026-12-02: a session's owner record goes before `root/sessionRemoved` is said, so `routing.ts` keeps, per connection, the sessions the owner rule showed it, and `removalVisible` lets their removal through. `bot-catalogue.test.ts` gives its left-behind chat an owner, since a member is listed only what she may open.
