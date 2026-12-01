---
title: A catalog case keeps its rows
domain: acp
status: planned
priority: high
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - git://7e6df0717 - the last commit that holds the problem `an-acp-catalog-case-lists-a-folder-twice-on-windows.md`, with its sightings
  - "[code://packages/agent-acp/test/agent-acp-catalog.test.ts#L974-L986](../../../../packages/agent-acp/test/agent-acp-catalog.test.ts#L974-L986) - `record`, which makes the case's agent"
  - "[code://packages/agent-acp/test/agent-acp-catalog.test.ts#L1013-L1024](../../../../packages/agent-acp/test/agent-acp-catalog.test.ts#L1013-L1024) - the case that lists `a` again"
  - "[code://packages/agent-acp/src/catalog.ts#L148-L166](../../../../packages/agent-acp/src/catalog.ts#L148-L166) - `FIND_FRESH`, the 2 s window a find's rows answer the finds after it"
  - "[code://packages/agent-acp/src/catalog.ts#L193-L200](../../../../packages/agent-acp/src/catalog.ts#L193-L200) - `sharedRead`, which reads `findFreshMs` before `FIND_FRESH`"
  - "[code://packages/agent-acp/test/agent-acp-catalog.test.ts#L1168-L1174](../../../../packages/agent-acp/test/agent-acp-catalog.test.ts#L1168-L1174) - the case that sets `findFreshMs`, the pattern to follow"
---

## Goal

The case `finds a session recorded in another folder by listing that folder` passes on a busy Windows runner.
It checks that a find reuses the rows of the record's own listing, and not how long they are kept.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `7fe4ca211`.

### Gaps

- The case runs three finds. The third one expects the rows of the first one, which are kept for `FIND_FRESH`, 2 s.
- The second find lists `tree` on a new connection, because the listing connection closes once a read is done. It starts the fixture as a new node process.
- On a busy Windows runner the first find's rows are more than 2 s old at the third find, so it lists `a` again.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The case's record sets `findFreshMs` to 60 s, and `FIND_FRESH` stays 2 s | (defaulted: the case checks the reuse and not the window, and the window has its own case) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-case-keeps-its-rows-for-60-s](task-01-the-case-keeps-its-rows-for-60-s.md) | implemented | - |

## Risks and tradeoffs

- A slower runner than 60 s per case fails the case. - Its budget fails it first.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** `check-windows` on the PR, then Softov's review.
- **Open questions:** none.
- **Watch out for:** the first case of the block shares `record`, and keeps the window it has.

## Final verification checklist

- [ ] `check-windows` passes on the fix's PR.
