---
title: A bot reads only its own sessions
domain: bots
status: planned
priority: high
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - "[code://packages/bot/src/plugin.ts#L801-L806](../../../../packages/bot/src/plugin.ts#L801-L806) - the `input_needed_set` ear, which reports a failed copy as \"was not shown\""
  - "[code://packages/bot/src/plugin.ts#L844-L870](../../../../packages/bot/src/plugin.ts#L844-L870) - the `turn_end` ear, whose sender-less branch reads the chat before `spoke`"
  - "[code://packages/bot/src/wake.ts#L349](../../../../packages/bot/src/wake.ts#L349) - `started`, the bot of each talk and of each older Back session"
  - "[code://packages/bot/src/wake.ts#L429-L445](../../../../packages/bot/src/wake.ts#L429-L445) - `filled`, which reads the Front and Back rows into `started` at load"
  - "[code://packages/bot/src/wake.ts#L636-L653](../../../../packages/bot/src/wake.ts#L636-L653) - `reach`, which reads the chat origins through `parentOf` and `front`"
  - "[code://packages/sdk/src/host/actions.ts#L198-L200](../../../../packages/sdk/src/host/actions.ts#L198-L200) - the refusal \"may not <grant> here\""
---

## Goal

The bot plugin reads no state of a session that is no bot's, and the daemon lists no problem for one.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `ec8d1b2b0`.

### Gaps

- The host raises `input_needed_set` and `turn_end` for every session of the daemon.
- On `input_needed_set`, `ask.asked` calls `reach`, which subscribes the session to read its chat origins.
- On a `turn_end` with no sender and no waiting Front turn, the ear reads the chat before `spoke` asks whose it is.
- The host refuses the bot a session it does not hold, with `plugin:bot may not session:state here` or `chat:turns`.
- Each refusal is a problem line, so a person's own Claude session adds one at each question and each background turn.
- Softov saw them grow after a restart, with no bot session started, on 2026-11-29.
- `started` already names every session of a bot: a talk when it is woken, and the Front and Back rows at load.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The wake answers `ours(session)` from `started`, after the rows at load are read | (defaulted: `started` is the one record of a bot's sessions) | 01 |
| `reach` and `spoke` return at once for a session that is not ours | (defaulted: both read the session before any other check) | 01 |
| The `turn_end` ear asks `ours` before it reads the chat | (defaulted: the read comes before `spoke`) | 01 |
| The fix is committed with a PR | Softov, 2026-11-30: "ok, commit and do the PR" | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-session-no-bot-holds-is-not-read](task-01-a-session-no-bot-holds-is-not-read.md) | implemented | - |

## Risks and tradeoffs

- A Back session that no row names is not answered. - A wake puts each talk in `started`, and `filled` reads the rows a restart left.

## Resume state

- **Done so far:** task 01 is built; see [implemented.md](implemented.md).
- **Next action:** CI on the PR, then Softov's review.
- **Open questions:** none.
- **Watch out for:** a new ear that reads a session must ask `ours` first.

## Final verification checklist

- [ ] After a restart, a question in a session that is no bot's adds no `bot:` problem line.
