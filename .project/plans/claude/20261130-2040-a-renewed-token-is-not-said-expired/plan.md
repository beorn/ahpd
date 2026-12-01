---
title: A renewed token is not said expired
domain: claude
status: planned
priority: medium
created: 2026-11-30
revalidated: 2026-11-30
refs:
  - https://github.com/ahpio/ahpd/issues/287#issuecomment-7283921627 - beorn's review of 2026-11-30, the #513 and #520 finding
  - "[code://packages/sdk/src/host/handshake.ts#L214-L236](../../../../packages/sdk/src/host/handshake.ts#L214-L236) - `expireToken` deletes the token, then awaits the server"
  - "[code://packages/sdk/src/host/handshake.ts#L243-L255](../../../../packages/sdk/src/host/handshake.ts#L243-L255) - `expiredOnServer` drops a chat's error"
  - "[code://packages/sdk/src/sessions/nested.ts#L1828-L1833](../../../../packages/sdk/src/sessions/nested.ts#L1828-L1833) - a renewal settles the pending expiry with false"
  - plans/claude/20261128-2009-an-mcp-sign-in-follows-its-token/plan.md - the plan that built token expiry
---

## Goal

A client that renews a token during its expiry gets no `auth/required` with reason `expired`.
The host logs a chat that fails to take an expiry.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `1eb903fb9`.

### Gaps

- `expireToken` deletes the token and awaits `expiredOnServer`. A renewal in that time settles the expiry with `false`, and the host still says `expired`.
- `expiredOnServer` reads a chat's error as `false` and logs nothing.

## Answers

| What | Source | Task |
| --- | --- | --- |
| Fix every real finding of beorn's review before 0.16.0 | Softov, 2026-11-30: "All real ones before 0.16.0" | 01 |
| Check `connection.tokens.has(key)` before saying `expired` | (defaulted: beorn's fix) | 01 |

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - an-expiry-checks-for-a-renewal](task-01-an-expiry-checks-for-a-renewal.md) | implemented | - |

## Risks and tradeoffs

- None known.

## Resume state

- **Done so far:** task 01 built, its suite and typecheck green.
- **Next action:** none; every task is implemented.
- **Open questions:** none.
- **Watch out for:** nothing.

## Final verification checklist

- [x] A renewal during the expiry's await sends no `auth/required`.
