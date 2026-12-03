---
title: A host with no users file says so
domain: daemon
status: active
priority: low
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-each-access-decision-is-one-line/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/one-access-model-with-ask-rules-first.md
  - "git://0e696139c - beorn's fork: a host with no users file says at the start that it trusts every connection"
  - "[code://packages/server/src/commands/run.ts#L2356-L2404](../../../../packages/server/src/commands/run.ts#L2356-L2404) - the announcement; the `sign-in` line is left out with no users file, and nothing says why"
  - "[code://packages/server/src/commands/options.ts#L1684-L1728](../../../../packages/server/src/commands/options.ts#L1684-L1728) - `secret`, whose `from` says only where the token came from"
  - "[code://packages/sdk/src/host/gate.ts#L26-L27](../../../../packages/sdk/src/host/gate.ts#L26-L27) - with no user directory, no connection is held to a grant"
---

## Goal

A host with no users file says at the start that it trusts every connection with every grant.
Today the start only leaves out its `sign-in` line, which tells a reader nothing.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`. The brief this plan covers is in the first `git://` ref.

### Searches performed

- `rg "no token" packages/server/src/commands` - the two `from` lines, neither about people.

### Runtime path

```
runForeground -> users undefined -> announcement line -> stdout, and `ahpd status`
```

### Gaps

- No start line says that a host with no users file holds nobody to a grant.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A host with no users file says so at the start | Softov, 2026-12-01, in the brief | 01 |
| This part comes last of the three left | Softov, 2026-12-01: "Paths, lines, start line (Recommended)" | - |
| The line is its own line in the announcement, written only over a socket and over stdio alike | (defaulted: the other announcement lines are written both ways) | 01 |
| The words follow `git://0e696139c` | (defaulted: a port keeps his text) | 01 |

## Proposed architecture

- **Data flow** - `users === undefined` adds one line to the announcement.
- **Event flow** - none.
- **State flow** - none.
- **Layer responsibilities** - server: the line.
- **Source-of-truth files** - [`code://packages/server/src/commands/run.ts`](../../../../packages/server/src/commands/run.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the-start-says-it-trusts-everyone](task-01-the-start-says-it-trusts-everyone.md) | done | - |

## Risks and tradeoffs

- `daemon.ts` reads some announcement lines by pattern; a new line starts with its own word so none of them match it.

## Resume state

- **Done so far:** task 01, the start says it trusts everyone, and `ahpd status` says it again.
- **Next action:** Softov's review, then `implemented.md` and `status: built`.
- **Open questions:** none.
- **Watch out for:** `ahpd status` reads only the lines `daemon.ts` reads into the record, so the line has a field of its own there, `noAccessPolicy`.

## Final verification checklist

- [ ] A start with no users file prints the line; a start with one does not.
