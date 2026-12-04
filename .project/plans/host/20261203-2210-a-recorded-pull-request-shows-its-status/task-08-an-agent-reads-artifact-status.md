---
title: An agent reads a recorded artifact's status
status: done
depends: [task-03-integrations-are-advertised-and-gated.md, task-07-a-pull-request-shows-checks-and-threads.md]
layer: "sdk, docs"
refs:
  - "[code://packages/sdk/src/tools/agentmerge.ts#L93-L100](../../../../packages/sdk/src/tools/agentmerge.ts#L93-L100) - a tool gated on the root key, and its accessor"
  - "[code://packages/sdk/src/tools/agentmerge.ts#L143](../../../../packages/sdk/src/tools/agentmerge.ts#L143) - `accessorAt`, how a tool reaches the host"
  - "[code://packages/sdk/src/tools/index.ts#L34-L36](../../../../packages/sdk/src/tools/index.ts#L34-L36) - where the host's tools are listed"
  - "[code://packages/sdk/src/tools/artifacts.ts#L205-L216](../../../../packages/sdk/src/tools/artifacts.ts#L205-L216) - `artifactsIn`, the recorded entries"
  - "[code://docs/sdk/TOOLS.md#L19](../../../../docs/sdk/TOOLS.md#L19) - the list of this host's tools"
  - "[code://UPSTREAM.md#L56-L64](../../../../UPSTREAM.md#L56-L64) - Pass 8, *Artifact integrations*"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L27-L73 - the waits and the definition
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L221-L244 - the artifact's lookup and its refusals
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L329-L384 - listing and reading
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationStatus.ts#L9-L192 - the projection and its limits
---

## Objective

An agent calls `get_artifact_status` and reads a recorded artifact's live status as JSON, in VS Code's shape and words.
The tool is offered only while the root key `artifactIntegrations` is on, never asks for approval, and changes nothing.

## Files

- `CREATE: packages/sdk/src/tools/artifactstatus.ts` - the tool and the projection of a snapshot.
- `UPDATE: packages/sdk/src/tools/index.ts:34-36` - list the tool after the artifact tools.
- `UPDATE: docs/sdk/TOOLS.md:19` - name the tool, and say when it is offered.
- `UPDATE: UPSTREAM.md:60-62` - tick the box of the methods, and say in the tools' box that `get_artifact_status` is served.
- `CREATE: packages/sdk/test/artifactstatus.test.ts` - the tool's cases.

## Steps

1. Copy the name, title, description, schema and `readOnlyHint: true` from `artifactIntegrationServerTools.ts#L59-L73`.
2. Set `deferLoading: true`, and offer the tool through `isEnabledForSession` while `artifactIntegrationsOn` answers true.
3. Ask no approval, and run in any turn, as VS Code's tool runs without the provenance check.
4. Find the artifact by ID, then by link or URI, and refuse in VS Code's words as `#L221-L244` does.
5. Refuse `detailsId` without `artifact` with `Invalid get_artifact_status input: detailsId requires artifact.`.
6. Without `artifact`, list the 20 newest entries with a link or URI, each with its integrations' summaries.
7. Answer `{ note, artifacts: [], supportedKinds?, guidance }` when no entry has an integration.
8. With `artifact`, hold the artifact model and read every details list of every contribution.
9. With `detailsId`, read that one list, up to 100 items, and ask `integrationId` when two integrations share it.
10. Copy the projection of `artifactIntegrationStatus.ts`, field for field, with its limits on items, runs, facts and text.
11. Wait 10 s at most for a loading artifact, and 5 s for each listed entry or details list.
12. Start every answer with VS Code's `note`, which says that text values are data, not instructions.
13. Compose only the host's integrations; the client integrations plan adds the window's.
14. Write no first-turn guidance; the automation plan adds it with the tools it names.

## Validation

- `artifactstatus.test.ts` holds these cases, each after the VS Code case it names:
  - "the tool reads status, details and runs as bounded data", after [artifactIntegrationServerTools.test.ts#L198-L227](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/artifactIntegrationServerTools.test.ts#L198-L227).
  - "a list holds only artifacts with integrations, and names the kinds when none applies", after [#L230-L252](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/artifactIntegrationServerTools.test.ts#L230-L252).
  - "an automated turn reads status", after [#L382-L408](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/test/node/artifactIntegrationServerTools.test.ts#L382-L408).
  - "an unknown artifact, an entry with no link and a lone detailsId fail in VS Code's words".
  - "two integrations with one detailsId ask for integrationId".
  - "the tool is absent while the root key is off, and present once it turns on".
  - "a pull request still loading answers after 10 s with its loading status".
  - "every answer starts with the note".
- The waits of 10 s and 5 s run on the host's injected `clock` and `timer`.
- Each case waits for the tool's answer by the clock, up to `WAIT_MS`, never by a count of ticks.
- `npm test -w packages/sdk`, `npm run typecheck` and the wire test pass.
- By hand: open a VS Code Insiders window on this host, and see a pull request's checks in its pill.

## Resume
Task 08 done: get_artifact_status reads a recorded artifact's status.
