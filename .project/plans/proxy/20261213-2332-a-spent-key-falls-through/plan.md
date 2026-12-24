---
title: A spent key falls through
domain: proxy
status: built
priority: high
created: 2026-12-13
revalidated: 2026-12-13
requires: []
changes:
  - specs/http-api-and-proxy.md
  - specs/agent-backends.md
refs:
  - https://github.com/ahpio/ahpd/issues/740 - the issue: an OpenRouter key at its own limit ends the call instead of falling through
  - https://openrouter.ai/docs/api-reference/errors - OpenRouter's 402 for no credits, and 403 with `error.metadata.limit_source` and `resets_at` for a key's own limit
  - https://docs.claude.com/en/api/errors - Anthropic's 402 is `billing_error`
  - "[code://packages/server/src/proxy/listener.ts#L501](../../../../packages/server/src/proxy/listener.ts#L501) - `spentUntil`, which reads a spent refusal and its time"
  - "[code://packages/server/src/proxy/listener.ts#L818](../../../../packages/server/src/proxy/listener.ts#L818) - `restingUntil`, the spent connectors of this listener"
  - "[code://packages/server/src/proxy/listener.ts#L977-L1025](../../../../packages/server/src/proxy/listener.ts#L977-L1025) - the candidate loop's spent and key refusals"
  - "[code://packages/agent-claude/src/logins.ts#L116-L125](../../../../packages/agent-claude/src/logins.ts#L116-L125) - `FAILOVER` and `SPENT_REST_MS`"
  - "[code://packages/agent-claude/src/session/logins.ts#L238-L241](../../../../packages/agent-claude/src/session/logins.ts#L238-L241) - the rest a `billing_error` gets"
---

## Goal

A connector whose key has spent its credit does not end a call that another connector can serve.
The model gateway sends the call to the next candidate and rests the spent connector.
The Claude logins pool moves a turn that failed with `billing_error` to the next login, and rests the spent one.

## Reconnaissance

The files read are the `refs` in the frontmatter, each with its note.

### Runtime path

- The candidate loop in `listener.ts` went to the next candidate on no connection, a 429 or a 5xx.
- A 401 or 403 was a refused key: the host's 502 under `hostError`, or the provider's answer under `passthrough`, and no other candidate.
- OpenRouter answers a key at its own limit with a 403 that carries `error.metadata.limit_source`, so #740's call ended there.
- The Claude logins pool listed `billing_error` among the errors that end the turn.

### Gaps

- No refusal said a key had spent its credit, and no connector was kept out after one.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The gateway falls through on a spent key and rests the spent connector, and the Claude logins pool moves on at `billing_error` | Softov, 2026-12-13: "1 both" | 01, 02 |
| A spent connector is tried last while it rests, not left out | Softov, 2026-12-13: "2 yes" | 01 |
| It ships in 0.17.0-rc.2 | Softov, 2026-12-13: "3 I think on rc.2" | 03 |
| A spent key is a 402, or a 401 or 403 with a non-empty `error.metadata.limit_source` | (defaulted: OpenRouter's documented shape; a 401 or 403 without it stays a refused key) | 01 |
| The rest ends at `resets_at`, then `retry-after`, then 15 minutes | (defaulted: the provider's own time first) | 01, 02 |
| When every connector is spent the caller gets 402 `billing_error` with a `retry-after` | (defaulted: Anthropic's type for a 402) | 01 |

## Proposed architecture

- **Data flow** - `spentUntil` reads the held refusal body and headers. A spent refusal adds the connector to a map of rests.
- **State flow** - The rests live in the listener's memory, so a restart clears them. An answer from the connector ends its rest.
- **Layer responsibilities** - `packages/server` owns the gateway. `packages/agent-claude` owns the logins pool and its `Rests`.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - the gateway falls through on a spent key](task-01-the-gateway-falls-through-on-a-spent-key.md) | done | - |
| [02 - a spent Claude login is left for the next](task-02-a-spent-claude-login-is-left-for-the-next.md) | done | - |
| [03 - the docs say a spent key falls through](task-03-the-docs-say-a-spent-key-falls-through.md) | done | 01, 02 |

## Risks and tradeoffs

- A provider that answers 402 for something other than credit rests a connector for 15 minutes. Its calls still go to it after every other one.
- The Responses relay for `openai-responses` serves one connector and keeps its 502 for a 401 or 403.

## Resume state

- **Done so far:** tasks 01 to 03, 2026-12-13, merged in #741 on 2026-12-14 for 0.17.0-rc.2.
- **Next action:** none, the plan is built.
- **Open questions:** none.
- **Departures:** none.

## Final verification checklist

- [x] An OpenRouter 403 with `limit_source` and a 402 go to the next connector, and the log says `spent until`.
- [x] A resting connector is tried last until `resets_at`, `retry-after` or 15 minutes.
- [x] A 403 with no limit still answers the host's 502 and tries nothing else.
- [x] Every connector spent answers 402 `billing_error` with a `retry-after`, and `passthrough` streams the provider's answer.
- [x] A Claude turn that fails with `billing_error` runs on the next login, and the spent login rests.
- [x] The server proxy suites and the agent-claude logins suite pass, and the typecheck is clean.
