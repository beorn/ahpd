import type { Agent } from '../types/agent.js';

/** The agent record names the exact session checkpoints belonging to its profile change. */
export interface ProfileHandoff {
  readonly id: string;
  readonly sessions: readonly string[];
}

// This is SDK-internal. The record channel waits on the host which serves
// this exact agent object, without adding a public host or engine operation.
export const prepareProfileHandoff = new WeakMap<Agent, (profile: string, replaceLive: boolean, handoff?: ProfileHandoff) => Promise<void>>();
export const stageProfileHandoff = new WeakMap<Agent, () => Promise<ProfileHandoff>>();
export const profileHandoffComplete = new WeakMap<Agent, (handoff: ProfileHandoff) => boolean>();
