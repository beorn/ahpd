---
title: Usage keys of shipped ACP agents
---

Checked on 2026-12-18 against each shipped row in [`code://packages/agent-acp/src/presets.ts#L178-L412`](../../packages/agent-acp/src/presets.ts#L178-L412).
Each open-source agent was read at a tagged release.
Closed-source agents were read from their vendor docs, release issues, or the local binary.

## Claude usage keys

A Claude session fills these usage keys in [`code://packages/agent-claude/src/session/query.ts#L1106-L1115`](../../packages/agent-claude/src/session/query.ts#L1106-L1115), [`code://packages/agent-claude/src/session/parts.ts`](../../packages/agent-claude/src/session/parts.ts) and [`code://packages/agent-claude/src/session.ts`](../../packages/agent-claude/src/session.ts).

| Where | Key | Shape | ACP today |
| --- | --- | --- | --- |
| `sessionState._meta` | `ahpd.context` | `{ used, size?, limit?, free?, buffer?, deferred? }` | Not set on session state |
| `sessionState._meta` | `contextAttribution` | `{ totalTokens, entries: [{ kind, id, label, tokens }], compactions: { count } }` | Not set |
| `sessionState._meta` | `quotaSnapshots` | `Record<string, QuotaSnapshot>` | Set from row `usage` command (`antigravity`) |
| `sessionState._meta` | `ahpd.account` | `{ subscriptionType?, apiProvider? }` | Set from `_meta.antigravity.tier` |
| `sessionState._meta` | `ahpd.model` | `string` | Not set |
| `turn.usage` | `inputTokens` | `number` | Set from `PromptResponse.usage` |
| `turn.usage` | `outputTokens` | `number` | Set from `PromptResponse.usage` |
| `turn.usage` | `cacheReadTokens` | `number` | Set from `PromptResponse.usage` |
| `turn.usage` | `model` | `string` | Not set |
| `turn.usage._meta` | `ahpd.cacheWriteTokens` | `number` | Set from `PromptResponse.usage` |
| `turn.usage._meta` | `ahpd.reasoningTokens` | `number` | Set from `PromptResponse.usage` |
| `turn.usage._meta` | `ahpd.cost` | `{ amount, currency }` | Set from `usage_update.cost` delta |
| `turn.usage._meta` | `ahpd.context` | `{ used, size, ... }` | Set `{ used, size }` from `usage_update` |
| `turn.usage._meta` | `contextAttribution` | same as session state | Not set |
| `turn.usage._meta` | `quotaSnapshots` | frozen turn snapshot | Set from shared account plan |
| `turn.usage._meta` | `ahpd.connectors` | `string[]` | Not set |
| `turn.usage._meta` | `vscode.modelCall` | last model call timing and tokens | Not set |

## Shipped ACP agents

Standard ACP `usage_update` carries `{ used, size, cost? }`.
Standard ACP `PromptResponse.usage` carries `{ totalTokens, inputTokens, outputTokens, thoughtTokens?, cachedReadTokens?, cachedWriteTokens? }`.
The table lists both standard fields and every extra usage fact found for each row.

| Agent | Version | Fact | Where | Claude key | Source |
| --- | --- | --- | --- | --- | --- |
| codex | `v2.16.1` | Context fill (`used`, `size`) | `usage_update` | `ahpd.context` | https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/src/CodexEventHandler.ts#L1399-L1414 |
| codex | `v2.16.1` | Per-turn tokens (`input`, `output`, `cachedRead`, `cachedWrite`, `thought`, `total`) | `PromptResponse.usage` | `turn.usage` + `_meta` | https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/src/TokenCount.ts#L49-L58 |
| codex | `v2.16.1` | Per-model token counts (`token_count`, `model_usage: [{ model, token_count }]`) | `PromptResponse._meta.quota` | `turn.usage.model` (single model); no multi-model key | https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/src/CodexAcpServer.ts#L6724-L6742 |
| codex | `v2.16.1` | Account rate-limit pools and credits (`pools[].meters[]`) | ACP `quota/status` and `quota/status_update` (`agentCapabilities.quota`) | `quotaSnapshots` (read since [the Codex quota plan](../plans/acp/20261218-0620-a-codex-session-shows-its-quota/plan.md)) | https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/docs/account-quota.md |
| codex | `v2.16.1` | Account plan and label (`accounts[].label`, `authStatus.account.plan`) | ACP `auth/status`, `auth/status_update`, `_auth/status_update` (both read since [the Codex quota plan](../plans/acp/20261218-0620-a-codex-session-shows-its-quota/plan.md)) | `ahpd.account` | https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/docs/auth-status.md |
| codex | `v2.16.1` | Compaction tokens and timing (`trigger`, `preTokens`, `postTokens`, `durationMs`) | Tool call `_meta.jetbrains.air.contextCompaction` | No direct key (`contextAttribution.compactions` holds only a count) | https://github.com/agentclientprotocol/codex-acp/blob/v2.16.1/src/ContextCompactionMeta.ts#L1-L18 |
| gemini | `v0.74.1` | Context fill (`used`, `size`) | `usage_update` | `ahpd.context` | https://github.com/google-gemini/gemini-cli/blob/v0.74.1/packages/cli/src/acp/acpSession.ts#L544-L550 |
| gemini | `v0.74.1` | Per-turn tokens (`input`, `output`, `cachedRead`, `thought`, `total`) | `PromptResponse.usage` | `turn.usage` + `_meta` | https://github.com/google-gemini/gemini-cli/blob/v0.74.1/packages/cli/src/acp/acpSession.ts#L422-L428 |
| gemini | `v0.74.1` | Per-model token counts (`token_count`, `model_usage: [{ model, token_count }]`) | `PromptResponse._meta.quota` | `turn.usage.model` (single model); no multi-model key | https://github.com/google-gemini/gemini-cli/blob/v0.74.1/packages/cli/src/acp/acpSession.ts#L429-L445 |
| gemini | `v0.74.1` | CLI usage command | None | None | https://github.com/google-gemini/gemini-cli/tree/v0.74.1/packages/cli/src/commands |
| copilot | `v1.0.128` | No `usage_update` or account quota over `--acp` | Open upstream issues `#1240`, `#4233`, `#5587`, `#5791` | None | https://github.com/github/copilot-cli/issues/4233 |
| copilot | `v1.0.128` | Account quota not exposed over ACP without a model call | Open upstream issue `#5587` | None | https://github.com/github/copilot-cli/issues/5587 |
| opencode | `v2.6.3` | Context fill and cumulative USD cost (including subagents) | `usage_update` | `ahpd.context`, `ahpd.cost` | https://github.com/anomalyco/opencode/blob/v2.6.3/packages/cli/src/acp/turn.ts#L372-L396 |
| opencode | `v2.6.3` | Per-turn tokens (`input`, `output`, `thought`, `cachedRead`, `cachedWrite`, `total`) | `PromptResponse.usage` | `turn.usage` + `_meta` | https://github.com/anomalyco/opencode/blob/v2.6.3/packages/cli/src/acp/translate.ts#L169-L186 |
| opencode | `v2.6.3` | Local store stats table | CLI `opencode stats` (already wired in `presets.ts`) | None (local stats, not plan windows) | [`code://packages/agent-acp/src/presets.ts#L247-L249`](../../packages/agent-acp/src/presets.ts#L247-L249) |
| kilo | `v7.9.0` | Context fill and cumulative USD cost | `usage_update` | `ahpd.context`, `ahpd.cost` | https://github.com/Kilo-Org/kilocode/blob/v7.9.0/packages/opencode/src/acp/usage.ts#L186-L197 |
| kilo | `v7.9.0` | Per-turn tokens (`input`, `output`, `thought`, `cachedRead`, `cachedWrite`, `total`) | `PromptResponse.usage` | `turn.usage` + `_meta` | https://github.com/Kilo-Org/kilocode/blob/v7.9.0/packages/opencode/src/acp/usage.ts#L92-L108 |
| kilo | `v7.9.0` | Local store stats table | CLI `kilo stats` (already wired in `presets.ts`) | None (local stats, not plan windows) | [`code://packages/agent-acp/src/presets.ts#L261-L263`](../../packages/agent-acp/src/presets.ts#L261-L263) |
| goose | `v1.64.0` | Context fill and optional USD cost | `usage_update` | `ahpd.context`, `ahpd.cost` | https://github.com/aaif-goose/goose/blob/v1.64.0/crates/goose/src/acp/server.rs#L815-L845 |
| goose | `v1.64.0` | Per-turn tokens (`total`, `input`, `output` only) | `PromptResponse.usage` | `turn.usage` | https://github.com/aaif-goose/goose/blob/v1.64.0/crates/goose/src/acp/server.rs#L774-L779 |
| goose | `v1.64.0` | Context window breakdown (`model`, `totalTokens`, `segments[]`) | Custom request `_goose/unstable/context/report` | `contextAttribution`, `ahpd.context` (category mapping needed) | https://github.com/aaif-goose/goose/blob/v1.64.0/crates/goose-acp-types/src/custom_requests.rs#L334-L420 |
| goose | `v1.64.0` | Per-message cache tokens, cost source, timing (`elapsedMs`, `timeToFirstTokenMs`), compaction flag | Custom notification `_goose/unstable/session/update` (`message_usage`, opt-in via `clientCapabilities._meta.goose.customNotifications`) | `cacheReadTokens`, `ahpd.cacheWriteTokens`, `vscode.modelCall`; no key for `costSource` or `isCompaction` | https://github.com/aaif-goose/goose/blob/v1.64.0/crates/goose-acp-types/src/custom_notifications.rs#L89-L132 |
| goose | `v1.64.0` | Accumulated session input/output tokens and cost | Custom notification `_goose/unstable/session/update` (`usage_update`, opt-in) | No direct session-total token key | https://github.com/aaif-goose/goose/blob/v1.64.0/crates/goose-acp-types/src/custom_notifications.rs#L76-L83 |
| pi | `v0.0.36` | Context fill and cumulative USD cost | `usage_update` | `ahpd.context`, `ahpd.cost` | https://github.com/svkozak/pi-acp/blob/v0.0.36/src/acp/session.ts#L84-L95 |
| pi | `v0.0.36` | No `PromptResponse.usage` and no usage `_meta` | `agent.ts` returns `{ stopReason }` only; `/session` prints text stats | None | https://github.com/svkozak/pi-acp/blob/v0.0.36/src/acp/agent.ts#L983-L985 |
| dsh | `dsh-v0.3.0-rc.4` | Context fill (`used`, `size`) | `usage_update` | `ahpd.context` | https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/acp/acp/src/updates.ts#L88-L102 |
| dsh | `dsh-v0.3.0-rc.4` | No `PromptResponse.usage` and no usage `_meta` | `session.ts` returns `{ stopReason }` only | None | https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/acp/acp/src/session.ts#L305-L307 |
| copapo | `release-2026-12-02` (`0.3.0`) | Context fill (`used`, `size`) | `usage_update` | `ahpd.context` | https://github.com/softov/cofold/blob/release-2026-12-02/packages/copapo/src/acp/server.ts#L234-L236 |
| copapo | `release-2026-12-02` (`0.3.0`) | Per-turn tokens (`input`, `output`, `thought`, `cachedRead`, `cachedWrite`, `total`) | `PromptResponse.usage` | `turn.usage` + `_meta` | https://github.com/softov/cofold/blob/release-2026-12-02/packages/copapo/src/acp/server.ts#L492-L506 |
| devin | `3000.17.16` | No documented ACP usage `_meta` or standalone CLI usage command | Closed-source; advertises `/context` and `/session-stats` slash commands over ACP | None | https://docs.devin.ai/cli/reference/commands.md |
| cursor | `2026.12.10` | No documented `usage_update`, `PromptResponse.usage`, or usage `_meta` over ACP | Closed-source; usage JSON is documented only for headless print mode | None | https://cursor.com/cli |
| amp | `v0.13.0` | Context fill (`used`, `size`) | `usage_update` | `ahpd.context` | https://github.com/tao12345666333/amp-acp/blob/v0.13.0/src/server.ts#L850-L869 |
| amp | `v0.13.0` | Per-turn tokens (`input`, `output`, `cachedRead`, `cachedWrite`, `total`) | `PromptResponse.usage` | `turn.usage` + `_meta` | https://github.com/tao12345666333/amp-acp/blob/v0.13.0/src/turn-usage.ts#L48-L83 |
| qwen | `v1.0.0-preview.2` | No `usage_update`; per-turn tokens (`input`, `output`, `cachedRead`, `cachedWrite`, `total`) | `PromptResponse.usage` | `turn.usage` + `_meta` | https://github.com/QwenLM/qwen-code/blob/v1.0.0-preview.2/packages/cli/src/acp/acpSessionHost.ts#L702-L708 |
| qwen | `v1.0.0-preview.2` | Per-model token counts (`token_count`, `model_usage: [{ model, token_count }]`) | `PromptResponse._meta.quota` | `turn.usage.model` (single model); no multi-model key | https://github.com/QwenLM/qwen-code/blob/v1.0.0-preview.2/packages/cli/src/acp/acpSessionHost.ts#L685-L720 |
| cline | `v4.1.30` | Drops internal `usage` events; returns `{ stopReason }` only | `session-updates.ts` and `acpAgent.ts` emit no usage | None | https://github.com/cline/cline/blob/v4.1.30/apps/cli/src/acp/session-updates.ts#L38-L39 |
| omp | `v19.8.1` | Context fill and cumulative USD cost (including subagent tree) | `usage_update` | `ahpd.context`, `ahpd.cost` | https://github.com/can1357/oh-my-pi/blob/v19.8.1/packages/coding-agent/src/modes/acp/acp-agent.ts#L3186-L3202 |
| omp | `v19.8.1` | Per-turn tokens (`input`, `output`, `cachedRead`, `cachedWrite`, `total`) | `PromptResponse.usage` | `turn.usage` + `_meta` | https://github.com/can1357/oh-my-pi/blob/v19.8.1/packages/coding-agent/src/modes/acp/acp-agent.ts#L3246-L3269 |
| omp | `v19.8.1` | Provider account usage limits (`reports: UsageReport[]`) | Custom request `_omp/usage` and CLI `omp usage --json` | `quotaSnapshots` | https://github.com/can1357/oh-my-pi/blob/v19.8.1/packages/coding-agent/src/modes/acp/acp-agent.ts#L1812-L1820 |
| omp | `v19.8.1` | Local session stats | CLI `omp stats --json` and `omp stats --summary` | None (local stats) | https://github.com/can1357/oh-my-pi/blob/v19.8.1/packages/coding-agent/src/commands/stats.ts#L1-L40 |
| antigravity | `1.6.0` | Account tier (`{ name, id }`) | Opening `_meta.antigravity.tier` (already wired) | `ahpd.account` | [`code://packages/agent-acp/src/antigravity.ts#L85-L102`](../../packages/agent-acp/src/antigravity.ts#L85-L102) |
| antigravity | `1.6.0` | Model quota groups and buckets | CLI `agy usage --json` (already wired) | `quotaSnapshots` | https://antigravity.google/docs/cli/commands/usage/ |

## Gaps against Claude

Standard ACP notifications already carry context fill (`used`, `size`), cumulative cost, and per-turn token counts.
`packages/agent-acp` does not yet mirror `ahpd.context` onto `sessionState._meta` or compute `free` (`size - used`).
`packages/agent-acp` also leaves `turn.usage.model`, `sessionState._meta['ahpd.model']`, and `turn.usage._meta['ahpd.connectors']` empty even when the session knows them.

Four agents report extra usage data beyond standard `usage_update` and `PromptResponse.usage`:

- `codex`, `gemini` and `qwen` send `PromptResponse._meta.quota` with `token_count` and `model_usage: [{ model, token_count }]`.
- `codex` exposes ACP unstable `quota/status` and `quota/status_update` (`quotaSnapshots`), `auth/status` and `_auth/status_update` (`ahpd.account`), and compaction metadata under `_meta.jetbrains.air.contextCompaction`.
- `goose` exposes `_goose/unstable/context/report` (`contextAttribution`) and opt-in `_goose/unstable/session/update` notifications (`message_usage` with cache tokens and timing, plus session totals).
- `omp` exposes `_omp/usage` and `omp usage --json` for provider quota windows (`quotaSnapshots`), plus `omp stats --json`.
