import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type {
  ArtifactAuthority, ArtifactIntegrationState, ArtifactIntegrationStorage, ArtifactRun, ArtifactStoredBinding,
} from '../types/artifactintegrations.js';
import { isRecord } from '../utils/values.js';

/**
 * The artifact integration ledger: every binding and run, one state.
 *
 * VS Code's `ArtifactIntegrationStore`: one queue, one revision, the whole
 * state written at each change and a change that leaves it equal writing
 * nothing.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L15-L175
 */

/** How many settled runs a binding keeps. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L15
const SETTLED_RUNS_PER_BINDING = 200;

/**
 * A write replaced the ledger, but confirming its durability failed.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactRuntime.ts#L150-L155
 */
export class ArtifactStorageCommitError extends Error {
  constructor(cause: unknown) {
    super('The artifact changes were saved, but their durability could not be confirmed. Further changes are blocked until the artifact runtime restarts.', { cause });
  }
}

/** One binding's key, the JSON text of its four parts. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L31-L33
export function artifactBindingId(authority: string, session: string, artifactId: string, integrationId: string): string {
  return JSON.stringify([authority, session, artifactId, integrationId]);
}

/** Whether a run has ended, in any way. */
// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L553-L555
export function isArtifactRunSettled(run: ArtifactRun): boolean {
  return run.state === 'completed' || run.state === 'skipped' || run.state === 'failed' || run.state === 'cancelled' || run.state === 'interrupted';
}

/**
 * The authority of this host: `host:` and the SHA-256 of the ledger file's
 * name, or `ephemeral:<uuid>` without a file.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/artifactIntegrations/agentHostArtifactRuntime.ts#L137
 */
export function artifactAuthorityOf(storage: ArtifactIntegrationStorage | undefined): ArtifactAuthority {
  const id = storage?.resource === undefined
    ? `ephemeral:${randomUUID()}`
    : `host:${createHash('sha256').update(storage.resource).digest('hex')}`;
  return { id, targetHost: 'self', location: 'host' };
}

const isCounter = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * Read a ledger's text, or refuse it in VS Code's words.
 *
 * Checks the ledger's own shape, its authority and that each id is one the
 * authority would have made; a run's inner fields are the later plans' to check
 * when they write one.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L60-L81
 */
export function parseArtifactIntegrationState(raw: string, authority: string): ArtifactIntegrationState {
  const value: unknown = JSON.parse(raw);
  const bindingsOk = (list: unknown[]): list is ArtifactStoredBinding[] => list.every((one) => isRecord(one)
    && typeof one.id === 'string' && typeof one.session === 'string' && typeof one.integrationId === 'string'
    && isRecord(one.artifact) && typeof one.artifact.id === 'string' && typeof one.artifact.resource === 'string' && typeof one.artifact.label === 'string'
    && typeof one.runtimeId === 'string' && typeof one.credentialScope === 'string' && typeof one.resourceKey === 'string'
    && Array.isArray(one.options) && isRecord(one.consent) && isRecord(one.configuration) && isCounter(one.configuration.revision)
    && isRecord(one.checkpoint) && isCounter(one.checkpoint.revision));
  if (!isRecord(value) || value.version !== 1 || value.authority !== authority || !isCounter(value.revision)
    || !Array.isArray(value.bindings) || !bindingsOk(value.bindings) || !Array.isArray(value.runs)
    || !value.runs.every((run) => isRecord(run) && typeof run.id === 'string' && typeof run.bindingId === 'string' && typeof run.state === 'string')) {
    throw new Error('Invalid artifact integration ledger');
  }
  const bindings = value.bindings;
  const runs = value.runs as ArtifactRun[];
  if (new Set(bindings.map((binding) => binding.id)).size !== bindings.length || new Set(runs.map((run) => run.id)).size !== runs.length
    || bindings.some((binding) => binding.id !== artifactBindingId(authority, binding.session, binding.artifact.id, binding.integrationId))
    || runs.some((run) => !bindings.some((binding) => binding.id === run.bindingId))) {
    throw new Error('Invalid artifact integration ledger identities');
  }
  return { version: 1, authority, revision: value.revision, bindings, runs };
}

/**
 * Keep the last 200 settled runs of each binding, and what an unsettled run,
 * a disablement or a retry still reads.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegrationStore.ts#L83-L122
 */
function pruneSettledRuns(state: ArtifactIntegrationState): void {
  const retained = new Set(state.runs.filter((run) => !isArtifactRunSettled(run) || run.indeterminate === true).map((run) => run.id));
  for (const binding of state.bindings) {
    for (const run of state.runs.filter((one) => one.bindingId === binding.id && isArtifactRunSettled(one)).slice(-SETTLED_RUNS_PER_BINDING)) {
      retained.add(run.id);
    }
    for (const disablement of Object.values(binding.configuration.disablements)) {
      if (disablement.lastRunId !== undefined) retained.add(disablement.lastRunId);
    }
    // Repeat protection and attempt budgets read every occurrence's latest and dispatched attempts in the
    // current consent generation, so those survive however much other history accumulates.
    const latestAttempts = new Map<string, ArtifactRun>();
    for (const run of state.runs) {
      const option = run.bindingId === binding.id && run.source === 'automation' ? binding.options.find((one) => one.id === run.optionId) : undefined;
      if (option === undefined || !optionEnabled(option, binding.configuration.values[option.id]) || binding.configuration.generations[option.id] !== run.generation) continue;
      if (run.dispatched) retained.add(run.id);
      latestAttempts.set(JSON.stringify([option.id, run.occurrenceKey]), run);
    }
    for (const run of latestAttempts.values()) retained.add(run.id);
  }
  let changed: boolean;
  do {
    changed = false;
    for (const run of state.runs) {
      if (retained.has(run.id) && run.retryOf !== undefined && !retained.has(run.retryOf)) {
        retained.add(run.retryOf);
        changed = true;
      }
    }
  } while (changed);
  state.runs = state.runs.filter((run) => retained.has(run.id));
}

// https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L561-L563
function optionEnabled(option: ArtifactStoredBinding['options'][number], value: boolean | string | undefined): boolean {
  return option.kind === 'boolean' ? value === true : typeof value === 'string' && value !== option.disabledValue && option.choices.some((choice) => choice.value === value);
}

/** The ledger a host holds. */
export interface ArtifactLedger {
  /** This host's authority. */
  readonly authority: ArtifactAuthority;
  /** The state as last published; empty before the first read. */
  state(): ArtifactIntegrationState;
  /** Read the storage once; the first call does, the rest answer the same promise. */
  initialize(): Promise<void>;
  /**
   * Run `change` on a copy of the state, in the one queue.
   *
   * Writes nothing when the copy ends equal; otherwise raises the revision by
   * one and writes the whole state, and publishes it after the write.
   */
  transact<T>(change: (state: ArtifactIntegrationState) => T): Promise<T>;
  /** Drop a deleted session's bindings and their settled runs; a binding with an unsettled run stays. */
  forgetSession(session: string): Promise<void>;
  /** Resolves once every change asked for before it has been written. */
  whenIdle(): Promise<void>;
  /** Told after each change has been published; returns what stops it. */
  subscribe(listener: () => void): () => void;
}

export interface ArtifactLedgerOptions {
  /** Where the ledger is kept; none keeps it in memory. */
  storage?: ArtifactIntegrationStorage | undefined;
  /** Somewhere to say that the ledger could not be read, or that a write failed. */
  onProblem?: ((message: string) => void) | undefined;
}

export function createArtifactLedger(options: ArtifactLedgerOptions = {}): ArtifactLedger {
  const storage = options.storage ?? memoryStorage();
  const authority = artifactAuthorityOf(options.storage);
  let state: ArtifactIntegrationState = { version: 1, authority: authority.id, revision: 0, bindings: [], runs: [] };
  let initialized: Promise<void> | undefined;
  let writeFailure: Error | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const published = (): void => { for (const listener of [...listeners]) listener(); };
  const problem = (message: string): void => { options.onProblem?.(message); };

  const load = async (): Promise<void> => {
    let raw: string | undefined;
    try { raw = await storage.read(); }
    catch (error) {
      // A file that cannot be read is never written over: changes are refused.
      writeFailure = error instanceof Error ? error : new Error(String(error));
      problem(`Could not read the artifact integration ledger: ${writeFailure.message}`);
      return;
    }
    if (raw === undefined) return;
    try { state = parseArtifactIntegrationState(raw, authority.id); }
    catch (error) {
      writeFailure = error instanceof Error ? error : new Error(String(error));
      problem(`${writeFailure.message}: left alone, and no artifact integration change is kept`);
    }
  };
  const initialize = (): Promise<void> => (initialized ??= load());
  const queued = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };

  const transact = <T>(change: (state: ArtifactIntegrationState) => T): Promise<T> => queued(async () => {
    await initialize();
    if (writeFailure !== undefined) throw writeFailure;
    const next = structuredClone(state);
    const result = change(next);
    pruneSettledRuns(next);
    // An idempotent change writes nothing and notifies nobody.
    if (isDeepStrictEqual(next, state)) return result;
    next.revision++;
    try {
      await storage.write(JSON.stringify(next));
    }
    catch (error) {
      writeFailure = error instanceof Error ? error : new Error(String(error));
      // After the rename the new text is what the file holds, so it is what this host holds.
      if (error instanceof ArtifactStorageCommitError) { state = next; published(); }
      problem(`Could not write the artifact integration ledger: ${writeFailure.message}`);
      throw error;
    }
    state = next;
    published();
    return result;
  });

  return {
    authority,
    state: () => state,
    initialize,
    transact,
    forgetSession: (session) => transact((draft) => {
      const settled = new Set(draft.runs.filter((run) => !isArtifactRunSettled(run)).map((run) => run.bindingId));
      const going = new Set(draft.bindings.filter((binding) => binding.session === session && !settled.has(binding.id)).map((binding) => binding.id));
      draft.bindings = draft.bindings.filter((binding) => !going.has(binding.id));
      draft.runs = draft.runs.filter((run) => !going.has(run.bindingId));
    }),
    whenIdle: () => queued(async () => undefined),
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

function memoryStorage(): ArtifactIntegrationStorage {
  let text: string | undefined;
  return { read: () => Promise.resolve(text), write: (value) => { text = value; return Promise.resolve(); } };
}
