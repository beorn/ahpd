---
title: A verification shows on the agent's row
status: done
depends: [task-01-a-login-reads-the-agent-again.md]
layer: sdk, agent-acp, server
refs:
  - "[code://packages/sdk/src/agents/channel.ts#L1752-L1765](../../../../packages/sdk/src/agents/channel.ts#L1752-L1765) - `linkIn`, moved to a shared module"
  - "[code://packages/sdk/src/agents/channel.ts#L579-L590](../../../../packages/sdk/src/agents/channel.ts#L579-L590) - `programOf`, the pattern the verification alert copies"
  - "[code://packages/sdk/src/agents/channel.ts#L806-L830](../../../../packages/sdk/src/agents/channel.ts#L806-L830) - the `probeChanged` wrapper, which also refreshes the rows"
  - "[code://packages/agent-acp/src/antigravity.ts#L102-L136](../../../../packages/agent-acp/src/antigravity.ts#L102-L136) - the held chunk, which the verification joins"
  - "[code://packages/agent-acp/src/session/turn.ts#L700-L718](../../../../packages/agent-acp/src/session/turn.ts#L700-L718) - where a held failure ends the turn"
  - "[code://packages/agent-acp/src/agent.ts#L245-L265](../../../../packages/agent-acp/src/agent.ts#L245-L265) - `loginer`, whose program and environment the reader copies"
  - "[code://packages/server/src/wire.ts#L115-L170](../../../../packages/server/src/wire.ts#L115-L170) - the capture's replacer"
---

## Objective

When agy says its account needs Google's verification, the agent's row shows a `verify` alert. Its action reads the link for a holder of `config:change`. The turn ends with an `authRequired` error carrying the link in `_meta`. No log line holds the link.

## Files

- `CREATE: packages/sdk/src/agents/links.ts` - `linkAt`, the link rule the login and the verification share.
- `UPDATE: packages/sdk/src/agents/channel.ts` - `linkIn` goes; the verification alert; `verify` as a command and an operation; the wrapper refreshes the rows.
- `UPDATE: packages/sdk/src/types/agent.ts` - `AgentVerificationShape`, `AgentVerifyRead`, `AgentVerifier` and `Agent.verifier`.
- `UPDATE: packages/sdk/src/types/plugin.ts` - `Alert.operation`.
- `UPDATE: packages/sdk/src/index.ts` - exports `linkAt` and `removeAnsiEscapeCodes`.
- `UPDATE: packages/sdk/src/types/index.ts` - exports the new types.
- `UPDATE: packages/sdk/src/i18n/pt.json` - the words of `verify` in Portuguese.
- `UPDATE: packages/sdk/src/i18n/es.json` - the words of `verify` in Spanish.
- `CREATE: packages/agent-acp/src/verification.ts` - the reader, the verification kept per program, and its listeners.
- `UPDATE: packages/agent-acp/src/antigravity.ts` - the verification chunk is held and parsed, as a `HeldFailure`.
- `UPDATE: packages/agent-acp/src/presets.ts` - the `verify` field and the `antigravity` row's value.
- `UPDATE: packages/agent-acp/src/types.ts` - `AcpOptions.verify`.
- `UPDATE: packages/agent-acp/src/plugin.ts` - a record gets the row's `verify` only when it runs the row's own command.
- `UPDATE: packages/agent-acp/src/agent.ts` - `verifier`, `probeChanged`, and the probe's read.
- `UPDATE: packages/agent-acp/src/session/turn.ts` - the turn's error with `_meta`, and a completed turn clears the verification.
- `UPDATE: packages/agent-acp/src/session/handlers.ts` - the held failure says it is a verification.
- `UPDATE: packages/server/src/wire.ts` - the query of a link is replaced.
- `CREATE: packages/sdk/test/agents-verify.test.ts` - the channel's cases.
- `CREATE: packages/agent-acp/test/agent-acp-verification.test.ts` - the bridge's cases, with a scripted fake.
- `UPDATE: packages/agent-acp/test/fixtures/acp-server.mjs` - an `agyverify` prompt answers agy's verification chunk.
- `UPDATE: packages/sdk/test/agents-channel.test.ts` - the channel lists nine operations.
- `UPDATE: packages/server/test/wire-writer.test.ts` - the link's query is `<redacted>`.

## Steps

1. Move `linkIn` to `agents/links.ts` as `linkAt(text, hosts, secrets?)`, and use it in `loginOne`.
2. Add `Alert.operation`, the id of the record's operation that acts on the alert.
3. Add `AgentVerificationShape { args, link: { hosts }, says }`, `AgentVerifier { pending, read() }` and `Agent.verifier()`.
4. Write `verification.ts`: run the program with the args for at most 10 s, and read both outputs.
5. Answer `{ link }`, `{ verified: true }` or nothing from that read.
6. Keep the sentence per program, and call each listener when it moves.
7. Name `verify` on the `antigravity` row, and pass it to a record only for the row's own command.
8. Answer `verifier()` and `probeChanged` in `agent.ts`, and run the read in the probe where the row names one.
9. Hold the `⚠ Verification Required` chunk as the executor error is held, and parse it as a verification.
10. On `end_turn` with no connector login, run the read, note the verification, and end the turn with `authRequired` and `_meta["x-ahpd.link"]`.
11. Clear the verification when a turn completes.
12. In the channel, raise or drop the `verify` alert at each row, once per sentence, with `operation: 'verify'`.
13. Offer `verify` while the alert stands, with `config:change`, and answer the read as the plan's *Answers* say.
14. Make the `probeChanged` wrapper refresh the rows when the agent's own notice fires.
15. Replace the query of a link in the capture.
16. Write the cases in *Validation*, with a fake program, never `agy`.

## Validation

- `packages/sdk/test/agents-verify.test.ts` holds these cases, each security one checked to fail with its rule off:
  - a pending verification raises the `verify` alert with `operation: 'verify'`, and no row holds the link, for any reader;
  - a caller without `config:change` is refused `verify`, and gets no link;
  - a holder of `config:change` gets the link, and a verified read drops the alert and probes the agent again;
  - no problem line holds the link.
- `packages/agent-acp/test/agent-acp-verification.test.ts` holds these cases:
  - the reader takes the link at `accounts.google.com` after the row's `says`;
  - a link over `http:`, at another host, at a host that only ends with an allowed one, with a user name or a port, is never answered;
  - output without `says` answers no link; an exit 0 answers `verified`;
  - a turn answered with the chunk ends `authRequired`, with the link in `_meta` and not in the message;
  - the agent's verifier says it pending, and its `probeChanged` listener is called;
  - a completed turn clears it;
  - no line the bridge logs holds the link;
  - a record that does not run the row's own command reads no verification.
- `packages/server/test/wire-writer.test.ts` shows the link's query as `<redacted>`.
- `node tools/test-run.mjs packages/sdk`, `packages/agent-acp` and `packages/server` pass.

## Resume

Done 2026-12-08. Departures and findings:

- The agent-acp cases are in `agent-acp-verification.test.ts`, the package's naming, and the fixture gained an `agyverify` prompt that answers agy's chunk.
- The fake `agy` uses shell builtins only, since the record's PATH holds its own folder alone.
- `removeAnsiEscapeCodes` is exported from the sdk, so the reader strips escapes as the channel does.
- A read runs at most 8 seconds, under the 10 seconds a check gives a probe, which now runs it.
- The agent's `probeChanged` fires for every record of the same program, so the host probes each of them again; a probe reads the verification once more, and the loop stops once nothing moves.
- `verify` asks no confirmation, since it only reads; the plan's *Answers* did not say.
- `PLUGINS.md`'s alert table gained the `login` row that the login plan raised and did not list.
- Each security case was checked to fail with its rule off: the host, the scheme and the `says` words of the link rule; the row with the link on it; the `config:change` grant on `verify`; the link in the turn's message; a logged link; the row's own-command gate; and the `--wire` rule.
