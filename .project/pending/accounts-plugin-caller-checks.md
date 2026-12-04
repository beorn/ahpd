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
The plugin integration must still prove the profile replacement before claiming automatic rotation.
User-owned record reads, plugin packaging and a confirmed-limit end-to-end fixture remain unproven.
