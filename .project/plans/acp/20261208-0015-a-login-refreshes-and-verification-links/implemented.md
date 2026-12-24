---
title: A login reads the agent again, and a verification shows on its row - implemented
date: 2026-12-09
refs:
  - git://8f6fcb8b9 - the merge of #712
  - "[code://packages/sdk/src/agents/channel.ts](../../../../packages/sdk/src/agents/channel.ts) - the probe after a login or install, the `verify` alert and operation"
  - "[code://packages/agent-acp/src/verification.ts](../../../../packages/agent-acp/src/verification.ts) - the verification read and the state it notes"
---

A login or an install that ends well now has the host probe the served agent again, so its models and account show without a session. An account that needs Google's verification shows a `verify` alert on the agent's row. The `verify` operation answers the link to a holder of `config:change`, and a turn that meets it ends `authRequired` with the link in `_meta`.

## What was built

- [`code://packages/sdk/src/agents/links.ts#L18-L31`](../../../../packages/sdk/src/agents/links.ts#L18-L31) - `linkAt` is the one link rule the login and the verification share: an `https:` URL at a named host, with no user name, password or port.
- [`code://packages/sdk/src/agents/channel.ts#L1638-L1641`](../../../../packages/sdk/src/agents/channel.ts#L1638-L1641) - `probeAgain` asks the host to probe the served agent after a login or an install that ended well.
- [`code://packages/sdk/src/agents/channel.ts#L631-L644`](../../../../packages/sdk/src/agents/channel.ts#L631-L644) - `verificationOf` raises the `verify` alert once per sentence, with `operation: 'verify'` and no link.
- [`code://packages/sdk/src/agents/channel.ts#L2039-L2063`](../../../../packages/sdk/src/agents/channel.ts#L2039-L2063) - `verifyOne` reads the link again, drops the alert on a verified account and probes the agent again.
- [`code://packages/sdk/src/host.ts#L2486-L2489`](../../../../packages/sdk/src/host.ts#L2486-L2489) - `Host.probeAgain` probes the served agent of a provider, and a closed host probes nothing.
- [`code://packages/sdk/src/types/agent.ts#L1626-L1700`](../../../../packages/sdk/src/types/agent.ts#L1626-L1700) - `AgentVerificationShape`, `AgentVerifyRead` and `AgentVerifier`, with `Agent.verifier`.
- [`code://packages/sdk/src/types/plugin.ts#L907`](../../../../packages/sdk/src/types/plugin.ts#L907) - `Alert.operation` names the operation that acts on an alert.
- [`code://packages/agent-acp/src/verification.ts#L151-L221`](../../../../packages/agent-acp/src/verification.ts#L151-L221) - the row's verification read, the link it takes and the state it notes.
- [`code://packages/agent-acp/src/models.ts`](../../../../packages/agent-acp/src/models.ts) - the model reader a row declares, which the probe runs beside the verification.
- [`code://packages/agent-acp/src/antigravity.ts#L104-L136`](../../../../packages/agent-acp/src/antigravity.ts#L104-L136) - agy's `⚠ Verification Required` chunk is held as a failure marked `verification`.
- [`code://packages/agent-acp/src/presets.ts#L396`](../../../../packages/agent-acp/src/presets.ts#L396) - the `antigravity` row names its verification command, its link host and its words.
- [`code://packages/agent-acp/src/session/turn.ts#L87-L96`](../../../../packages/agent-acp/src/session/turn.ts#L87-L96) - a turn that meets the verification ends `authRequired` with the link in `_meta["x-ahpd.link"]` and never in the message.
- [`code://packages/server/src/wire.ts#L93-L134`](../../../../packages/server/src/wire.ts#L93-L134) - the capture replaces the query and fragment of a link under a `link` or `x-ahpd.link` key.
- `docs/plugins/PLUGINS.md`, `packages/agent-acp/README.md` and `docs/updates/v0_17.md` - the probe after a login or install, `Alert.operation`, and the `verify` alert, operation and command.

## Verified

- Accepted as built by Softov on 2026-12-09.
- PR #712, merged 2026-12-08; all 18 CI checks passed.
- `packages/sdk/test/agents-verify.test.ts`, 8 cases: the alert with no link on the row, the grant, the verified read and the probe, and no link in a problem line.
- `packages/agent-acp/test/agent-acp-verification.test.ts`, 12 cases: the host, scheme and `says` rules, the turn's `_meta`, the `probeChanged` listener, a completed turn and the row's own-command gate.
- `packages/agent-acp/test/agent-acp-models.test.ts`, 9 cases: agy's 20 lines fold to the session's 8 ids, the level and name rules, an exit other than 0, and the row gate.
- `packages/sdk/test/host-snapshots.test.ts` holds the `probeAgain` case, which publishes a probe's new models on `root/agentsChanged`; the case also checks that a closed host probes nothing.
- The login and install cases in `agents-login.test.ts` and `agents-missing-program.test.ts` call `probeAgain` on a good end and not on a failure.

## Departures from the plan

- The host probe case lives in `host-snapshots.test.ts` rather than a new file, beside the other probe cases.
- The agent-acp cases are in `agent-acp-verification.test.ts`, the package's naming, and the fixture gained an `agyverify` prompt.
- The fake `agy` uses shell builtins only, since the record's PATH holds its own folder alone.
- `removeAnsiEscapeCodes` is exported from the sdk, so the reader strips escapes as the channel does.
- A verification read runs at most 8 seconds, under the 10 seconds a check gives a probe.
- `verify` asks no confirmation, since it only reads.
- `PLUGINS.md`'s alert table gained the `login` row the login plan raised and did not list.
- The models half of the plan waited on task 02: `agy models` lists 20 ids with a thinking level, and the reader folds the row's levels off to the session's 8 ids and names.
- The agent's `probeChanged` fires for every record of the same program, so the host probes each again; the loop stops once nothing moves.

## Left for later

- ahpw draws the alert's action, the link in a chat and the page refresh; see [deferred.md](deferred.md).
- The next acp plan is the program's `initialize` view, which [deferred.md](deferred.md) names.
