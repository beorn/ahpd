---
title: A blind bot sees no other bot
domain: bots
status: built
priority: high
created: 2026-12-22
revalidated: 2026-12-22
refs:
  - "https://github.com/ahpio/ahpd/issues/780 - the report: one owner's bots are one person to the session tools"
  - "git://759ff8616 - where the session tools came to open a session by ownership"
  - "git://a628e2f01 - where a bot's private session came to act for its owner, in 0.17.0, which made one owner's bots one person to the session tools"
  - "[code://packages/sdk/src/host/owners.ts#L169-L172](../../../../packages/sdk/src/host/owners.ts#L169-L172) - `ownsOrActsFor`, which counts a session that acts for the caller as the caller's"
  - "[code://packages/sdk/src/host/tooling.ts#L2128-L2153](../../../../packages/sdk/src/host/tooling.ts#L2128-L2153) - `seatShut`, the new check"
  - "[code://packages/sdk/src/host/tooling.ts#L2843-L2856](../../../../packages/sdk/src/host/tooling.ts#L2843-L2856) - `mayOpen` of a session's tool call, next to the group `shutTo` check"
  - "[code://packages/sdk/src/tools/session.ts#L467](../../../../packages/sdk/src/tools/session.ts#L467) - `reaches`, which every session tool asks"
  - "[code://packages/bot/src/plugin.ts#L696-L706](../../../../packages/bot/src/plugin.ts#L696-L706) - `seat`, which sets a bot's `reaches` on the host"
  - "[code://packages/bot/src/bottools.ts#L32-L34](../../../../packages/bot/src/bottools.ts#L32-L34) - `FIELDS`, the fields `bot_update` takes, without `reaches`"
---

## Goal

A bot's private session opens only its own sessions in the host's session tools, and what its `reaches` names.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `c0c4f47e6`.

### Gaps

- A bot's private session acts for its owner, and its tool calls are checked as that owner.
- `ownsOrActsFor` counts a session that acts for the caller as the caller's.
- So two bots of one owner open each other's sessions, and both open the owner's own.
- Nobody chose this: the 0.17.0 plan asked only whose grants the private session acts within.
- The private session already speaks for the participant `bot:<slug>`, and the sessions it starts keep it.

## Answers

| What | Source | Task |
| --- | --- | --- |
| A bot opens no session of its owner's other bots, and none of its owner's own, unless the owner says so | Softov, 2026-12-22: "But I did not choose to allow the bot to do that stuff" | 01 |
| No shared pool where bots see each other both ways | Softov, 2026-12-22: "I did not asked for that feature where every bot sees every bot where sharing", and chose "Drop it from #782" | 01 |
| A per-bot setting opens what a bot works on alone, one way | Softov, 2026-12-22: "major work from the bot will be automatically... Why it does not have like a config onto the bot that allow it", then "ok. do it on 782" | 01 |
| The setting is `reaches`, a list of `owner` and `bot:<slug>` | (defaulted: one list names both kinds of target, as `tools` names tools) | 01 |
| `owner` opens the owner's own sessions and nobody else's, though the owner holds `session:others` | (defaulted: the narrower reading of "the owner's sessions") | 01 |
| `bot:<slug>` opens only a bot of the same owner | (defaulted: a bot of another owner is another person's) | 01 |
| A person's write sets `reaches`, and `bot_update` does not take it | (defaulted: a bot that widened its own reach would give itself what its owner did not) | 01 |
| The host holds a seat as reaching nothing until its plugin sets it, and keeps what it is told in memory | (defaulted: a seat not set yet, after a restart, stays shut) | 01 |
| A session tool refused a session it named writes one `access deny` line, for a seat and for another owner | Softov, 2026-12-22: "The access deny is interesting to have." | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-blind-seat-is-shut-out](task-01-a-blind-seat-is-shut-out.md) | done | - |

## Risks and tradeoffs

- After a restart, a bot reaches only its own sessions until its store loads. - The plugin sets `reaches` before any private session wakes.
- An existing bot that read or drove other sessions on its own stops. - Its owner names what it needs in `reaches`.
- This check does not hold a Back in a person's talk. - That Back acts as the person, who is in the talk.
- A refusal says `session:others`, which does not say that the bot's reach is why.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** Softov's review of PR #782.
- **Open questions:** the manager hierarchy is its own plan; see *Left for later* in [implemented.md](implemented.md).
- **Watch out for:** a new host tool that reads another session must ask `mayOpen`.

## Final verification checklist

- [ ] Two bots of one owner with no `reaches`: neither lists nor reads the other's private session on a live daemon.
- [ ] A bot with `reaches: [owner]`, woken by an automation, reads its owner's session on a live daemon.
