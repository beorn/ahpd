import { isDeepStrictEqual } from 'node:util';
import { INVALID_PARAMS, RpcError } from '../rpc.js';
import { idOf } from '../sessions/catalog.js';
import { artifactsIn, type Artifact } from '../tools/artifacts.js';
import { artifactIntegrationsOn } from '../vscoderootconfig.js';
import type {
  ArtifactAuthenticationRequest, ArtifactAutomationConfiguration, ArtifactAutomationOption, ArtifactContributionSnapshot, ArtifactContributionView, ArtifactDetails,
  ArtifactIntegrationRequest, ArtifactIntegrationResponse, ArtifactIntegrationUpdate, ArtifactRecord, ArtifactRun, ArtifactSnapshot,
} from '../types/artifactintegrations.js';
import { isRecord } from '../utils/values.js';
import { normalizeScopes } from './auth.js';
import { githubPullRequestIntegration } from './githubpullrequestartifact.js';
import { createPullRequestResources, type PullRequestResources } from './pullrequestresource.js';
import type { ArtifactLedger } from './artifactledger.js';
import type { HostContext } from './context.js';

/**
 * Artifact integrations, served: what a window asks of
 * `vscode/artifactIntegrations`, answered from the session's recorded entries.
 *
 * The reading half of VS Code's `ArtifactIntegrationServer`, and the models
 * under it. A request that changes state is refused here, since nothing yet
 * offers an action, an automation or a notice; a later plan serves it.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L112-L229
 */

/** How many of an artifact's runs its snapshot carries. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L343
const SNAPSHOT_RUNS = 50;

/** One integration's claim on a recorded entry: the resource it reads, by its own key. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L262-L267
export interface ArtifactMatch {
  /** The integration's canonical identity for the resource, shared by its aliases. */
  key: string;
  /** What the credential that reads it is scoped to. */
  credentialScope: string;
}

/** One list of an artifact, held open: its value now, and a way to hear it change. */
export interface ArtifactDetailsModel {
  details(): ArtifactDetails;
  subscribe(listener: () => void): () => void;
  /** Present only while there is more to load. */
  loadMore?: (() => Promise<void>) | undefined;
  /** Present only where an item offers an action that is safe to repeat. */
  runItemAction?(itemId: string, actionId: string): Promise<void>;
  dispose(): void;
}

/** An integration's hold on one resource. */
export interface ArtifactIntegrationBinding {
  view(): ArtifactContributionView;
  /** Present where the integration can have a person sign in: what a client signs in for. */
  authenticate?(): ArtifactAuthenticationRequest;
  subscribe(listener: () => void): () => void;
  details(detailsId: string): ArtifactDetailsModel | undefined;
  dispose(): void;
}

/** A kind of resource this host reads and shows. */
export interface ArtifactIntegration {
  id: string;
  /** The runtime that serves it, as the ledger stores it on a binding. */
  runtimeId?: string;
  label: string;
  description?: string;
  groupLabel?: string;
  options: readonly ArtifactAutomationOption[];
  /** Whether this integration reads the recorded entry, and its identity for the resource. */
  match(record: ArtifactRecord): ArtifactMatch | undefined;
  bind(match: ArtifactMatch, record: ArtifactRecord, context: { session: string }): ArtifactIntegrationBinding;
}

/** The integrations a host has: none until a plan adds one. */
export interface ArtifactRegistry {
  list(): readonly ArtifactIntegration[];
}

/** A recorded entry, held open: its snapshot now, and a way to hear it change. */
export interface ArtifactModel {
  snapshot(): ArtifactSnapshot;
  subscribe(listener: () => void): () => void;
  runs(before: string | undefined, limit: number | undefined): { runs: readonly ArtifactRun[]; next?: string };
  details(integrationId: string, detailsId: string): ArtifactDetailsModel;
  /** What a client signs in for, to see this artifact. */
  authenticate(integrationId: string): ArtifactAuthenticationRequest;
  dispose(): void;
}

/** What a server asks of the host: one entry, held open. */
export interface ArtifactAccess {
  acquireArtifact(session: string, artifactId: string): Promise<ArtifactModel>;
}

/**
 * A recorded entry as an integration sees it, or nothing for an entry with no
 * resource to read.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactRuntime.ts#L170-L180
 */
export function artifactRecordOf(entry: Artifact): ArtifactRecord | undefined {
  const resource = entry.link ?? entry.uri;
  if (resource === undefined) return undefined;
  return { id: entry.id, label: entry.label, resource, isArtifact: entry.isArtifact, ...(entry.origin === undefined ? {} : { origin: entry.origin }) };
}

/**
 * The chat an entry belongs to: the one that recorded it, else the session's
 * default.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactRuntime.ts#L142
 */
export function artifactChatOf(record: ArtifactRecord, defaultChat: string | undefined): string | undefined {
  return record.origin?.chat ?? defaultChat;
}

const NO_CONFIGURATION: ArtifactAutomationConfiguration = { revision: 0, values: {}, generations: {}, disablements: {} };

/** The registry of this host's integrations. */
export function createArtifactRegistry(integrations: readonly ArtifactIntegration[] = []): ArtifactRegistry {
  return { list: () => integrations };
}

interface ArtifactModels {
  ledger: ArtifactLedger;
  registry: ArtifactRegistry;
  /** The session's entry, or nothing where the session or the entry is not there. */
  entry(session: string, artifactId: string): Promise<{ artifact: ArtifactRecord } | undefined>;
  /** Told when a session's entries were replaced; returns what stops it. */
  onEntriesChanged(listener: (session: string) => void): () => void;
}

/**
 * Hold one recorded entry open.
 *
 * The snapshot is rebuilt whenever the session's entries, the ledger or an
 * integration's binding changes; the server sends it only where it differs.
 * A stored binding's origin is kept while the entry's resource stays the same:
 * it was captured when the binding was first changed.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L228-L254
 */
export async function acquireArtifactModel(parts: ArtifactModels, session: string, artifactId: string): Promise<ArtifactModel> {
  await parts.ledger.initialize();
  const found = await parts.entry(session, artifactId);
  const stored = parts.ledger.state().bindings.find((binding) => binding.session === session && binding.artifact.id === artifactId)?.artifact;
  let artifact = found?.artifact ?? stored;
  if (artifact === undefined) throw new Error('The recorded artifact could not be found.');
  if (found !== undefined && stored?.resource === found.artifact.resource && stored.origin !== undefined) artifact = { ...found.artifact, origin: stored.origin };
  const record = artifact;
  const listeners = new Set<() => void>();
  const changed = (): void => { for (const listener of [...listeners]) listener(); };
  const bindings = new Map<string, { integration: ArtifactIntegration; match: ArtifactMatch; binding: ArtifactIntegrationBinding; stop: () => void }>();
  for (const integration of parts.registry.list()) {
    const match = integration.match(record);
    if (match === undefined) continue;
    const binding = integration.bind(match, record, { session });
    bindings.set(integration.id, { integration, match, binding, stop: binding.subscribe(changed) });
  }
  const stops = [
    parts.ledger.subscribe(changed),
    parts.onEntriesChanged((changedSession) => { if (changedSession === session) changed(); }),
  ];
  let disposed = false;
  const storedRuns = (): ArtifactRun[] => {
    const state = parts.ledger.state();
    const ids = new Set(state.bindings.filter((binding) => binding.session === session && binding.artifact.id === record.id).map((binding) => binding.id));
    return state.runs.filter((run) => ids.has(run.bindingId));
  };
  const snapshot = (): ArtifactSnapshot => {
    const state = parts.ledger.state();
    const contributions: ArtifactContributionSnapshot[] = [...bindings.values()].map(({ integration, match, binding }) => {
      const held = state.bindings.find((one) => one.session === session && one.artifact.id === record.id && one.integrationId === integration.id);
      const view = binding.view();
      return {
        integrationId: integration.id,
        authority: parts.ledger.authority,
        label: integration.label,
        ...(integration.groupLabel === undefined ? {} : { groupLabel: integration.groupLabel }),
        resourceKey: match.key,
        view,
        actions: [],
        options: integration.options,
        configuration: held?.configuration ?? NO_CONFIGURATION,
        // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L575-L586
        ...(binding.authenticate !== undefined && view.availability.kind === 'authenticationRequired' ? { authentication: { enabled: true } } : {}),
      };
    });
    const main = contributions.find((one) => one.view.main !== undefined)?.integrationId;
    return {
      authority: parts.ledger.authority, session, artifact: record, contributions,
      ...(main === undefined ? {} : { mainIntegrationId: main }),
      runs: storedRuns().slice(-SNAPSHOT_RUNS),
    };
  };
  return {
    snapshot,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    /**
     * Newest first, and the cursor is the previous page's last run.
     * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L520-L531
     */
    runs: (before, limit = SNAPSHOT_RUNS) => {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new Error('Invalid artifact history page size');
      const runs = storedRuns().reverse();
      const index = before === undefined ? -1 : runs.findIndex((run) => run.id === before);
      if (before !== undefined && index < 0) throw new Error('Invalid artifact history cursor');
      const page = runs.slice(index + 1, index + 1 + limit);
      const last = page.at(-1);
      return { runs: page, ...(index + 1 + page.length < runs.length && last !== undefined ? { next: last.id } : {}) };
    },
    details: (integrationId, detailsId) => {
      const model = bindings.get(integrationId)?.binding.details(detailsId);
      if (model === undefined) throw new Error('The artifact details are unavailable.');
      return model;
    },
    authenticate: (integrationId) => {
      const binding = bindings.get(integrationId)?.binding;
      if (binding?.authenticate === undefined) throw new Error('Sign-in is not available for this artifact.');
      return binding.authenticate();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const stop of stops) stop();
      for (const one of bindings.values()) { one.stop(); one.binding.dispose(); }
      bindings.clear();
      listeners.clear();
    },
  };
}

const strings = (value: Record<string, unknown>, ...keys: string[]): boolean =>
  keys.every((key) => typeof value[key] === 'string' && value[key].length > 0);

/**
 * Whether a request is one of the shapes a window sends.
 *
 * The kinds that change state are checked as VS Code checks them, so a
 * malformed one is refused for its shape and a well-formed one for what this
 * host does not do.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L69-L90
 */
export function isArtifactIntegrationRequest(value: unknown): value is ArtifactIntegrationRequest {
  if (!isRecord(value) || !strings(value, 'subscription')) return false;
  switch (value.kind) {
    case 'acquire': return strings(value, 'session', 'artifactId');
    case 'release': case 'loadMore': return true;
    case 'runItemAction': return strings(value, 'itemId', 'actionId');
    case 'authenticate': return strings(value, 'integrationId');
    case 'details': return strings(value, 'parent', 'integrationId', 'detailsId');
    case 'invoke': return strings(value, 'integrationId', 'actionId', 'chat', 'requestId');
    case 'cancel': case 'reconcile': return strings(value, 'runId');
    case 'history': return (value.before === undefined || strings(value, 'before'))
      && (value.limit === undefined || (typeof value.limit === 'number' && Number.isSafeInteger(value.limit) && value.limit > 0 && value.limit <= 200));
    case 'notice': return isRecord(value.notice) && ['enabled', 'changed', 'disabled', 'status'].includes(String(value.notice.kind))
      && strings(value.notice, 'content') && String(value.notice.content).length <= 64_000;
    case 'configure': return strings(value, 'integrationId') && typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision >= 0
      && isRecord(value.values) && Object.entries(value.values).every(([key, item]) => !['__proto__', 'constructor', 'prototype'].includes(key) && (typeof item === 'string' || typeof item === 'boolean'));
    default: return false;
  }
}

/** One endpoint per connection, which releases its subscriptions when it is disposed. */
export interface ArtifactServer {
  request(request: unknown): Promise<ArtifactIntegrationResponse>;
  dispose(): void;
}

/**
 * The server of one connection: its subscriptions, and what each last sent.
 *
 * A subscription counts its revisions from 0 and sends the whole value, and
 * only when the value differs from the last one sent.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L112-L229
 */
export function createArtifactServer(access: ArtifactAccess, send: (update: ArtifactIntegrationUpdate) => void): ArtifactServer {
  const subscriptions = new Map<string, { released: boolean; stop: () => void }>();
  const artifacts = new Map<string, ArtifactModel>();
  const details = new Map<string, ArtifactDetailsModel>();
  let disposed = false;

  const release = (subscription: string): void => {
    const held = subscriptions.get(subscription);
    if (held === undefined) return;
    subscriptions.delete(subscription);
    held.released = true;
    held.stop();
  };
  const requireArtifact = (subscription: string): ArtifactModel => {
    const model = artifacts.get(subscription);
    if (model === undefined) throw new Error('Artifact subscription not found');
    return model;
  };

  const open = async (request: Extract<ArtifactIntegrationRequest, { kind: 'acquire' | 'details' }>): Promise<ArtifactIntegrationResponse> => {
    if (subscriptions.has(request.subscription)) throw new Error('Duplicate artifact subscription');
    const held = { released: false, stop: (): void => undefined };
    subscriptions.set(request.subscription, held);
    let revision = 0;
    try {
      if (request.kind === 'acquire') {
        const model = await access.acquireArtifact(request.session, request.artifactId);
        held.stop = () => { artifacts.delete(request.subscription); model.dispose(); };
        if (held.released) { model.dispose(); throw new Error('Artifact subscription was released during acquisition'); }
        artifacts.set(request.subscription, model);
        let sent = model.snapshot();
        const stopListening = model.subscribe(() => {
          const value = model.snapshot();
          // A model rebuilds its snapshot on every change to its session; only a different one is a new revision.
          if (isDeepStrictEqual(sent, value)) return;
          sent = value;
          send({ kind: 'artifact', subscription: request.subscription, revision: ++revision, snapshot: value });
        });
        const dispose = held.stop;
        held.stop = () => { stopListening(); dispose(); };
        return { kind: 'artifact', subscription: request.subscription, revision, snapshot: sent };
      }
      const parent = requireArtifact(request.parent);
      const model = parent.details(request.integrationId, request.detailsId);
      held.stop = () => { details.delete(request.subscription); model.dispose(); };
      if (held.released) { model.dispose(); throw new Error('Artifact details were released during acquisition'); }
      details.set(request.subscription, model);
      let sent = model.details();
      const stopListening = model.subscribe(() => {
        const value = model.details();
        if (isDeepStrictEqual(sent, value)) return;
        sent = value;
        send({ kind: 'details', subscription: request.subscription, revision: ++revision, details: value, canLoadMore: model.loadMore !== undefined });
      });
      const dispose = held.stop;
      held.stop = () => { stopListening(); dispose(); };
      return { kind: 'details', subscription: request.subscription, revision, details: sent, canLoadMore: model.loadMore !== undefined };
    }
    catch (error) {
      release(request.subscription);
      throw error;
    }
  };

  return {
    async request(request) {
      if (!isArtifactIntegrationRequest(request)) throw new RpcError(INVALID_PARAMS, 'Invalid artifact integration request');
      if (disposed) throw new Error('Invalid artifact integration request or disposed connection');
      if (request.kind === 'acquire' || request.kind === 'details') return open(request);
      switch (request.kind) {
        case 'release':
          release(request.subscription);
          break;
        case 'loadMore': {
          const model = details.get(request.subscription);
          if (model?.loadMore === undefined) throw new Error('Artifact details do not offer more items');
          await model.loadMore();
          break;
        }
        case 'runItemAction': {
          const model = details.get(request.subscription);
          if (model?.runItemAction === undefined) throw new Error('Artifact details do not offer item actions');
          await model.runItemAction(request.itemId, request.actionId);
          break;
        }
        // The kinds that change state: the subscription is checked first, as VS Code's server checks it, then refused.
        case 'configure':
          requireArtifact(request.subscription);
          throw new Error('This artifact coordinator does not support artifact automation');
        case 'notice':
          requireArtifact(request.subscription);
          throw new Error('This artifact coordinator does not support client automation notices');
        case 'invoke': case 'cancel': case 'reconcile':
          requireArtifact(request.subscription);
          throw new Error('This artifact coordinator does not support artifact actions');
        // Sign-in is answered with what the integration says a client signs in for, while it asks for one.
        case 'authenticate':
          return { kind: 'authentication', request: requireArtifact(request.subscription).authenticate(request.integrationId) };
        case 'history':
          return { kind: 'history', ...requireArtifact(request.subscription).runs(request.before, request.limit) };
      }
      return { kind: 'ok' };
    },
    dispose() {
      disposed = true;
      for (const subscription of [...subscriptions.keys()]) release(subscription);
    },
  };
}

/**
 * What a host serves artifact subscriptions from: the session's entries, the
 * ledger and the registry.
 */
export function createArtifactIntegrations(ctx: HostContext, given?: ArtifactRegistry): {
  registry: ArtifactRegistry;
  access: ArtifactAccess;
  /** Stop every read this host keeps going for a pull request. */
  stop(): void;
} {
  /*
   * The GitHub integration is on where the port reads a pull request by
   * fragment. A client lends the token; each person's reads use their own.
   */
  const github = ctx.options.github;
  let resources: PullRequestResources | undefined;
  if (given === undefined && github?.core !== undefined && github.reviewThreads !== undefined && github.checks !== undefined && github.mergeability !== undefined) {
    const resource = String(github.resource.resource ?? '');
    const scopes = normalizeScopes(github.resource.scopes_supported);
    resources = createPullRequestResources({
      github,
      token: (owner) => ctx.getAuthTokenFor(owner, resource, scopes),
      now: () => (ctx.options.now?.() ?? new Date()).getTime(),
      ...(ctx.options.timer === undefined ? {} : { timer: ctx.options.timer }),
      log: ctx.log,
    });
  }
  const registry = given ?? createArtifactRegistry(resources === undefined || github === undefined ? [] : [githubPullRequestIntegration({
    resources,
    resource: github.resource,
    ownerOf: (session) => ctx.kept.owner(idOf(session)),
    cwdOf: (session) => ctx.dirOf(session) ?? process.cwd(),
    clientOf: (owner) => [...ctx.connections].some((connection) => ctx.ownerFor(connection) === owner),
  })]);
  const parts: ArtifactModels = {
    ledger: ctx.artifactLedger,
    registry,
    onEntriesChanged: ctx.onArtifactsChanged,
    /*
     * The session restored first, and a session this host cannot restore, or
     * names another way, held to have no entry, as `vscode/removeSessionArtifact`
     * restores before it reads.
     */
    entry: async (session, artifactId) => {
      if (!URL.canParse(session)) return undefined;
      const known = ctx.sessions.has(session) || (ctx.unavailableProvider(idOf(session)) === undefined
        && await ctx.restoreSession(idOf(session)) !== undefined && ctx.nameOf(idOf(session)) === session);
      if (!known) return undefined;
      const held = artifactsIn(ctx.kept.artifacts(idOf(session))).find((one) => one.id === artifactId);
      const record = held === undefined ? undefined : artifactRecordOf(held);
      return record === undefined ? undefined : { artifact: record };
    },
  };
  return {
    registry,
    stop: () => { resources?.dispose(); },
    access: {
      acquireArtifact: async (session, artifactId) => {
        // Only a new subscription is refused; the ones open stay open when the key turns off.
        // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationService.ts#L141-L147
        if (!artifactIntegrationsOn(ctx.rootConfig)) throw new Error('Artifact integrations are disabled.');
        return acquireArtifactModel(parts, session, artifactId);
      },
    },
  };
}
