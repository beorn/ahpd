---
title: The MCP proxy lets go of every call
domain: acp
status: planned
priority: medium
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - https://github.com/ahpio/ahpd/issues/287#issuecomment-7283921627 - beorn's review of 2026-11-30, the four #531 findings
  - "[code://packages/sdk/src/tools/server.ts#L282-L299](../../../../packages/sdk/src/tools/server.ts#L282-L299) - the upstream `fetch`, with no time limit"
  - "[code://packages/sdk/src/tools/server.ts#L336-L345](../../../../packages/sdk/src/tools/server.ts#L336-L345) - `flush` alone removes the call from `inflight`"
  - "[code://packages/agent-acp/src/session/opening.ts#L211-L252](../../../../packages/agent-acp/src/session/opening.ts#L211-L252) - `holdCall` returns on no token and leaves the part `auth-required`"
  - "[code://packages/sdk/src/tools/mcpserver.ts#L15-L27](../../../../packages/sdk/src/tools/mcpserver.ts#L15-L27) - `extra` is spread after the identity fields"
  - plans/acp/20261129-0949-an-acp-agent-reaches-mcp-through-the-host/plan.md - the plan that built the proxy
---

## Goal

The host's MCP proxy lets go of a call however it ends.
A call whose sign-in never came stops showing the sign-in.
A server's identity is the one the host gives it.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `1eb903fb9`.

### Gaps

- `TransformStream({ flush })` runs `flush` on a clean end only. A response that errors or is cancelled stays in `proxied.inflight` until the endpoint closes.
- The upstream `fetch` and its body have no time limit.
- When `waitForToken` answers nothing, `holdCall` returns without `chat/toolCallAuthResolved` and leaves `auth-required` and `auth` on the part.
- `mcpServerCustomization` lets `extra` replace `type`, `id`, `name` and `uri`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fix every real finding of beorn's review before 0.16.0 | Softov, 2026-11-30: "All real ones before 0.16.0" | 01, 02, 03 |
| The upstream call takes `clientToolTimeoutMs` as its limit | (defaulted: the limit a client's tool call already has) | 01 |
| A held call that gets no token says `chat/toolCallAuthResolved` and goes back to `running` | (defaulted: the call then fails as the server reports it) | 02 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - a-proxied-call-ends-on-any-end](task-01-a-proxied-call-ends-on-any-end.md) | implemented | - |
| [02 - a-lapsed-sign-in-leaves-the-call](task-02-a-lapsed-sign-in-leaves-the-call.md) | implemented | - |
| [03 - a-server-keeps-the-hosts-identity](task-03-a-server-keeps-the-hosts-identity.md) | implemented | - |

## Risks and tradeoffs

- An upstream call that is slower than `clientToolTimeoutMs` fails. That limit is already what a client's tool call has.

## Resume state

- **Done so far:** tasks 01, 02 and 03 are implemented. A proxied call leaves `inflight` on a clean end, an error and a cancel, and is aborted past `clientToolTimeoutMs`. A held call whose token wait ends with nothing says `chat/toolCallAuthResolved` and loses `auth`. A customization keeps the host's `type`, `id`, `name`, `uri` and `state`.
- **Next action:** review the three tasks, then merge the branch.
- **Open questions:** none.
- **Watch out for:** the timeout bounds the whole proxied call, a long-lived `GET` stream included.

## Final verification checklist

- [x] An errored and a cancelled response leave `inflight` empty.
- [x] A held call whose token wait ends with nothing shows no sign-in.
