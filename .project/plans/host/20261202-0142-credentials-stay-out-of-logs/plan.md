---
title: Credentials stay out of logs
domain: host
status: active
priority: medium
created: 2026-12-02
revalidated: 2026-12-02
refs:
  - git://56177b1ec - the last commit that holds .project/briefs/credentials-stay-out-of-logs.md
  - "git://b06e940e9f35 - VS Code: `authenticate` forwards the ID token, which the host keeps, replays and redacts"
  - "git://89e9ae9d4b66 - VS Code: the traffic log redacts any `password` field"
  - "git://c6388ccc - AHP #631, the optional `idToken` on `authenticate`, on AHP main and in no release yet"
  - "[code://packages/server/src/wire.ts#L104-L130](../../../../packages/server/src/wire.ts#L104-L130) - the capture's replacer: `token` on `authenticate`, no `idToken`, no `password`"
  - "[code://packages/sdk/src/host/handshake.ts#L915-L935](../../../../packages/sdk/src/host/handshake.ts#L915-L935) - `authenticate` reads `token`, `target` and `accountId`, and refuses an empty `accountId`"
  - "[code://packages/sdk/src/host/handshake.ts#L1101-L1108](../../../../packages/sdk/src/host/handshake.ts#L1101-L1108) - the credential kept on the connection"
  - "[code://packages/sdk/src/types/host.ts#L2181-L2190](../../../../packages/sdk/src/types/host.ts#L2181-L2190) - `Credential`, with no `idToken`"
  - "[code://docs/sdk/HOST.md#L122](../../../../docs/sdk/HOST.md#L122) - the `wire` paragraph, which lists what the capture redacts"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/ahpJsonlLogger.ts#L432-L462 - VS Code redacts `token` and `idToken` on `authenticate`, and any `password` string
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostAuthenticationService.ts#L360-L385 - VS Code replays a stored credential, `idToken` included, to a provider that registers late
  - "https://github.com/microsoft/agent-host-protocol/blob/c6388ccc/docs/specification/authentication.md#L175-L195 - ID tokens: account information, not a credential"
---

## Goal

ahpd's traffic capture writes no ID token and no password in clear.
`authenticate` accepts the optional `idToken` that a 1.148 window sends for a Microsoft account, and keeps it with the token.

## Reconnaissance

The files read and the patterns to reuse are the `refs` in the frontmatter, each with its note.
The facts were checked at `56177b1ec`.

### Searches performed

- `rg "idToken|id_token" packages` - nothing.
- `rg "password" packages/server/src/wire.ts` - nothing.

### Runtime path

```
a client's authenticate -> wire.ts replacer -> the capture file
                        -> handshake.ts authenticate -> connection.tokens (Credential)
```

### Gaps

- The replacer redacts no `idToken` and no `password`.
- `authenticate` ignores `idToken`.
- Whether a 1.148 window sends `idToken` to ahpd depends on its sign-in; VS Code adds it whenever the forwarded session has one. Nothing here depends on it.

## Answers

| What | Source | Task |
| --- | --- | --- |
| The capture redacts `idToken` beside `token` on `authenticate` | Softov, 2026-12-01, on the brief's change | 02 |
| The capture redacts every string field named `password`, in any object | Softov, 2026-12-01, on the brief's change | 02 |
| `authenticate` accepts an optional `idToken`, refused when it is there and empty, as `accountId` is | Softov, 2026-12-01, on the brief's change | 01 |
| The `idToken` is kept with the token, and nothing in ahpd reads it as a credential | Softov, 2026-12-01, on the brief's change | 01 |
| `idToken` is read from the raw params, as `target` is | (defaulted: the installed `@microsoft/agent-host-protocol` ^1.1.0 has no `idToken`) | 01 |
| A nested host is not handed the `idToken` | (defaulted: nothing reads it) | 01 |
| The `authenticate` log line stays without the token or the ID token | [`code://packages/sdk/src/host/handshake.ts#L1101-L1108`](../../../../packages/sdk/src/host/handshake.ts#L1101-L1108) | - |

## Proposed architecture

- **Data flow** - `authenticate` params -> `idToken` checked -> `Credential.idToken` on `connection.tokens`; the same frame -> replacer -> `<redacted>`.
- **Event flow** - none new.
- **State flow** - the ID token lives and goes with its token.
- **Layer responsibilities** - sdk: accept and keep · server: redact.
- **Source-of-truth files** - [`code://packages/server/src/wire.ts`](../../../../packages/server/src/wire.ts), [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts)

## Tasks

| Task | Status | Depends on |
| --- | --- | --- |
| [01 - authenticate-keeps-an-id-token](task-01-authenticate-keeps-an-id-token.md) | done | - |
| [02 - the-capture-redacts-idtoken-and-password](task-02-the-capture-redacts-idtoken-and-password.md) | done | - |

## Risks and tradeoffs

- `container/20261202-0142-a-client-forwards-git-into-a-dev-container` adds its forwarding redaction to the same replacer - whichever plan lands second merges into the other's replacer.
- `host/20261202-0142-a-revoked-mcp-token-leaves-its-server` changes the revoke branch of the same `authenticate` handler - the two touch different lines.
- AHP #631 is in no release - the field is read untyped until the protocol package has it.

## Resume state

- **Done so far:** tasks 01 and 02.
- **Next action:** Softov's review. The reviewer ran the sdk, server and computer suites on 2026-12-02, and all pass.
- **Open questions:** none.
- **Watch out for:** a marker already in the frame (`<redacted>` or `[REDACTED]`) is written as it came, as the `token` case does.

## Final verification checklist

- [ ] A captured `authenticate` with `idToken` writes `<redacted>` for both fields.
- [ ] A captured frame with `{ "password": "x" }` at any depth writes `<redacted>`.
- [ ] An `authenticate` with `idToken: ""` answers `-32602`.
- [ ] Optional, by hand: a 1.148 window signed in with a Microsoft account sends `idToken`, and the capture hides it.
