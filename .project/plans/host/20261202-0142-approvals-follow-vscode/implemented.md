---
title: Approvals follow VS Code - implemented
date: 2026-12-02
refs:
  - git://789b2118414390fe06748aeff7a717d023b1e42c
  - "[code://packages/sdk/src/host/pendingcheck.ts](../../../../packages/sdk/src/host/pendingcheck.ts) - the check of waiting questions"
  - "[code://packages/sdk/src/host/permissions.ts](../../../../packages/sdk/src/host/permissions.ts) - the option order and the fetch grant"
---

ahpd's tool approvals now take the four fixes VS Code made after 0.16, as of `9f04a0193e28`.

## What was built

- [`code://packages/sdk/src/host/permissions.ts`](../../../../packages/sdk/src/host/permissions.ts) - the standard options list Allow Once, Allow in this Session, then Skip. A fetch grant and its label use `url.host`, so a port stays in the grant.
- [`code://packages/sdk/src/host/pendingcheck.ts`](../../../../packages/sdk/src/host/pendingcheck.ts) - a kept grant, Allow All, or a root, session or chat config change checks the waiting questions one at a time. It approves those the rules now allow, as `host_policy`.
- [`code://packages/sdk/src/host/spawn.ts`](../../../../packages/sdk/src/host/spawn.ts) - keeps each waiting question's approval request. A managed ask, an ask a person must answer, and a client tool's question stay waiting.
- The tool name an `Mcp(server/tool)` rule reads is the name less `mcp__<server>__`, so a tool whose name holds `__` matches.

## Verified

- [`code://packages/sdk/test/pending-approvals.test.ts`](../../../../packages/sdk/test/pending-approvals.test.ts) - new, five cases.
- [`code://packages/sdk/test/host-permissions.test.ts`](../../../../packages/sdk/test/host-permissions.test.ts) covers the option order and the fetch port.
- [`code://packages/sdk/test/permissionrules-mcp.test.ts`](../../../../packages/sdk/test/permissionrules-mcp.test.ts) covers the underscores.
- The sdk, agent-claude, agent-acp, server and computer suites pass. The option order was checked against VS Code at `9f04a0193e28`.

## Departures from the plan

- none.

## Left for later

- A grant kept before this change, such as `WebFetch(http://localhost)`, still matches the default port only.
