---
title: A plugin session is reserved before it starts
domain: host
status: built
priority: low
created: 2026-11-29
revalidated: 2026-11-29
refs:
  - git://bae7f6087 - the ahpd main the facts were checked at
  - git://674a2e99a - beorn's branch `upstream/38201-host-session-store`, whose 10 commits this plan rebuilds on main's damaged-row design
  - git://c60e02019 - #473, main's design for a damaged session row, which the branch conflicts with in 9 places
  - "[code://packages/sdk/src/host/automations.ts#L849-L866](../../../../packages/sdk/src/host/automations.ts#L849-L866) - the start of a plugin's session, where `named` is called and a throw is only logged"
  - "[code://packages/sdk/src/host/automations.ts#L1238](../../../../packages/sdk/src/host/automations.ts#L1238) - `startForPlugin`"
  - "[code://packages/sdk/src/types/plugin.ts#L1280-L1306](../../../../packages/sdk/src/types/plugin.ts#L1280-L1306) - `startSession` and its `named` callback"
  - "[code://packages/sdk/src/types/sessions.ts#L233](../../../../packages/sdk/src/types/sessions.ts#L233) - `SessionStore`, which has no creation state and no write a caller can wait for"
  - "[code://packages/sdk/src/sessions/sessions.ts#L687](../../../../packages/sdk/src/sessions/sessions.ts#L687) - `fileSessions`"
---

## Goal

A session a plugin starts is made at most once, and its first prompt runs at most once, also across a crash.
The plugin saves its own record of the session before anything is made.
After a restart it finishes the same session under the same URI.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at ahpd `bae7f6087` and beorn's branch at `674a2e99a`.

### Gaps

- `named` is synchronous, and the host logs a throw in it and goes on.
- So a plugin that failed to save its record still gets a session.
- A session row holds nothing on how far its creation got, or on whether its first prompt was sent.
- Nothing resumes a creation that a crash cut, so a plugin that retries makes a second session.
- `SessionStore` has no write that a caller can wait for before it acts outside.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Rebuild beorn's reservations on main's damaged-row design, not merge his branch | Softov, 2026-11-29: "Plan now, build after 0.16.0" | 01, 02, 03 |
| Built after 0.16.0 | Softov, 2026-11-29, the same answer | 01, 02, 03 |
| `named` may answer a promise; the host waits for it, and a rejection stops the start before any backend runs | git://674a2e99a | 02 |
| A session row keeps its creation phase, `reserved`, `admitted` or `complete`, its first prompt's state, and the request | git://674a2e99a, `SessionCreation` | 01 |
| `SessionStore.commit(id)` answers once the row is on disk, and a phase moves only after its commit | git://674a2e99a | 01, 02 |
| `startSession({ owner, resume: uri })` finishes a reserved session for its owner alone, never makes a new URI, and never sends a first prompt that may have gone | git://674a2e99a | 03 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-session-row-keeps-its-creation](task-01-a-session-row-keeps-its-creation.md) | done | - |
| [02 - a-plugin-start-is-reserved-first](task-02-a-plugin-start-is-reserved-first.md) | done | 01 |
| [03 - an-owner-resumes-a-reserved-start](task-03-an-owner-resumes-a-reserved-start.md) | done | 02 |

## Risks and tradeoffs

- A store written outside ahpd must add `creation`, `setCreation` and `commit`. - The release notes say so, and `memorySessions` and `fileSessions` both have them.
- The plan changes the session start that every plugin uses. - It is built after 0.16.0, and the automations suite runs with the sdk suite.

## Resume state

- **Done so far:** tasks 01, 02 and 03, merged as #671. `implemented.md` was written when Softov accepted the plan as built on 2026-12-11.
- **Next action:** none; the plan is `built`.
- **Open questions:** none.
- **What moved since 2026-11-29:** beorn's patches no longer applied to main, so the reservations were ported by hand onto #473's damaged-row design in `fileSessions` (`load` marks an unreadable `creation` as damaged, `commit` writes one row and rejects on a damaged id). The start code in `automations.ts` moved from the lines the refs name: `beginSession` takes `named`, `reserve` and a fixed URI, and `beginPluginSession` and `resumeReserved` sit near the end of the file. `lifecycle.ts` keeps a reserved row when the backend fails and reuses its default chat on a resume.
- **Watch out for:** the branch's own unreadable-row commits are #473's work already. Only the reservations were taken from it. A naming callback must not await a resume of its own session: the resume waits for the start that is inside that callback.

## Final verification checklist

- [ ] A `named` that rejects makes no backend.
- [ ] A crash between the reservation and the first prompt, then a resume, gives one session and one first prompt.
- [ ] A resume by anyone but the owner is refused.
- [ ] The sdk and computer suites pass, and `check-windows` passes.
