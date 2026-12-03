---
title: State channels take windowed delivery
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/the-host-serves-tcp-channels-and-windowed-delivery.md, whose windowed delivery part this plan builds
  - git://13b0443cb - #508, a large snapshot keeps its client
  - git://e380fa397 - #550, a stalled frame counts what is left
  - "[code://packages/sdk/src/host/sessionmethods.ts#L757-L780](../../../../packages/sdk/src/host/sessionmethods.ts#L757-L780) - `subscribe`, which reads no `flowControl`"
  - "[code://packages/sdk/src/host/sessionmethods.ts#L845](../../../../packages/sdk/src/host/sessionmethods.ts#L845) - an envelope sent to one subscriber"
  - "[code://packages/sdk/src/host.ts#L1357](../../../../packages/sdk/src/host.ts#L1357) - an action sent to a connection"
  - "[code://packages/sdk/src/host/handshake.ts#L713](../../../../packages/sdk/src/host/handshake.ts#L713) - `reconnect`, which carries subscriptions too"
  - "[code://packages/sdk/src/rpc.ts#L199-L230](../../../../packages/sdk/src/rpc.ts#L199-L230) - `behind` and `send`: a client past its limit is closed"
  - "[code://packages/sdk/src/host/limits.ts#L25](../../../../packages/sdk/src/host/limits.ts#L25) - `CLIENT_QUEUE_BYTES`, 16 MiB"
  - "[code://packages/sdk/src/host/channels.ts#L10](../../../../packages/sdk/src/host/channels.ts#L10) - `ROOT`, the channel that never takes flow control"
  - "[code://packages/server/src/wire.ts#L88-L110](../../../../packages/server/src/wire.ts#L88-L110) - the capture already redacts `channel/frame` data"
  - "[code://docs/sdk/AHP.md#L18-L19](../../../../docs/sdk/AHP.md#L18-L19) - windowed delivery is not served"
  - https://github.com/microsoft/agent-host-protocol/blob/spec/v1.1.0/docs/specification/windowed-delivery.md - windowed delivery, AHP 1.1.0
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostChannel.ts#L41-L45 - state channels use a 1 MiB window and 16 MiB frames
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostProtocolTransition.ts#L16-L26 - VS Code sends both `maxFrameBytes` and `maximumFrameBytes`, and reads either
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostChannelDelivery.ts - VS Code's scheduler: frames sized to credit, a control lane
---

## Goal

The host accepts the `flowControl` a client offers on every state channel but the root.
A large message on such a channel then goes in `channel/frame` pieces, sent as the client releases credit.
A client that offers nothing keeps ordinary delivery, with the bounds of #508 and #550.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "flowControl|channel/credit|channel/frame" packages/*/src` - only the capture's redaction.
- VS Code `agentHostChannelDelivery.ts` - one scheduler per transport, frames sized to the credit and the frame limit.

### Runtime path

```
subscribe {channel, flowControl.receive} -> [new] accepted {clientReceive, hostReceive} -> snapshot
host message on that channel -> [new] window scheduler -> whole, or channel/frame pieces within the credit
client channel/credit -> [new] scheduler sends what waits
client channel/frame -> [new] reassembly within hostReceive -> channel/credit back
```

### Gaps

- `subscribe` and `reconnect` read no `flowControl`, so a window falls back.
- Nothing sends or reads `channel/frame` and `channel/credit`.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The host accepts `flowControl` on every non-root state channel: sessions, chats, terminals, changesets and automations | the brief's change | 01 |
| The host accepts a window of at most 1 MiB and frames of at most 16 MiB | the brief's change | 01 |
| The host reads `maxFrameBytes` and `maximumFrameBytes`, and answers both | the brief's change | 01 |
| A client that offers no `flowControl` keeps ordinary delivery and the bound of #508 and #550 | the brief's change | 02 |
| The capture keeps redacting channel data | the brief's change | 02 |
| Each accepted value is the lower of the client's offer and the host's limit | (defaulted: the protocol says no value is higher than the offer) | 01 |
| `reconnect` takes `flowControl` for each subscription, as `subscribe` does | (defaulted: AHP 1.1.0 puts the fields on both) | 01 |
| The host's own receive limits are 1 MiB and 16 MiB too | (defaulted: VS Code's state channel limits) | 03 |
| A windowed channel is held to its credit, not to `CLIENT_QUEUE_BYTES` | (defaulted: the credit is the bound the client chose) | 02 |
| `reconnect` resumes a windowed channel with `recovery: 'snapshot'`, and reads no `lastAppliedServerSeq` | (defaulted: a fresh snapshot is always correct; replay recovery is later work) | 01 |

## Proposed architecture

- **Data flow** - a subscribe with `flowControl` gets a window per channel; every message for that channel goes through it.
- **State flow** - the window holds the credit left, the frames waiting and a piece being reassembled; it dies with the connection.
- **Layer responsibilities** - sdk: the negotiation, the scheduler, the reassembly; server: nothing new.
- **Source-of-truth files** - `packages/sdk/src/host/windowed.ts`, created here.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - Subscribe accepts flow control](task-01-subscribe-accepts-flow-control.md) | done | - |
| [02 - A large message goes in frames](task-02-a-large-message-goes-in-frames.md) | done | 01 |
| [03 - The host takes frames and gives credit](task-03-the-host-takes-frames-and-gives-credit.md) | done | 01 |
| [04 - The docs say windowed delivery](task-04-the-docs-say-windowed-delivery.md) | done | 02, 03 |

## Risks and tradeoffs

- Every VS Code window then uses windowed delivery on every state channel - the tests and the conformance suite run with it and without it.
- beorn's fork changes the send path in `rpc.ts` - a merge of it conflicts with task 02.

## Resume state

- **Done so far:** all four tasks: the negotiation, the window scheduler, the reassembly and the docs.
- **Next action:** Softov's review. The reviewer ran the sdk, server, computer, agent-claude and agent-acp suites on 2026-12-02, and all pass. Review fix: a step `receive` runs after a result, when it throws, no longer answers the same id twice.
- **Open questions:** none.
- **Watch out for:** [host/20261128-2009-a-large-snapshot-keeps-its-client](../20261128-2009-a-large-snapshot-keeps-its-client/plan.md) and [host/20261130-2040-a-stalled-frame-counts-what-is-left](../20261130-2040-a-stalled-frame-counts-what-is-left/plan.md) are merged, as #508 and #550, but still say `planned`. [the-host-serves-tcp-channels](../20261202-0142-the-host-serves-tcp-channels/plan.md) requires this plan.

## Final verification checklist

- [ ] A test: a subscribe with an offer is answered with the lower values under both names.
- [ ] A test: a snapshot larger than the window goes in frames and waits for credit.
- [ ] A test: a client's frames are joined and credited.
- [ ] A test: a subscribe with no offer, and one on the root, keep ordinary delivery.
- [ ] `pnpm typecheck`, `pnpm boundary`, and the sdk and server suites, one at a time.
