---
title: The docs say a spent key falls through
status: done
depends:
  - task-01-the-gateway-falls-through-on-a-spent-key.md
  - task-02-a-spent-claude-login-is-left-for-the-next.md
layer: "docs"
refs:
  - "[code://docs/server/GATEWAY.md](../../../../docs/server/GATEWAY.md) - *When a provider fails* and the refusal table"
  - "[code://packages/agent-claude/README.md](../../../../packages/agent-claude/README.md) - *Several logins*"
  - "[code://docs/updates/v0_17.md](../../../../docs/updates/v0_17.md) - the 0.17 notes"
---

## Objective

The docs, the specs and the 0.17.0-rc.2 notes say a spent key falls through and rests.

## Files

- `UPDATE: docs/server/GATEWAY.md` - *When a provider fails*, the 402 row and *Key refusals*.
- `UPDATE: packages/agent-claude/README.md` - the `billing_error` failover.
- `UPDATE: docs/updates/v0_17.md` - *Model gateway* and *Claude logins* under rc.2.
- `UPDATE: .project/specs/http-api-and-proxy.md` - the spent scenario.
- `UPDATE: .project/specs/agent-backends.md` - `billing_error` in the failover.

## Steps

1. Write each file's lines.

## Validation

- `lint-prose.mjs` passes on the plan and the specs.

## Resume

Done.
