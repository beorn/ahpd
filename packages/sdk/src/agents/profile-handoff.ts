import type { Agent } from '../types/agent.js';

// This is SDK-internal. The record channel waits on the host which serves
// this exact agent object, without adding a public host or engine operation.
export const prepareProfileHandoff = new WeakMap<Agent, (profile: string, replaceLive: boolean) => Promise<void>>();
