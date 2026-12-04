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

The Ag process contract and structured provider-error metadata need the architecture ruling.
An asynchronous event observer cannot guarantee that pause precedes admission of another queued message.
ACP has no `resumeTurn`, so marking an error resumable alone would leave its queue held.
The integration must prove real turn retry or another approved admission path before claiming automatic rotation.
User-owned record reads, plugin packaging and a confirmed-limit end-to-end fixture remain unproven.
