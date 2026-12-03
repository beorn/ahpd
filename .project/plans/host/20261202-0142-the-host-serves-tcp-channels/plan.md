---
title: The host serves TCP channels
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
requires:
  - plans/host/20261202-0142-state-channels-take-windowed-delivery/plan.md
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/the-host-serves-tcp-channels-and-windowed-delivery.md
  - "[code://packages/sdk/src/host/handshake.ts#L488-L505](../../../../packages/sdk/src/host/handshake.ts#L488-L505) - the `initialize` result, with no `tcpConnections`"
  - "[code://packages/sdk/src/host/gate.ts#L50-L56](../../../../packages/sdk/src/host/gate.ts#L50-L56) - `NEEDS`, the grant of each method"
  - "[code://packages/sdk/src/host/gate.ts#L131](../../../../packages/sdk/src/host/gate.ts#L131) - `createTerminal: 'terminal:create'`, the sibling entry"
  - "[code://packages/sdk/src/access/users.ts#L29-L41](../../../../packages/sdk/src/access/users.ts#L29-L41) - the built-in roles"
  - "[code://packages/sdk/src/access/users.ts#L139](../../../../packages/sdk/src/access/users.ts#L139) - `OPERATIONS`, the subjects and their groups"
  - "[code://packages/sdk/src/host/limits.ts#L25-L56](../../../../packages/sdk/src/host/limits.ts#L25-L56) - the root limits and how a pushed value is read"
  - "[code://packages/server/src/wire.ts#L88-L110](../../../../packages/server/src/wire.ts#L88-L110) - the capture already redacts `tcp/data`"
  - "[code://packages/computer/src/devcontainer.ts#L1312](../../../../packages/computer/src/devcontainer.ts#L1312) - the nested `ahpd --stdio` a relayed window talks to"
  - "[code://docs/sdk/USERS.md#L99-L108](../../../../docs/sdk/USERS.md#L99-L108) - the subjects table"
  - "[code://docs/sdk/AHP.md#L18-L19](../../../../docs/sdk/AHP.md#L18-L19) - the TCP channel is not served"
  - https://github.com/microsoft/agent-host-protocol/blob/spec/v1.1.0/docs/specification/tcp-channel.md - the TCP channel, AHP 1.1.0
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/state/protocol/channels-tcp/commands.ts#L34-L45 - `createTcpConnection {channel, host, port}`, with no session
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostTcpConnections.ts#L46-L80 - VS Code's host: no destination check, its errors and its capacity
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostTcpConnection.ts#L18-L22 - 256 connections, and the TCP receive limits
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/protocolServerHandler.ts#L802 - 512 per host
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/api/node/extHostBrowserTunnelProxy.ts#L73-L109 - the session browser opens each destination the page asks for as a TCP connection
---

## Goal

The host serves `createTcpConnection` and the `tcp/*` notifications, and says `tcpConnections` in `initialize`.
A VS Code window's session browser then reaches a dev server through the host, as 1.148 does with its own hosts.
In a relayed dev container the window talks to the nested ahpd in it, so the dev server's port resolves in the container.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "createTcpConnection|tcpConnections|tcp/" packages/*/src` - only the capture's redaction.
- VS Code `openTcpConnection` callers - only the session browser's network proxy; the page's URL gives the host and port.

### Runtime path

```
session browser -> local proxy -> createTcpConnection {channel, host, port} (tcp:connect, caps)
  -> [new] socket on the host's network (in a relayed dev container: the container's) -> subscribe with flowControl
  -> tcp/data and tcp/eof both ways within the window; tcp/reset; the channel ends with its connection
```

### Gaps

- No capability, no method, no `tcp/*` notification.
- No grant names a network connection, and no limit counts them.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The host serves `createTcpConnection` and the `tcp/*` notifications, and says `tcpConnections` | the brief's change | 01, 02 |
| The main case is a dev server in a computer, reached through the host | Softov, 2026-11-30, in the brief | 05 |
| A destination resolves on the network of the host that serves the connection; a relayed dev container's nested host resolves in the container | Softov, 2026-12-01: "The computer's own host" | 01, 05 |
| The per-computer `computer` or `host` setting is not built | Softov, 2026-12-01: "The computer's own host" | - |
| Any destination is allowed, as VS Code's host allows | Softov, 2026-12-01: "any destination (as VS Code)" | 01 |
| A new grant, `tcp:connect`, in the gate, the roles and the docs | Softov, 2026-12-01: "a new grant (`tcp:connect`)" | 03 |
| Root limits: 256 per connection, 512 per host, 256 per person | Softov, 2026-12-01: "VS Code's plus per person" | 04 |
| A remote canvas needs `tcpConnections`, and nothing more | the brief's change | 01 |
| A TCP channel always uses windowed delivery, and its state is empty | (defaulted: AHP 1.1.0) | 02 |
| The errors are `InvalidParams`, `PermissionDenied`, `AlreadyExists` and `TcpConnectionOpenFailed` (`-32012`) | (defaulted: AHP 1.1.0) | 01 |
| Only the connection that made a channel may subscribe to it, and an unsubscribed one is closed after 30 seconds | (defaulted: AHP 1.1.0 and VS Code's host) | 01 |
| A TCP channel ends with its AHP connection, and a replay lists it in `missing` | (defaulted: AHP 1.1.0) | 02 |
| `tcpConnections` is said on every direct connection | (defaulted: VS Code says it on every connection that is not a relay) | 01 |
| A connection with no person counts only against the connection and host limits | (defaulted: a host with no users has no person) | 04 |
| The limit keys are `tcpConnectionsPerClient`, `tcpConnectionsPerHost` and `tcpConnectionsPerPerson` | (defaulted: the root limit pattern of `clientQueueBytes`) | 04 |
| The built-in `member` role gets `tcp:connect` | Softov, 2026-12-01: "Yes, member gets it (Recommended)" | 03 |
| `connect` is in the `tcp` subject's write group | (defaulted: an operation that opens something is a write) | 03 |

## Proposed architecture

- **Data flow** - a client names a destination; the host opens a socket, and the bytes go as `tcp/data` on a windowed channel in both directions.
- **State flow** - the sockets per connection, counted per connection, per person and per host; nothing survives the connection.
- **Layer responsibilities** - sdk: the method, the channel, the grant and the limits; computer: nothing, since the nested host is the same sdk.
- **Source-of-truth files** - `packages/sdk/src/host/tcp.ts`, created here.

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - A TCP connection opens](task-01-a-tcp-connection-opens.md) | done | state-channels-take-windowed-delivery |
| [02 - TCP data flows both ways](task-02-tcp-data-flows-both-ways.md) | done | 01 |
| [03 - tcp:connect is a grant](task-03-tcp-connect-is-a-grant.md) | done | 01 |
| [04 - TCP connections are capped](task-04-tcp-connections-are-capped.md) | done | 01 |
| [05 - The session browser is checked by hand](task-05-the-session-browser-checked-by-hand.md) | done | 02, 03, 04 |

## Risks and tradeoffs

- A client with `tcp:connect` reaches anything on the host's network, a cloud metadata service included - the grant is its own, and the docs say so.
- A docker, ssh or VM computer reached from the outer host gets no port - the answer keeps that out of scope.

## Resume state

- **Done so far:** every task. task-01, a TCP connection opens; task-02, TCP data flows both ways; task-03, `tcp:connect` is a grant; task-04, TCP connections are capped; and task-05, the docs say the channel is served and `.project/pending/tcp-channel-checks.md` holds the 1.148 hand check. `host-tcp.test.ts` is at twenty-five passing cases.
- **Next action:** the pending hand check, then the reviewer's `pnpm typecheck`, `pnpm boundary` and the sdk and server suites. Nothing in the plan is left to build.
- **Open questions:** none.
- **Watch out for:** [host/20261202-0142-a-folder-ask-rule-outranks-allow-all](../20261202-0142-a-folder-ask-rule-outranks-allow-all/plan.md) turns roles into a list. The new grant goes in whichever shape is on main. [host/20261202-0142-a-web-page-cannot-open-a-socket](../20261202-0142-a-web-page-cannot-open-a-socket/plan.md) checks `Origin`, which matters more once the host is a network proxy. A subscription to an `ahp-tcp:` channel still asks `file:watch`; a role with only `tcp:connect` opens a connection but cannot subscribe, which is recorded in task-03.

## Final verification checklist

- [ ] A test: `initialize` says `tcpConnections`, and a connection opens to a local listener and carries data both ways.
- [ ] A test: each error, an unsubscribed channel closed after 30 seconds, and another connection's subscribe refused.
- [ ] A test: a principal without `tcp:connect` is refused.
- [ ] A test: each of the three limits refuses the next connection.
- [ ] The pending file's run with a 1.148 session browser is recorded.
- [ ] `pnpm typecheck`, `pnpm boundary`, and the sdk and server suites, one at a time.
