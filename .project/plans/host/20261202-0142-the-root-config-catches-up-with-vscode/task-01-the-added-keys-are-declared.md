---
title: The added keys are declared
status: done
depends: []
layer: "sdk"
refs:
  - "[code://packages/sdk/src/vscoderootconfig.ts#L63](../../../../packages/sdk/src/vscoderootconfig.ts#L63) - `vscodeRootProperties`"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L355-L361](../../../../packages/sdk/src/vscoderootconfig.ts#L355-L361) - `mcpSkillsServerApprovals`, the shape of a host-written key"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostSchema.ts#L902-L1268 - the properties to copy
---

## Objective

The root schema declares each key a VS Code window pushes to a remote host, and `mcpSamplingAllowedServers`, each with VS Code's property.

## Files

- `UPDATE: packages/sdk/src/vscoderootconfig.ts:63` - the new properties, each with a comment that names its VS Code line.
- `UPDATE: packages/sdk/test/root-config.test.ts` - the declared keys.
- `UPDATE: UPSTREAM.md:85-92` - tick the boxes this task closes.

## Steps

1. In VS Code at `9f04a0193e28`, find who pushes `http.proxySupport`, `http.systemCertificates` and `http.systemCertificatesNode` to a remote host.
2. Declare each one a window pushes to a remote host, and leave out the others.
3. If the search cannot tell, stop and ask Softov with what you found.
4. Declare `computerUseEnabled`, `githubArtifactMarkReadyIgnoredChecks`, `gitCoalesceReads`, `modelRouter.enabled`, `modelRouter.decisionModel` and `prewarmSessions`.
5. Declare `mcpSamplingAllowedServers` as VS Code declares it.
6. Copy each property as upstream wrote it: type, title, description, default and items.
7. Leave out the keys VS Code pushes to its local host only.

## Validation

- `root-config.test.ts` lists the new keys in the schema.
- `pnpm -s typecheck` and the wire test pass.

## Resume

Step 3 is answered. At `9f04a0193e28`, the three `http.*` settings register `agentHost: { scope: AgentHostConfigurationSyncScope.Ambient }`. They are in `request.ts`: `http.proxySupport` at https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/request/common/request.ts#L388, `http.systemCertificates` at https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/request/common/request.ts#L395, and `http.systemCertificatesNode` at https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/request/common/request.ts#L406, each at `9f04a0193e28`. In https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentHostConfigurationSync.ts#L112-L130, `Ambient` reaches a Local host and a RemoteExtensionHost only, never a Remote agent host. No window pushes them to ahpd, so they are not declared.

`agentHostSchema.ts:1197` sets `modelRouter.decisionModel`'s default to `MODEL_ROUTER_DEFAULT_DECISION_MODEL`. The reviewer supplied `modelRouterConfig.ts` at `9f04a0193e28`, and its literal is `gpt-6-luna-decisions` (L13).

The build declared the six remote keys and `mcpSamplingAllowedServers` in `vscoderootconfig.ts`, each with the property from `agentHostSchema.ts` at `9f04a0193e28`.
`root-config.test.ts` lists all seven and pins the two array properties and the model router default.
`UPSTREAM.md` records the declarations and leaves the dropped keys to task 02.
`pnpm exec tsc -p tsconfig.json --noEmit` passes, and `root-config.test.ts` passes with 40 tests.

