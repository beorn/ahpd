import type {
  ArtifactIntegrationDescriptor, ArtifactIntegrationRequest, ArtifactIntegrationResponse, ArtifactIntegrationUpdate, ArtifactRecord,
} from '../types/artifactintegrations.js';
import { isRecord } from '../utils/values.js';
import { ROOT } from './channels.js';

/**
 * The integrations a connected window offers.
 *
 * A window coordinates some integrations itself and says so with
 * `vscode/clientArtifactIntegrations/register`; the host keeps the offer by the
 * window's client ID and can ask the window with `vscode/clientArtifactIntegrations`.
 * Nothing here composes a window's integration into an artifact: the offer is
 * kept, with its authority left with the window.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/clientArtifactIntegrationEndpoint.ts#L17-L106
 */

/** How many descriptors one window may offer. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/clientArtifactIntegrationEndpoint.ts#L15
const MAX_CLIENT_INTEGRATIONS = 100;

/** How long the host waits for the window before treating the outcome of a request as uncertain. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/clientArtifactIntegrationEndpoint.ts#L18
const CLIENT_REQUEST_TIMEOUT = 60_000;

const MAX_LABEL_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 300;

// Integration text reaches agent instructions, so it stays on one line without control characters.
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationValidation.ts#L63-L64
const CONTROL_CHARACTERS = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]');

const isLabel = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= MAX_LABEL_LENGTH && !CONTROL_CHARACTERS.test(value);
const isDescription = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= MAX_DESCRIPTION_LENGTH && !CONTROL_CHARACTERS.test(value);
const isCounter = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const strings = (value: Record<string, unknown>, ...keys: string[]): boolean => keys.every((key) => typeof value[key] === 'string' && value[key] !== '');

/** A descriptor a window may offer. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationValidation.ts#L76-L82
export function isArtifactIntegrationDescriptor(value: unknown): value is ArtifactIntegrationDescriptor {
  return isRecord(value) && typeof value.id === 'string' && value.id.trim() !== '' && value.id.length <= 200 && !CONTROL_CHARACTERS.test(value.id)
    && isLabel(value.label)
    && (value.description === undefined || isDescription(value.description))
    && Array.isArray(value.automationOptions) && value.automationOptions.length <= 50
    && value.automationOptions.every((option) => isRecord(option) && typeof option.id === 'string' && isLabel(option.label));
}

const isRecordOfArtifact = (value: unknown): value is ArtifactRecord => isRecord(value) && typeof value.id === 'string' && typeof value.resource === 'string'
  && typeof value.label === 'string' && (value.isArtifact === undefined || typeof value.isArtifact === 'boolean')
  && (value.origin === undefined || (isRecord(value.origin) && typeof value.origin.chat === 'string' && (value.origin.turnId === undefined || typeof value.origin.turnId === 'string')));

const isRun = (value: unknown): boolean => isRecord(value) && strings(value, 'id', 'bindingId', 'integrationId', 'actionId')
  && typeof value.state === 'string' && isCounter(value.createdAt) && isCounter(value.updatedAt);

/*
 * The shape of an update a window sends, and of a snapshot in it, down to the
 * parts the host reads: the subscription, the revision, the artifact and the
 * runs. A contribution's presentation is checked where a window's integration
 * is composed into an artifact, which is the client integrations plan's.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L92-L96
 */
export function isArtifactIntegrationUpdate(value: unknown): value is ArtifactIntegrationUpdate {
  if (!isRecord(value) || !strings(value, 'subscription') || !isCounter(value.revision)) return false;
  if (value.kind === 'artifact') {
    const snapshot = value.snapshot;
    return isRecord(snapshot) && isRecord(snapshot.authority) && strings(snapshot.authority, 'id', 'targetHost')
      && (snapshot.authority.location === 'host' || snapshot.authority.location === 'client')
      && strings(snapshot, 'session') && isRecordOfArtifact(snapshot.artifact)
      && Array.isArray(snapshot.runs) && snapshot.runs.every(isRun)
      && Array.isArray(snapshot.contributions) && snapshot.contributions.every((one) => isRecord(one) && strings(one, 'integrationId', 'label'));
  }
  return value.kind === 'details' && isRecord(value.details) && typeof value.canLoadMore === 'boolean';
}

// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationProtocol.ts#L97-L101
export function isArtifactIntegrationResponse(value: unknown): value is ArtifactIntegrationResponse {
  return isRecord(value) && (value.kind === 'ok' || (value.kind === 'run' && isRun(value.run)) || isArtifactIntegrationUpdate(value)
    || (value.kind === 'authentication' && isRecord(value.request) && typeof value.request.resource === 'string')
    || (value.kind === 'history' && Array.isArray(value.runs) && value.runs.every(isRun) && (value.next === undefined || typeof value.next === 'string')));
}

/** What a window offers, and how to reach it. */
export interface ClientArtifactOffer {
  readonly clientId: string;
  /** The descriptors the window offered last. */
  integrations(): ArtifactIntegrationDescriptor[];
  /** Ask the window; fails after the deadline, or once its connection has ended. */
  request(request: ArtifactIntegrationRequest): Promise<ArtifactIntegrationResponse>;
  /** Told of each update the window sends; returns what stops it. */
  onUpdate(listener: (update: ArtifactIntegrationUpdate) => void): () => void;
}

/** The offers of every connected window, by client ID. */
export interface ClientArtifactRegistry {
  /**
   * Keep a window's offer. A reconnecting window can briefly hold two
   * connections, so its newest offer replaces its older one, and ending an
   * offer ends that offer alone.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactIntegrationDirectory.ts#L67-L71
   */
  register(offer: ClientArtifactOffer): () => void;
  /** The offers, the oldest first. */
  offers(): ClientArtifactOffer[];
}

export function createClientArtifactRegistry(): ClientArtifactRegistry {
  let held: ClientArtifactOffer[] = [];
  return {
    register: (offer) => {
      held = [...held.filter((one) => one.clientId !== offer.clientId), offer];
      return () => { held = held.filter((one) => one !== offer); };
    },
    offers: () => [...held],
  };
}

export interface ClientArtifactEndpoint {
  /** `vscode/clientArtifactIntegrations/register`. */
  register(params: unknown): void;
  /** `vscode/clientArtifactIntegrations/update`. */
  update(params: unknown): void;
  /** The connection ended: the offer is withdrawn, and nothing more is sent. */
  dispose(): void;
}

export interface ClientArtifactEndpointOptions {
  clientId: string;
  registry: ClientArtifactRegistry;
  /** Send a request to the window, which should stop waiting after the given milliseconds. */
  send: (request: ArtifactIntegrationRequest, timeoutMs: number) => Promise<unknown>;
  /** The host's clock for sleeps and wakes. */
  arm: (fire: () => void, ms: number) => { cancel(): void };
  /** Somewhere to say that some descriptors were left out. */
  warn: (message: string) => void;
}

/** One connection's offer of the integrations its window coordinates, and the requests the host makes of them. */
export function createClientArtifactEndpoint(options: ClientArtifactEndpointOptions): ClientArtifactEndpoint {
  let disposed = false;
  let offered: ArtifactIntegrationDescriptor[] = [];
  let withdraw: (() => void) | undefined;
  const listeners = new Set<(update: ArtifactIntegrationUpdate) => void>();

  const request = async (asked: ArtifactIntegrationRequest): Promise<ArtifactIntegrationResponse> => {
    if (disposed) {
      // The window drops everything it served on a connection when that connection ends.
      if (asked.kind === 'release') return { kind: 'ok' };
      throw new Error('The VS Code window disconnected; the request was not sent');
    }
    // Armed before sending, so that this deadline reports the silence.
    let handle: { cancel(): void } | undefined;
    const silent = new Promise<never>((_, reject) => {
      handle = options.arm(() => { reject(new Error('The VS Code window did not respond in time; the outcome of this request is uncertain.')); }, CLIENT_REQUEST_TIMEOUT);
    });
    try {
      const response = await Promise.race([options.send(asked, CLIENT_REQUEST_TIMEOUT), silent]);
      if (!isArtifactIntegrationResponse(response)) throw new Error('Invalid client artifact integration response');
      return response;
    }
    finally {
      handle?.cancel();
      // The send may still settle after the deadline did, and nobody reads it.
      silent.catch(() => undefined);
    }
  };

  const offer: ClientArtifactOffer = {
    clientId: options.clientId,
    integrations: () => [...offered],
    request,
    onUpdate: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };

  return {
    register: (params) => {
      const given = isRecord(params) && Array.isArray(params.integrations) ? params.integrations : undefined;
      if (disposed || given === undefined) throw new Error('Invalid client artifact integrations');
      // Integrations come from independent extensions, so one malformed entry must not withdraw the others.
      const valid = given.filter(isArtifactIntegrationDescriptor).slice(0, MAX_CLIENT_INTEGRATIONS);
      if (valid.length !== given.length) options.warn(`[ArtifactIntegrations] Ignored ${given.length - valid.length} invalid or excess client artifact integrations`);
      offered = valid;
      if (valid.length === 0) {
        withdraw?.();
        withdraw = undefined;
        return;
      }
      withdraw ??= options.registry.register(offer);
    },
    update: (params) => {
      if (!isArtifactIntegrationUpdate(params)) throw new Error('Invalid client artifact integration update');
      for (const listener of [...listeners]) listener(params);
    },
    dispose: () => {
      disposed = true;
      withdraw?.();
      withdraw = undefined;
      listeners.clear();
    },
  };
}

/** The request to a window carries the root channel, as the host's other requests to one do. */
export const clientArtifactParams = (request: ArtifactIntegrationRequest): Record<string, unknown> => ({ ...request, channel: ROOT });
