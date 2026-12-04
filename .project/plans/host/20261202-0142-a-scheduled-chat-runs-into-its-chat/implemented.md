---
title: A scheduled chat runs into its chat - implemented
date: 2026-12-02
refs:
  - git://852ffa259a16fdd154ed506e8ef4b00e0b7cc7e0
  - "[code://packages/sdk/src/vscode/scheduledchat.ts](../../../../packages/sdk/src/vscode/scheduledchat.ts)"
  - "[code://packages/sdk/src/automations/targets.ts](../../../../packages/sdk/src/automations/targets.ts)"
  - "[code://packages/sdk/src/automations/automations.ts](../../../../packages/sdk/src/automations/automations.ts)"
---

A definition that VS Code's Send Later writes runs into its own chat, with no session of its own.
`initialize` advertises that the host does so.

## What was built

- [`code://packages/sdk/src/vscode/scheduledchat.ts`](../../../../packages/sdk/src/vscode/scheduledchat.ts) - reads `_meta['vscode.scheduledChat']` with a `conversation`. A malformed marker is read as no marker, as VS Code's `getAgentHostScheduledChat` answers `null`.
- [`code://packages/sdk/src/automations/targets.ts`](../../../../packages/sdk/src/automations/targets.ts) - a marked definition runs into that chat as `target: chat` does. The run does not take the session's ownership.
- [`code://packages/sdk/src/host/handshake.ts`](../../../../packages/sdk/src/host/handshake.ts) - `initialize` advertises `vscode.scheduledChatExistingConversation` where automations are on.
- [`code://packages/sdk/src/automations/automations.ts`](../../../../packages/sdk/src/automations/automations.ts) - a consumed one-time run is named under ahpd's own key and under `vscode.oneTimeRun`, on Softov's "Both keys". Both survive a restart.
- A scheduled chat's session origin says `purpose: 'scheduledChat'`.
- [`code://docs/sdk/AUTOMATIONS.md`](../../../../docs/sdk/AUTOMATIONS.md) and `docs/updates/v0_17.md` describe it.

## Verified

- `automations.test.ts` and `scheduled-one-time.test.ts` pass.
- Typecheck, boundary, and the sdk and server suites pass.

## Departures from the plan

- None.

## Left for later

- A moved chat and the strict wire schema - see [deferred.md](deferred.md).
