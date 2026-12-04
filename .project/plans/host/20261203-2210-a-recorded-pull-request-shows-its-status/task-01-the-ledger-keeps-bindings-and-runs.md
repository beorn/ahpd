---
title: The ledger keeps bindings and runs
status: done
depends: []
layer: "sdk, server"
refs:
  - "[code://packages/sdk/src/types/host.ts#L1360-L1378](../../../../packages/sdk/src/types/host.ts#L1360-L1378) - `rootConfigStore`, the port shape the ledger's storage copies"
  - "[code://packages/sdk/src/types/host.ts#L1505-L1510](../../../../packages/sdk/src/types/host.ts#L1505-L1510) - `RootConfigStore`"
  - "[code://packages/server/src/rootconfigstore.ts#L38-L63](../../../../packages/server/src/rootconfigstore.ts#L38-L63) - read once, say a problem, leave a bad file alone"
  - "[code://packages/server/src/config.ts#L992-L1001](../../../../packages/server/src/config.ts#L992-L1001) - `rootConfigPath`, which the ledger's path sits beside"
  - "[code://packages/server/src/commands/run.ts#L1681-L1691](../../../../packages/server/src/commands/run.ts#L1681-L1691) - where the daemon hands the host its stores"
  - "[code://packages/sdk/src/utils/jsonfile.ts](../../../../packages/sdk/src/utils/jsonfile.ts) - the read outcomes and the 0600 write"
  - "[code://packages/sdk/src/host/lifecycle.ts#L637-L643](../../../../packages/sdk/src/host/lifecycle.ts#L637-L643) - where a deleted session's records are forgotten"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L15-L175 - the store
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/node/artifactIntegrationStorage.ts#L27-L71 - the file
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactRuntime.ts#L137 - the authority
---

## Objective

The host holds one artifact integration ledger, `{ version: 1, authority, revision, bindings, runs }`, as VS Code's `ArtifactIntegrationState`.
The daemon keeps it in `artifact-integrations.json` beside `root-config.json`, and a host given no storage keeps it in memory.
Nothing in this plan writes a binding: the later plans write through this store.

## Files

- `CREATE: packages/sdk/src/types/artifactintegrations.ts` - `ArtifactRecord`, `ArtifactOrigin`, `ArtifactAuthority`, `ArtifactStoredBinding`, `ArtifactRun` and `ArtifactIntegrationState`, as VS Code names them.
- `CREATE: packages/sdk/src/host/artifactledger.ts` - the store: one queue, the revision, pruning, the authority and a session's removal.
- `UPDATE: packages/sdk/src/types/host.ts:1378` - add `artifactIntegrationStorage?`, the port with `resource`, `read()` and `write(text)`, beside `rootConfigStore`.
- `UPDATE: packages/sdk/src/host/lifecycle.ts:643` - a deleted session leaves the ledger too.
- `CREATE: packages/server/src/artifactledgerstore.ts` - the file storage: a temporary file at 0600, synced, renamed, and its folder synced.
- `UPDATE: packages/server/src/config.ts:1001` - add `artifactIntegrationsPath()`, `artifact-integrations.json` in `configDir()`.
- `UPDATE: packages/server/src/commands/run.ts:1687` - hand the host the file storage, with `onProblem` to the log.
- `CREATE: packages/sdk/test/artifact-ledger.test.ts` - the store's cases.
- `CREATE: packages/server/test/artifact-ledger-file.test.ts` - the file's cases.

## Steps

1. Copy the ledger types from VS Code's `artifactIntegrationStore.ts#L17-L37` and `artifactIntegration.ts#L18-L39`, field for field.
2. Copy `ArtifactRun` from `artifactIntegration.ts#L421-L458`, so a later plan adds no field.
3. Declare the port `ArtifactIntegrationStorage` with `resource?: string`, `read(): Promise<string | undefined>` and `write(text): Promise<void>`.
4. Make the authority `host:` and the SHA-256 hex of `resource`, or `ephemeral:<uuid>` without storage, with `targetHost: 'self'` and `location: 'host'`.
5. Read the storage once: no text is an empty ledger at revision 0.
6. Refuse a malformed ledger, or one of another authority, with "Invalid artifact integration ledger", and never write it.
7. Run each `transact(change)` in one queue on a copy of the state.
8. Write nothing when the change leaves the state equal; otherwise raise `revision` by one and write the whole state.
9. Prune settled runs to 200 per binding as `artifactIntegrationStore.ts#L83-L122` does, keeping what budgets and repeat protection read.
10. Publish the new state only after the write succeeds.
11. Leave the state and the file as they were when the write fails before the rename.
12. Raise `ArtifactStorageCommitError` for a failure after the rename, and refuse every later change until the host restarts.
13. Add `forgetSession(session)`: drop its bindings and their settled runs, and keep a binding with an unsettled run.
14. Call `forgetSession` where `lifecycle.ts` forgets a deleted session, and not where it unloads one.
15. Write the file storage: `<path>.<uuid>.tmp` at 0600, `fsync`, rename over the ledger, `fsync` the folder.
16. Report a file the storage cannot read through `onProblem`, as `rootconfigstore.ts` reports one.

## Validation

- `artifact-ledger.test.ts` holds these cases, each named after the VS Code behaviour it copies:
  - "a missing ledger is empty at revision 0", after [artifactIntegrationStore.ts#L136-L145](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L136-L145).
  - "the store refuses a ledger of another authority and keeps it", in VS Code's words, after [#L60-L81](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L60-L81).
  - "a change that leaves the state equal writes nothing", after [#L147-L175](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L147-L175).
  - "each change raises the revision by one and writes the whole state", after the same lines.
  - "a write prunes settled runs to 200 per binding", after [#L83-L122](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L83-L122).
  - "a failed write publishes nothing and stops later changes", after [artifactIntegrations.test.ts#L657-L672](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/common/artifactIntegrations.test.ts#L657-L672).
  - "a deleted session loses its bindings once nothing runs", after [artifactIntegrations.test.ts#L394-L440](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/common/artifactIntegrations.test.ts#L394-L440).
  - "the authority is host and the hash of the file, or ephemeral without one", after [agentHostArtifactRuntime.ts#L137](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactRuntime.ts#L137).
- `artifact-ledger-file.test.ts` holds these cases:
  - "a failure before the rename leaves the file and the state unchanged", after [artifactIntegrationStorage.test.ts#L32-L42](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/node/artifactIntegrationStorage.test.ts#L32-L42).
  - "a failure after the rename is a commit error", after [artifactIntegrationStorage.test.ts#L45-L84](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/test/node/artifactIntegrationStorage.test.ts#L45-L84).
  - "the storage writes the file at 0600 and leaves no temporary file", on Linux and macOS only.
  - "the storage reports an unreadable file once and leaves it", as `rootconfigstore.test.ts` checks the root config.
- Each case waits for a write by the clock, up to `WAIT_MS` from `tools/wait.ts`, never by a count of ticks.
- `npm test -w packages/sdk`, `npm test -w packages/server` and `npm run typecheck` pass.

## Resume
The ledger is built: `artifactledger.ts` holds the store, `artifactledgerstore.ts` the file, and the daemon hands the host `artifact-integrations.json` beside `root-config.json`.
