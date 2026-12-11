import type { Agent } from '../types/agent.js';

/** The agent record names the exact session checkpoints belonging to its profile change. */
export interface ProfileHandoff {
  readonly id: string;
  readonly sessions: readonly string[];
}

// This is SDK-internal. The record channel waits on the host which serves
// this exact agent object, without adding a public host or engine operation.
const keptAgentOrigin = new WeakMap<Agent, Agent>();

/** Record that `kept` is a fold view of `agent`, so internal handoff hooks share one key. */
export const rememberKeptAgent = (kept: Agent, agent: Agent): void => {
  keptAgentOrigin.set(kept, profileHandoffKey(agent));
};

/** The canonical original `Agent` key beneath any `keptAgent` fold view. */
export const profileHandoffKey = (agent: Agent): Agent => keptAgentOrigin.get(agent) ?? agent;

export const prepareProfileHandoff = new WeakMap<Agent, (profile: string, replaceLive: boolean, handoff?: ProfileHandoff) => Promise<void>>();
export const stageProfileHandoff = new WeakMap<Agent, () => Promise<ProfileHandoff>>();
export const profileHandoffComplete = new WeakMap<Agent, (handoff: ProfileHandoff) => boolean>();
