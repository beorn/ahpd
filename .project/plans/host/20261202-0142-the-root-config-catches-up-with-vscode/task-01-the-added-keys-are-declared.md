---
title: The added keys are declared
status: todo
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

