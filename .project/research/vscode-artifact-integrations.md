---
title: VS Code's artifact integrations, and whether they move Agent Merge's state
date: 2026-12-02
refs:
  - git://github.com/microsoft/vscode@9f04a0193e28 - the VS Code source read for this note
  - git://github.com/microsoft/vscode@ddbdd50a9ed1 - the proposal the brief cites; its Agent Merge lines read as at `9f04a0193e28`, without the Create PR Autopilot line
  - git://c4a6abb76 - ahpd main when this note was written
  - "[briefs/artifact-integrations.md](../briefs/artifact-integrations.md) - the brief this note serves"
  - "[plans/host/20261202-0142-agent-merge-runs-per-folder/plan.md](../plans/host/20261202-0142-agent-merge-runs-per-folder/plan.md) - the plan that waits for the answer"
  - "[research/vscode-extensions-plugins-and-customizations.md](vscode-extensions-plugins-and-customizations.md) - the older section *Artifact integrations*, the four tools and the five automation options"
  - "[code://packages/sdk/src/vscoderootconfig.ts#L245-L250](../../packages/sdk/src/vscoderootconfig.ts#L245-L250) - ahpd declares the root key `artifactIntegrations`, and nothing reads it"
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L8-L14 - integrations do not use Agent Merge's controller or configuration, and switching keeps per-session choices
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/artifactToolsConfiguration.ts#L15-L22 - `chat.artifactIntegrations.enabled` and its description
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeConfiguration.ts#L10-L13 - `isAgentMergeEnabled`, false while the root key `artifactIntegrations` is on
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeController.ts#L587-L598 - the controller pauses a session and leaves its folder entries
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L55-L56 - `agentMergeGuidance`, how a request for Agent Merge maps to the pull request integration
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L31-L33 - `artifactBindingId`, the key of an integration's state
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentServiceComposition.ts#L353-L354 - the integration ledger file `artifact-integrations.json`
  - https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostPullRequestOperationHandler.ts#L399-L402 - Create PR without Agent Merge turns the folder's entry off
---

# VS Code's artifact integrations

This note answers one question for the plan [agent-merge-runs-per-folder](../plans/host/20261202-0142-agent-merge-runs-per-folder/plan.md): do artifact integrations move Agent Merge's state? It was read at VS Code `9f04a0193e28`. The proposal's lines on Agent Merge read the same at `ddbdd50a9ed1`, which the brief cites, except that it has no Create PR Autopilot line. VS Code paths are relative to `src/vs/` and every link is at `9f04a0193e28`.

## What an artifact integration is

An integration adds live state, actions and opt-in automation to an artifact that a session recorded, such as a pull request. The setting `chat.artifactIntegrations.enabled` turns it on, on by default in Insiders, and the window sends it to the host as the root key `artifactIntegrations` ([artifactToolsConfiguration.ts#L15-L22](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/artifactToolsConfiguration.ts#L15-L22)).

- The state of one integration on one artifact is a binding, keyed by authority, session, artifact id and integration id ([artifactIntegration.ts#L31-L33](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L31-L33)).
- A binding holds the consent, the automation configuration and a checkpoint ([artifactIntegrationStore.ts#L17-L29](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L17-L29)).
- The host keeps every binding and run in one ledger, `artifact-integrations.json`, beside the root config file ([agentServiceComposition.ts#L353-L354](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentServiceComposition.ts#L353-L354)). It is not in the session config.
- The built-in integration is `github.pullRequest` ([githubPullRequestArtifact.ts#L16](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/githubPullRequestArtifact.ts#L16)). Its automation options are `addressReviews`, `fixCI`, `resolveConflicts`, `markReady` and `merge` ([githubPullRequestArtifact.ts#L20-L45](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/githubPullRequestArtifact.ts#L20-L45)).

The agent's four tools and the options are in *Artifact integrations* of [vscode-extensions-plugins-and-customizations.md](vscode-extensions-plugins-and-customizations.md).

### The five methods

The methods are VS Code extension methods, not AHP: the host advertises `vscode.artifactIntegrations: 1` in its initialize metadata ([proposal#L1017](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L1017)).

| Method | Sent by | What it carries | Source |
| --- | --- | --- | --- |
| `vscode/artifactIntegrations` | client | A request to the host's integrations: acquire and release, configure, invoke, cancel, details and history | [proposal#L1017-L1019](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L1017-L1019) |
| `vscode/artifactIntegrations/update` | host | A sequenced update of a stream the client acquired | [proposal#L1017](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L1017) |
| `vscode/clientArtifactIntegrations/register` | client | The catalog of integrations the client coordinates, such as those of extensions | [proposal#L110](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L110) |
| `vscode/clientArtifactIntegrations` | host | A request the client serves, with the same artifact protocol | [proposal#L110](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L110) |
| `vscode/clientArtifactIntegrations/update` | client | The client's protocol updates, forwarded to the host | [proposal#L110](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L110) |

The host side of the client channel is a registry of what each client offers, "without moving their authority" ([clientArtifactIntegrations.ts#L10-L19](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/clientArtifactIntegrations.ts#L10-L19)).

## How Agent Merge relates to the pull request integration

They are two systems, and the setting picks one. The proposal says so at its top:

> Artifact integrations do not use Agent Merge's controller, configuration, or permission mode and do not change scheduled Automations. ([proposal#L8](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L8))

> Do not migrate Agent Merge, the GitHub pill, or scheduled Automations in the first framework change. ([proposal#L1023](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L1023))

The pull request integration "carries" Agent Merge only where a person or an agent asks for it:

- The tool `set_artifact_automation` and the first turn's guidance map a request for Agent Merge to the integration's options ([artifactIntegrationServerTools.ts#L55-L56](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L55-L56), [#L93](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L93), [#L156](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactIntegrationServerTools.ts#L156)). The text reads: "when the user asks to enable Agent Merge for a recorded pull request, turn on its `addressReviews`, `fixCI`, and `resolveConflicts` options, plus `merge` only when they also ask for merging".
- The Create PR form shows Autopilot where it would show Agent Merge. Its comment reads: "Autopilot replaces Agent Merge where artifact integrations are enabled, so either stands in for the other" ([createPullRequestWidget.ts#L573-L578](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessionChanges/browser/createPullRequestWidget.ts#L573-L578)).
- The host applies the Autopilot choice to the recorded pull request's binding, as the person's consent ([agentHostPullRequestAutopilot.ts#L52-L76](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostPullRequestAutopilot.ts#L52-L76)).

Both paths write the integration's binding. Neither reads nor writes `agentMerge.folders`.

The brief's open point on Create PR is decided. The form trusts the host's `agentMergeAvailable` once details arrive, and reads the window's setting only while they load ([createPullRequestWidget.ts#L568-L578](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessionChanges/browser/createPullRequestWidget.ts#L568-L578)). A host that answers `agentMergeAvailable: true` and no `autopilotAvailable` gets `agentMerge: true` from a window with integrations on.

## Do integrations move Agent Merge's state?

No. Under integrations, Agent Merge's per-folder state stays Agent Merge's: the same session config keys, keyed by the same working-directory key. Agent Merge pauses. Nothing re-keys its state, copies it into the integration, or clears it. The plan can build `agentMerge.folders` as written.

### The evidence

1. The proposal says switching keeps per-session choices and restores them:

   > While integrations are enabled, Agent Merge is effectively disabled in both the client and host without rewriting its user setting or per-session choices. [...] Switching back restores the selected system's saved opt-ins, subject to its normal validation and permissions. ([proposal#L14](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/ARTIFACT_INTEGRATIONS_PROPOSAL.md#L14))

   The setting's own text says the same: "Switching stops the previous system's automation without clearing saved choices or history. Previously enabled rules can resume when switching back." ([artifactToolsConfiguration.ts#L17](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/artifactToolsConfiguration.ts#L17))

2. The host turns Agent Merge off by one gate, not by a change to its state ([agentMergeConfiguration.ts#L10-L13](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeConfiguration.ts#L10-L13)):

   ```ts
   return configurationService.getRootValue(agentMergeRootConfigSchema, AgentMergeConfigKey.Enabled) === true
   	&& configurationService.getRootValue(platformRootSchema, AgentHostArtifactIntegrationsConfigKey) !== true;
   ```

3. With the gate closed, the controller stops each runtime and returns. It does not call `_clearDisabledFolderLifecycle`, so the folder entries and their controller state stay ([agentMergeController.ts#L587-L598](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeController.ts#L587-L598)):

   ```ts
   if (!this._isFeatureEnabled()) {
   	...
   	for (const key of this._runtimeKeysForSession(session)) {
   		this._stopRuntime(key);
   	}
   	return;
   }
   ```

   A root config change runs this for every session ([agentMergeController.ts#L258-L266](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeController.ts#L258-L266)). The same gate hides the Agent Merge tools ([agentMergeServerTools.ts#L157-L160](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/agentMergeServerTools.ts#L157-L160), [agentMergeTools.ts#L66-L68](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentMergeTools.ts#L66-L68)).

4. When the gate opens again, the host restores the sessions whose folder entries are still on ([agentService.ts#L1700-L1712](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L1700-L1712)). Its comment reads: "Turning the feature on resumes monitoring for persisted enabled sessions that are not in memory." The index it reads follows `isAnyAgentMergeEnabled` over the folder entries, whatever the gate says ([agentService.ts#L4809-L4817](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentService.ts#L4809-L4817)).

5. The folder entries are keyed as the plan says: `agentMerge.folders[workingDirectoryKey]` for the client's choice and `agentMerge.controller.folders[workingDirectoryKey]` for the host's state ([AGENTS.md#L685](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/AGENTS.md#L685), [agentMerge.ts#L604-L635](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/agentMerge.ts#L604-L635)). AGENTS.md names no integration in that paragraph.

6. Only four files outside tests name `agentMerge.folders`: `common/sessionConfigKeys.ts`, `common/agentMerge.ts`, `node/agentService.ts` and the window's `baseAgentHostSessionsProvider.ts`. None of them is integration code, and `platform/artifactIntegrations/` names no Agent Merge symbol. This is a search of the source at `9f04a0193e28`.

7. The window stops writing the entries while integrations are on. Its Agent Merge commands need the setting off ([agentMergeActions.ts#L41-L49](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/sessions/contrib/providers/agentHost/browser/agentMergeActions.ts#L41-L49), [#L201-L204](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/sessions/contrib/providers/agentHost/browser/agentMergeActions.ts#L201-L204)). It shows a folder's Agent Merge as off while the entry stays on ([sessionAgentMerge.ts#L89-L92](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessions/browser/sessionAgentMerge.ts#L89-L92)).

### One write under integrations

Create PR does write the folder entry while integrations are on, under the same key. The form sends `agentMerge: this.mergeMode === 'agent'`, which is false when it offers Autopilot ([createPullRequestWidget.ts#L822](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/workbench/contrib/sessionChanges/browser/createPullRequestWidget.ts#L822)). The host then turns the pull request folder's entry off ([agentHostPullRequestOperationHandler.ts#L399-L402](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostPullRequestOperationHandler.ts#L399-L402)):

```ts
this._validateAgentMergeAvailable(options);
if (submitted && !submitted.agentMerge) {
	this._disableAgentMerge(sessionUri, ownerUri);
}
```

`_disableAgentMerge` writes `enabled: false` and keeps `overrides` and `chat` ([agentHostPullRequestOperationHandler.ts#L552-L569](https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/agentHostPullRequestOperationHandler.ts#L552-L569)). So a Create PR under integrations ends the folder's saved Agent Merge choice, and switching back does not resume it for that folder. It is the folder's own entry that changes, not its key.

### What it means for `agentMerge.folders`

- The plan's keys, its legacy `agentMerge` reading and its per-folder watch match VS Code under integrations too.
- ahpd's root key `artifactIntegrations` is declared and unread ([`code://packages/sdk/src/vscoderootconfig.ts#L245-L250`](../../packages/sdk/src/vscoderootconfig.ts#L245-L250)). To match VS Code, the plan's watch pauses while that key is on, and leaves the folder entries as they are. The plan does not say this yet.
- VS Code keeps Autopilot state in its own ledger, keyed by artifact. An integration plan builds that later, and it does not change this plan's keys.
- A later `create-pr` with Autopilot turns the folder's entry off, as *One write under integrations* says. That belongs to the plan that adds `autopilot` to `create-pr`.

## What the source does not decide

- Softov's answer of 2026-11-30 in the brief says Agent Merge "becomes the pull request integration's repair and merge rules". VS Code does that only at request time, by the agent guidance and the Create PR form. It keeps two stores and migrates nothing. Whether ahpd should go further and turn saved folder entries into integration rules is not in VS Code. Softov answered on 2026-12-03: "for now it does not", recorded in [specs/git-and-changes.md](../specs/git-and-changes.md).
- Agent Merge is per folder and branch, and an integration binding is per recorded artifact. No VS Code code maps one to the other, so a folder entry has no defined integration binding.
- The source does not say what a person sees when a folder's Agent Merge entry and its pull request's Autopilot rules are both on. Only one system runs at a time, so it does not arise at run time.
- Not checked: how the Agent Merge controller and the pull request integration share the repair prompts.
