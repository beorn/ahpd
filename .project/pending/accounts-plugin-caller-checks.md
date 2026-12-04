---
title: Accounts plugin caller checks
refs:
  - "[code://packages/sdk/test/agents-channel.test.ts](../../packages/sdk/test/agents-channel.test.ts) - plugin authority and retained handoff"
  - "[code://packages/agent-acp/src/session.ts](../../packages/agent-acp/src/session.ts) - native-session resume lacks turn retry"
  - "[code://packages/sdk/src/host/chatactions.ts](../../packages/sdk/src/host/chatactions.ts) - an errored turn needs resumeTurn"
---

# Accounts plugin caller checks

The accounts caller belongs beside the existing services plugin.
It uses Ag's existing account chooser and the host's record operations.
The local fixture is authorized under hh issue 40639; fork publication remains held.

## Checked

The existing retained-session case now uses a plugin principal through the host connection.
A host record is readable with `agent:list`.
A write without `agent:host` fails and leaves the record unchanged.
With `agent:list`, `agent:put` and `agent:host`, pause, revision-checked replacement and enable use the existing methods.
A refused native resume preserves the pause, native session and two queued messages.
A successful retry completes those messages once, in order.
No live grant, account or credential changed.

## Still open

The architecture ruling approves Ag's read-only handover command and the `ag.acpError` metadata key.
The ACP bridge now preserves only the confirmed limit code and discriminator.
Its existing `resumeTurn` contract retries the same turn on the native conversation.
The confirmed error holds queued messages until that retry completes.
The real ACP fixture verifies retry order and the original turn identity.
The plugin integration verifies profile replacement through its granted host connection.
The ACP transcript retains confirmed failure metadata when the old backend closes.
The fixture observes one native conversation, the same failed turn retried, then one queued message.
The Ag process returns a fixed choice in this fixture; the complete installed Ag path remains unchecked.
The plugin uses explicit current account arguments and verifies the declared profile root through Ag.
An initial automatic selection does not prove the active account, so that configuration remains unsupported.
User-owned record reads and the complete installed Ag-to-host fixture remain unproven.
