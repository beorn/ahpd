---
title: Settings only the configuration file holds
created: 2026-12-03
refs:
  - git://9b15ce74a - the commit of ahpd these were counted at
  - git://8406db06f - the last commit that holds the brief a-plugin-asks-for-its-grants.md, which they came from
  - "[code://packages/server/src/rootconfig.ts#L30-L38](../../packages/server/src/rootconfig.ts#L30-L38) - `DAEMON_KEYS`, the keys a client may edit, and why the others are left out"
  - "[code://packages/server/src/commands/options.ts#L1077](../../packages/server/src/commands/options.ts#L1077) - `configSchema`, every key the daemon takes"
---

# Settings only the configuration file holds

The daemon takes 69 top-level keys. A client may edit 23 of them, which `DAEMON_KEYS` names. The other 46 are in the file only. They fall in three groups.

## Who may reach the host, left out of a client on purpose

`rootconfig.ts` says why: "a form that could change them would be a form that could take the door off its hinges".

`users`, `connectionToken`, `connectionTokenFile`, `withoutConnectionToken`, `resource`, `origins`, `tunnelHosts`, `issuer`, `issuerVerify`, `requireIssuer`, `tokensPerPerson`.

## Features a person turns on, with no control in a client

| Key | What it turns on |
| --- | --- |
| `plugins[].grants` | What a plugin may do, which [plugin/20261203-0822](../plans/plugin/20261203-0822-a-client-grants-a-plugin/plan.md) lets a client write |
| `policies` | Whether the policies about agents, models and computers are enforced. [the-policy-check-is-a-server-setting.md](../briefs/the-policy-check-is-a-server-setting.md) is about it |
| `mcpTools` | What `/mcp` serves to a person's MCP client. The default, `none`, answers 404 |
| `automations`, `unownedAutomations` | Where automations are kept, and what an automation with no owner wakes on |
| `sessions`, `usage` | Where a session's settings go, and how a turn is written down |
| `worktreesRoot` | Where session worktrees go |
| `service` | The service that holds the daemon |
| `shellEnv`, `terminalAutoApproveDefaults`, `commandParser` | The shells' environment, and how their commands are approved |
| `managedSettingsPermissions`, `managedSettingsSandbox`, `eligibleForAutoApproval`, `managedRules` | The rules every session is held to. VS Code keeps these in managed settings, which an administrator writes |
| `sleepAfterMinutes`, `sessionResidencyLimit` | How long a session stays loaded, and how many at most |

## Tuning, which a person does not need

`zshFolder`, `pluginEntryOutside`, `iconLimitBytes`, `iconTimeoutMs`, `readyTimeoutMs`, `stopWaitMs`, `rootConfigWrite`, `daemonRecord`, `onPath`, `clientToolTimeoutMs`, `clientToolCallDisconnectTimeoutMs`, `deltaWindowMs`, `attachmentFetchLimitBytes`, `toolResultResourceLimitBytes`, `logLevel`, `logTime`, `nodeRestart`.

## Not counted here

- The fields of a plugin's own options, which the plugins channel writes.
- Files a person writes beside the configuration, such as a bot's `bot.md` or an agent preset in `agents/`. Their fields that no client form shows are a survey of their own.
