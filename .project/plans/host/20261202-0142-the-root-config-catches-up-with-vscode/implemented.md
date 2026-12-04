---
title: The root config catches up with VS Code - implemented
date: 2026-12-02
refs:
  - git://ba3349b1435eb722275df2e95b5c363ae2452752
  - "[code://packages/sdk/src/vscoderootconfig.ts](../../../../packages/sdk/src/vscoderootconfig.ts)"
  - "[code://packages/sdk/src/host/handshake.ts](../../../../packages/sdk/src/host/handshake.ts)"
  - "[code://packages/sdk/test/root-config.test.ts](../../../../packages/sdk/test/root-config.test.ts)"
---

The root schema declares the keys that a VS Code window pushes to a remote host at `9f04a0193e28`.
It no longer declares the keys VS Code dropped.
A window's `initialize` can turn on chat providers.

## What was built

- [`code://packages/sdk/src/vscoderootconfig.ts`](../../../../packages/sdk/src/vscoderootconfig.ts) - declares `githubArtifactMarkReadyIgnoredChecks`, `gitCoalesceReads`, `modelRouter.enabled`, `modelRouter.decisionModel`, `prewarmSessions`, `computerUseEnabled` and `mcpSamplingAllowedServers`, each with VS Code's properties from `agentHostSchema.ts`.
- The same file no longer declares `sessionSyncEnabled`, `sessionCatalogEnabled` and the three `*MultiRootEnabled` keys. A pushed value is still echoed and kept.
- `terminalAutoApproveRules` stays declared and read, on Softov's word. Its comment says VS Code dropped it at 1.148 and why ahpd keeps it.
- `http.proxySupport`, `http.systemCertificates` and `http.systemCertificatesNode` are not declared. Each syncs with scope `Ambient`, which VS Code sends to a local host or a remote extension host only.
- [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts) - `initialize` reads `_meta['vscode.multipleChatProviders']` and turns `multipleChatProviders.enabled` on before the answer, where the connection holds the grant a push needs.
- A connection with no principal on a host with users is refused. A personal token or the host's own root connection may turn it on.
- `USERS.md` and `CONFIGURE.md` say a window before 1.148 and ahpw push the terminal rules. `UPSTREAM.md` ticks both boxes.

## Verified

- `root-config.test.ts` (41 tests), including a case that pushes the five dropped keys and reads them back undeclared.
- `wire.test.ts` (17), `chat-own-agent.test.ts` (10) and `users-read-census.test.ts`.
- Typecheck and `pnpm boundary` pass, and the sdk and server suites pass.

## Departures from the plan

- The review fix: the read census classifies the new grant check in `handshake.ts`.
- `modelRouter.decisionModel` defaults to `gpt-6-luna-decisions`, read from `modelRouterConfig.ts` at `9f04a0193e28`.

## Left for later

- Nothing.
