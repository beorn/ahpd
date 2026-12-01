---
title: Every ACP call has a bound
domain: acp
status: planned
priority: high
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - https://github.com/ahpio/ahpd/issues/287#issuecomment-7283921627 - beorn's review of 2026-11-30, the #506, #518, #511 and #512 findings
  - "[code://packages/agent-acp/src/session/turn.ts#L62-L69](../../../../packages/agent-acp/src/session/turn.ts#L62-L69) - a person holds the silence, a host call does not"
  - "[code://packages/agent-acp/src/session/opening.ts#L455-L465](../../../../packages/agent-acp/src/session/opening.ts#L455-L465) - `quietly`, the opening's bound"
  - "[code://packages/agent-acp/src/session/opening.ts#L564](../../../../packages/agent-acp/src/session/opening.ts#L564) - `authenticate`, with no bound"
  - "[code://packages/agent-acp/src/session/config.ts#L380-L545](../../../../packages/agent-acp/src/session/config.ts#L380-L545) - the `set*` calls, with no bound"
  - "[code://packages/agent-acp/src/catalog.ts#L480-L590](../../../../packages/agent-acp/src/catalog.ts#L480-L590) - `initialize` and `session/load` of a listing, with no bound"
  - "[code://packages/agent-acp/src/catalog.ts#L815-L840](../../../../packages/agent-acp/src/catalog.ts#L815-L840) - `session/list`, with no bound"
  - "[code://packages/agent-acp/src/session/handlers.ts#L755-L775](../../../../packages/agent-acp/src/session/handlers.ts#L755-L775) - a withdrawn permission is said `denied` by `host_policy`"
  - "[code://packages/agent-acp/src/catalog.ts#L181](../../../../packages/agent-acp/src/catalog.ts#L181) - `foundIn`, kept per folder"
  - "[code://packages/agent-acp/src/mapping.ts#L64-L68](../../../../packages/agent-acp/src/mapping.ts#L64-L68) - `glossOf` answers `\"\"` for a blank title"
  - plans/acp/20261128-2009-a-quiet-acp-server-ends-its-turn/plan.md - the plan that built the silence bounds
---

## Goal

No call to an ACP server waits without a bound.
A call the host is answering does not count as the server's silence.
A turn can have a total limit.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `1eb903fb9`.

### Gaps

- Only a pending permission or question holds the silence of a turn.
- A terminal wait, a file call or a client tool call that the host answers counts as silence. A quiet command longer than `toolQuietMs` fails the turn.
- `authenticate`, the `set*` calls of `config.ts`, and `initialize`, `session/load` and `session/list` in `catalog.ts` have no bound.
- A server that keeps writing and never ends its turn runs until a person stops it.
- A permission withdrawn by a timeout or by the server's `$/cancel_request` is said `denied` by `host_policy`.
- `foundIn` keeps one entry per folder until its record is dropped.
- A tool title of blanks gives the call the name `""`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fix every real finding of beorn's review before 0.16.0 | Softov, 2026-11-30: "All real ones before 0.16.0" | 01, 02, 03, 04, 05 |
| A record option `turnLimitMs`, 0 by default, which is no limit | Softov, 2026-11-30: "A setting, off by default" | 03 |
| A request the host is answering for the server holds the silence, as a person does | (defaulted: the server is waiting on the host) | 01 |
| Each unbounded call takes the opening's bound, `openingQuietMs` | (defaulted: the bound every other opening call has) | 02 |
| A withdrawn permission is said `skipped`, with no `host_policy` source | (defaulted: `skipped` is AHP's `ToolCallCancellationReason` for a call nobody refused) | 04 |
| A `foundIn` entry is dropped when its read expires | (defaulted: the entry is a cache) | 05 |
| A blank title falls back to the tool's name, then its id | (defaulted: the fallback `handlers.ts` uses for a permission) | 05 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-host-call-holds-the-silence](task-01-a-host-call-holds-the-silence.md) | implemented | - |
| [02 - every-opening-call-has-a-bound](task-02-every-opening-call-has-a-bound.md) | implemented | - |
| [03 - a-turn-can-have-a-limit](task-03-a-turn-can-have-a-limit.md) | implemented | - |
| [04 - a-withdrawn-question-is-skipped](task-04-a-withdrawn-question-is-skipped.md) | implemented | - |
| [05 - small-acp-fixes](task-05-small-acp-fixes.md) | implemented | - |

## Risks and tradeoffs

- A host call that never ends holds a turn. The client tool call has `clientToolTimeoutMs`, and a terminal wait ends with its command.

## Resume state

- **Done so far:** every task is built. 01 holds the silence for a host call. 02 bounds every opening call. 03 gives a turn a limit. 04 skips a withdrawn question. 05 makes the small fixes.
- **Next action:** none; write `implemented.md` and hand the plan over.
- **Open questions:** none.
- **Watch out for:** `toolRequestBoundMs` stays 0 by default; this plan does not change it.

## Final verification checklist

- [ ] A terminal command quiet for longer than `toolQuietMs` does not fail its turn.
- [ ] Each call in *Gaps* fails after `openingQuietMs` against a server that never answers it.
- [ ] A turn with `turnLimitMs` set fails at the limit while the server keeps writing.
