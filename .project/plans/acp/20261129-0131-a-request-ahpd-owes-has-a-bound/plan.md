---
title: A request ahpd owes has a bound
domain: acp
status: active
priority: medium
created: 2026-11-29
revalidated: 2026-11-29
requires:
  - plans/acp/20261128-2009-a-quiet-acp-server-ends-its-turn/plan.md
refs:
  - git://bae7f6087 - the ahpd main the facts were checked at
  - git://f5f5fd99d - beorn's fork: a bound on each request the client owes, which this plan copies with a default of no bound
  - "[code://packages/agent-acp/src/connection.ts#L358-L387](../../../../packages/agent-acp/src/connection.ts#L358-L387) - every request the server sends ahpd: a permission, a question, a file and a terminal"
  - "[code://packages/agent-acp/src/plugin.ts#L211-L225](../../../../packages/agent-acp/src/plugin.ts#L211-L225) - the record fields of the silence bounds, the pattern for the new ones"
  - "[code://packages/agent-acp/src/session/opening.ts#L57](../../../../packages/agent-acp/src/session/opening.ts#L57) - `LIVE_KEYS`, where a bound a record changes is read again"
---

## Goal

A record can bound how long a request the ACP server sent ahpd stays unanswered, such as a permission nobody decides.
At the bound, ahpd answers the server with an error that names the request, and the agent goes on from it.
With no bound set, nothing expires, as today.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at ahpd `bae7f6087` and beorn's fork `e26825d9d`.

### Gaps

- No request the server sends ahpd has a time limit. A permission nobody answers holds the turn for as long as the server waits.
- `promptQuietMs` and `toolQuietMs` hold while a person is asked, so they do not end such a wait.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The bound is a record option, and its default is 0, no bound | Softov, 2026-11-29: "As configurable. default null / 0, do not expire." | 01 |
| The options are `toolRequestBoundMs`, for every request, and `toolRequestBounds`, a bound per protocol method that overrides it | (defaulted: beorn's names, so his records keep working) | 01 |
| At the bound, the request is answered with an ACP `RequestError` that names the method and the wait, and the turn goes on | git://f5f5fd99d | 01 |
| An expired question leaves the chat with `chat/inputCompleted` and `cancel`, and an expired permission with `chat/toolCallConfirmed`, `approved: false`, as refused by the host | Softov, 2026-11-29: "Take it off the chat" | 01 |
| A permission or a question the server withdraws with `$/cancel_request` leaves the chat the same way, so `permission` gets the request's signal too | Softov, 2026-11-29: "Yes, the same way" | 01 |
| One log line when a request expires | git://f5f5fd99d | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - an-owed-request-ends-at-its-bound](task-01-an-owed-request-ends-at-its-bound.md) | done | - |

## Risks and tradeoffs

- A person who answers after the bound finds the question gone. - The bound is off unless a record sets it.

## Resume state

- **Done so far:** task 01 on 2026-11-29. [implemented.md](implemented.md) holds the checks.
- **Next action:** the PR, and Softov's review.
- **Open questions:** none.
- **Watch out for:** beorn's fork has a last resort of 60 minutes over every clock. This plan does not add it.

## Final verification checklist

- [x] With no bound, an unanswered permission waits as today.
- [x] With a bound, it is answered with the error at the bound, and the turn ends normally.
- [x] A per-method bound overrides the record's.
- [ ] The agent-acp suite passes, and `check-windows` passes.
