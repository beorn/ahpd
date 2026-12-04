---
title: The host serves TCP channels - deferred
date: 2026-12-02
---

The hand check needs Softov and a 1.148 window, and the grant change needs a decision.

| What | Why it waits | Where it goes |
| --- | --- | --- |
| The 1.148 session browser check, on the host and in a relayed dev container | It needs a person with a 1.148 window | [`.project/pending/tcp-channel-checks.md`](../../../pending/tcp-channel-checks.md) |
| Gate a subscription to an `ahp-tcp:` channel as `tcp:connect`, not `file:watch` | It changes the gate's `channelRead`, and nobody has decided it | unplanned |
