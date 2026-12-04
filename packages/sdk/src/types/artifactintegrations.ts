/**
 * The shapes of artifact integrations: a recorded entry, its bindings and runs,
 * and the ledger that keeps them.
 *
 * Copied field for field from VS Code's, so a window reads what this host
 * writes and a later plan adds no field.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L18-L39
 */

/** Any JSON value a binding's checkpoint or a run's input may hold. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L15
export type ArtifactJsonValue = null | boolean | number | string | readonly ArtifactJsonValue[] | { readonly [key: string]: ArtifactJsonValue };

/** The chat, and the turn, that recorded an entry. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L19-L22
export interface ArtifactOrigin {
  chat: string;
  turnId?: string;
}

/** A recorded entry, as an integration sees it. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L24-L30
export interface ArtifactRecord {
  id: string;
  resource: string;
  label: string;
  isArtifact?: boolean;
  origin?: ArtifactOrigin;
}

/** Who runs an integration: this host, as `host` at `self`. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L36-L40
export interface ArtifactAuthority {
  id: string;
  targetHost: string;
  location: 'host' | 'client';
}

/** Where an automation option's choice is offered, with what it may run. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L222-L242
export type ArtifactAutomationOption = {
  id: string;
  label: string;
  description: string;
  actionIds: readonly string[];
  maxAttempts: number;
  consentVersion?: string;
} & (
  | { kind: 'boolean'; defaultValue: false }
  | {
    kind: 'enum';
    choices: readonly { value: string; label: string; description?: string }[];
    disabledValue: string;
    defaultValue: string;
  }
);

/** Who asked for a change: a person, or an agent through its tools. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L251-L258
export type ArtifactActor =
  | { kind: 'user' }
  | { kind: 'agent'; chat: string; turnId?: string; autoApproved?: boolean };

/** Why an automation was turned off by itself. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L244-L249
export interface ArtifactAutomationDisablement {
  reason: string;
  attempts: number;
  lastRunId?: string;
}

/** An integration's automation values on one binding. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L260-L274
export interface ArtifactAutomationConfiguration {
  revision: number;
  values: Record<string, boolean | string>;
  generations: Record<string, number>;
  enabledAt?: Record<string, number>;
  grants?: Record<string, ArtifactActor>;
  disabledBy?: Record<string, ArtifactActor>;
  disablements: Record<string, ArtifactAutomationDisablement>;
}

/** The state of one integration on one recorded entry of one session. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L17-L29
export interface ArtifactStoredBinding {
  id: string;
  session: string;
  artifact: ArtifactRecord;
  integrationId: string;
  runtimeId: string;
  credentialScope: string;
  resourceKey: string;
  options: readonly ArtifactAutomationOption[];
  consent: Record<string, string>;
  configuration: ArtifactAutomationConfiguration;
  checkpoint: { revision: number; value?: ArtifactJsonValue };
}

/** The states a run passes through. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L420
export type ArtifactRunState = 'queued' | 'preparing' | 'blocked' | 'submitted' | 'running' | 'completed' | 'skipped' | 'failed' | 'cancelled' | 'interrupted';

/** What a prompt run was handed to. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L422-L424
export type ArtifactPromptReceipt =
  | { kind: 'queued'; queuedMessageId: string }
  | { kind: 'turn'; turnId: string };

/** One run of an action on a binding. This plan writes none; a later one does. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L426-L458
export interface ArtifactRun {
  id: string;
  bindingId: string;
  integrationId: string;
  actionId: string;
  actionKind: 'code' | 'prompt';
  actionConsent: string;
  source: 'manual' | 'automation';
  requestedBy?: ArtifactActor;
  generalAction?: boolean;
  requestId: string;
  state: ArtifactRunState;
  createdAt: number;
  updatedAt: number;
  reason: string;
  input?: ArtifactJsonValue;
  optionId?: string;
  configurationRevision?: number;
  generation?: number;
  occurrenceKey?: string;
  retryOf?: string;
  chat?: string;
  admission?: 'atomic' | 'bestEffort';
  receipt?: ArtifactPromptReceipt;
  prompt?: { text: string; details?: readonly unknown[] };
  presentation?: Record<string, unknown>;
  dispatched: boolean;
  indeterminate?: boolean;
  result?: ArtifactJsonValue;
}

/** The ledger: every binding and run, one file. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L31-L37
export interface ArtifactIntegrationState {
  version: 1;
  authority: string;
  revision: number;
  bindings: ArtifactStoredBinding[];
  runs: ArtifactRun[];
}

/**
 * Where the ledger is kept: one text, read once and written whole.
 *
 * A successful write is durable and atomic; only an
 * `ArtifactStorageCommitError` may reject after the new text replaced the old.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactRuntime.ts#L157-L161
 */
export interface ArtifactIntegrationStorage {
  /** What names the file, hashed into the authority; left out, the ledger is in memory and ephemeral. */
  resource?: string;
  /** The text kept last, or nothing where none was. */
  read(): Promise<string | undefined>;
  /** Keep this text in place of what was kept. */
  write(text: string): Promise<void>;
}

/** Whether a view or its details can be trusted to be current. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L41-L56
export type ArtifactAvailability =
  | { kind: 'available'; observedAt?: number }
  | { kind: 'loading' }
  | { kind: 'stale' | 'unavailable' | 'error'; reason: string; observedAt?: number }
  | { kind: 'authenticationRequired'; reason: string; observedAt?: number; authorizationUrl?: string };

/** An icon, by the id of a codicon, and the id of a theme colour. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L58-L61
export interface ArtifactIcon {
  id: string;
  colorId?: string;
}

/** One part of an artifact's presentation: an icon, a label, and the details it opens. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L63-L70
export interface ArtifactPartPresentation {
  icon: ArtifactIcon;
  label: string;
  /** A plain-text explanation of a compact label, including its status. */
  description?: string;
  detailsId: string;
}

/** The presentation of the artifact as a whole. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L72-L75
export interface ArtifactMainPresentation extends ArtifactPartPresentation {
  /** Labels the artifact where it shows as a pill of its own. */
  pillLabel?: string;
}

// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L77-L79
export interface ArtifactSectionPresentation extends ArtifactPartPresentation {
  id: string;
}

/** How one artifact contributes to a group of artifacts sharing a `groupId`. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L86-L89
export interface ArtifactGroupPresentation {
  icon: ArtifactIcon;
  priority: number;
}

/** An independent state list, with or without a compact section. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L91-L97
export interface ArtifactDetailsList {
  id: string;
  label: string;
  icon?: ArtifactIcon;
  detailsId: string;
}

// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L99-L102
export interface ArtifactActionAvailability {
  enabled: boolean;
  disabledReason?: string;
}

// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L104-L108
export interface ArtifactActionView extends ArtifactActionAvailability {
  id: string;
  chatAvailability?: Record<string, ArtifactActionAvailability>;
}

/** What one integration shows of one artifact. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L110-L129
export interface ArtifactContributionView {
  availability: ArtifactAvailability;
  main?: ArtifactMainPresentation;
  groupId?: string;
  group?: ArtifactGroupPresentation;
  sections: readonly ArtifactSectionPresentation[];
  lists?: readonly ArtifactDetailsList[];
  stateActions: readonly ArtifactActionView[];
  generalActions: readonly ArtifactActionView[];
  automationAvailability: readonly { id: string; available: boolean; unavailableReason?: string; enablement?: ArtifactActionAvailability }[];
}

/** What a details link offers. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L131-L134
export type ArtifactDetailsLink =
  | { kind: 'action'; actionId: string }
  | { kind: 'automation'; optionId: string };

/** An action on one details item, such as rerunning a check. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L136-L147
export interface ArtifactItemActionDescriptor {
  id: string;
  iconId: string;
  label: string;
  actionId?: string;
}

// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L163-L171
export interface ArtifactDetailsItem {
  id: string;
  icon: ArtifactIcon;
  label: string;
  description?: string;
  resource: string;
  /** IDs of the details' `itemActions` that currently apply to this item. */
  actions?: readonly string[];
}

/** One list of an artifact, as a window draws it. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L173-L186
export interface ArtifactDetails {
  availability: ArtifactAvailability;
  title: string;
  description?: string;
  descriptionFormat?: 'plaintext' | 'markdown';
  facts?: readonly { id: string; label: string; value: string }[];
  links: readonly ArtifactDetailsLink[];
  itemActions?: readonly ArtifactItemActionDescriptor[];
  items: readonly ArtifactDetailsItem[];
  completeness: 'complete' | 'partial';
}

/** A protected resource challenge, never a credential. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L271-L275
export interface ArtifactAuthenticationRequest {
  resource: string;
  authorizationServers?: readonly string[];
  scopes?: readonly string[];
}

/** An action an integration offers, as the snapshot names it. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L330-L340
export interface ArtifactActionDescriptor {
  id: string;
  iconId: string;
  label: string;
  activityLabel?: string;
  kind: 'code' | 'prompt';
  consentVersion?: string;
}

/** What one integration contributes to an artifact. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L460-L478
export interface ArtifactContributionSnapshot {
  integrationId: string;
  authority?: ArtifactAuthority;
  label: string;
  groupLabel?: string;
  resourceKey?: string;
  view: ArtifactContributionView;
  actions: readonly ArtifactActionDescriptor[];
  options: readonly ArtifactAutomationOption[];
  configuration: ArtifactAutomationConfiguration;
  authentication?: ArtifactActionAvailability & { handledByIntegration?: boolean };
}

/** What a subscription to one artifact sends, whole. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L480-L487
export interface ArtifactSnapshot {
  authority: ArtifactAuthority;
  session: string;
  artifact: ArtifactRecord;
  contributions: readonly ArtifactContributionSnapshot[];
  mainIntegrationId?: string;
  runs: readonly ArtifactRun[];
}

/** What a window asks of `vscode/artifactIntegrations`. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L22-L37
export type ArtifactIntegrationRequest =
  | { kind: 'acquire'; subscription: string; session: string; artifactId: string }
  | { kind: 'release'; subscription: string }
  | { kind: 'authenticate'; subscription: string; integrationId: string }
  | { kind: 'configure'; subscription: string; integrationId: string; revision: number; values: Record<string, boolean | string>; actor?: ArtifactActor }
  | { kind: 'notice'; subscription: string; notice: { kind: string; content: string; iconId?: string; artifactKind?: string; changes?: unknown; enabledRules?: unknown } }
  | { kind: 'invoke'; subscription: string; integrationId: string; actionId: string; chat: string; requestId: string; actor?: ArtifactActor; input?: ArtifactJsonValue }
  | { kind: 'cancel' | 'reconcile'; subscription: string; runId: string }
  | { kind: 'history'; subscription: string; before?: string; limit?: number }
  | { kind: 'details'; subscription: string; parent: string; integrationId: string; detailsId: string }
  | { kind: 'loadMore'; subscription: string }
  | { kind: 'runItemAction'; subscription: string; itemId: string; actionId: string };

/** A value a subscription sends: the whole of it, counted from revision 0. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L39-L42
export type ArtifactIntegrationUpdate = { subscription: string; revision: number } & (
  | { kind: 'artifact'; snapshot: ArtifactSnapshot }
  | { kind: 'details'; details: ArtifactDetails; canLoadMore: boolean }
);

/** What a request answers. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L44-L47
export type ArtifactIntegrationResponse = ArtifactIntegrationUpdate | { kind: 'ok' } | { kind: 'run'; run: ArtifactRun }
  | { kind: 'authentication'; request: ArtifactAuthenticationRequest }
  | { kind: 'history'; runs: readonly ArtifactRun[]; next?: string };

/** An agent-facing summary of an integration, independent of any recorded artifact: what a window offers. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L523-L529
export interface ArtifactIntegrationDescriptor {
  id: string;
  label: string;
  description?: string;
  automationOptions: { id: string; label: string }[];
}
