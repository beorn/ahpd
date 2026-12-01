---
title: A dead server ends its turns
domain: acp
status: planned
priority: high
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - https://github.com/ahpio/ahpd/issues/287#issuecomment-7283921627 - beorn's review of 2026-11-30, the #507 and #516 findings
  - "[code://packages/agent-acp/src/session/handlers.ts#L225-L227](../../../../packages/agent-acp/src/session/handlers.ts#L225-L227) - an update is read by its ACP session id alone"
  - "[code://packages/agent-acp/src/session/opening.ts#L672-L717](../../../../packages/agent-acp/src/session/opening.ts#L672-L717) - the handlers a connection gets, and `connection.ended`"
  - "[code://packages/agent-acp/src/session/turn.ts#L75-L89](../../../../packages/agent-acp/src/session/turn.ts#L75-L89) - `stoppable`"
  - "[code://packages/agent-acp/src/session/turn.ts#L198-L215](../../../../packages/agent-acp/src/session/turn.ts#L198-L215) - `openOwnTurn`"
  - "[code://packages/agent-acp/src/session/turn.ts#L259-L267](../../../../packages/agent-acp/src/session/turn.ts#L259-L267) - `sendMessage` ends the agent's own turn"
  - "[code://packages/agent-acp/src/session/turn.ts#L600-L618](../../../../packages/agent-acp/src/session/turn.ts#L600-L618) - only the prompt is watched with `stoppable`"
  - plans/acp/20261128-2009-a-stopped-acp-turn-ends/plan.md - the plan that built the stop's grace
---

## Goal

A turn of an ACP agent always ends: after a stop, and after its server dies.
A long tool call stays in one turn of the agent's own.
A server that is closing opens no new turn.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `1eb903fb9`.

### Gaps

- After `StopGraceEnded`, a late update from the closing server passes the session id check and opens an agent's own turn. With `ctx.live` unset, nothing ends that turn.
- `connection.ended` clears `ctx.live` and `ctx.opening` and leaves an open agent's own turn open.
- `stoppable` watches the prompt only. A stop during a hung opening or `changeModel` waits for `openingQuietMs`, 60 s.
- A turn ended by the grace logs nothing.
- `openOwnTurn` always uses `ownTurnQuietMs`, 30 s, even while a tool call is open, so a longer tool call splits into turns.
- `turn-${Date.now()}` gives two own turns in one millisecond the same id.
- `sendMessage` ends an agent's own turn without waiting for `ctx.keeping`, so a stored attachment can be lost.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fix every real finding of beorn's review before 0.16.0 | Softov, 2026-11-30: "All real ones before 0.16.0" | 01, 02, 03 |
| A turn id is `turn-` and a random UUID | (defaulted: the ids every other turn of the host uses) | 03 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-closing-server-opens-no-turn](task-01-a-closing-server-opens-no-turn.md) | implemented | - |
| [02 - a-stop-holds-the-opening-too](task-02-a-stop-holds-the-opening-too.md) | implemented | - |
| [03 - an-own-turn-reads-its-open-tool](task-03-an-own-turn-reads-its-open-tool.md) | implemented | - |

## Risks and tradeoffs

- An update a dying server sends after the stop is dropped. The turn already ended as cancelled.

## Resume state

- **Done so far:** tasks 01, 02 and 03 are implemented. See [implemented.md](implemented.md).
- **Next action:** review the branch `acp/20261130-2040-a-dead-server-ends-its-turns`.
- **Open questions:** none.
- **Watch out for:** the handlers are the session's, not the connection's; the check has to name the connection.

## Final verification checklist

- [ ] An update after `StopGraceEnded` opens no turn.
- [ ] A server that dies during an agent's own turn ends that turn.
- [ ] A stop during a hung opening ends the turn after `stopGraceMs`.
