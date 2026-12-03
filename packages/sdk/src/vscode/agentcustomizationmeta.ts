/**
 * A custom agent's model and metadata, in the keys VS Code's agent host
 * publishes and its window reads.
 *
 * Vendored from VS Code's `agentCustomizationMeta.ts`, through the fields its
 * `parseAgentFile` reads. The adaptation is this package's: the fields come as
 * a bag this host already read off a file - flat keys, and the two fields of a
 * `vscode:` map - and the answer is spread into an agent leaf or a plugin
 * agent's part.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentCustomizationMeta.ts#L17-L38
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentPlugins/common/pluginParsers.ts#L393-L405
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentPlugins/common/pluginParsers.ts#L1308-L1334
 */

import { isRecord } from '../utils/values.js';
import type { Bag } from '../types/common.js';

/** The named effort levels the Claude Agent SDK reads, and no integer, because `vscode.reasoningEffort` is a string. */
const EFFORT_LEVELS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

/** The model names a `model` field writes: one as a string, or a list, each trimmed and none empty. */
const modelsOf = (value: unknown): string[] => {
  const written = typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [];
  return written.map((one) => one.trim()).filter((one) => one !== '');
};

/** A field that is text, or nothing where it is absent or blank. */
const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined);

/**
 * What a custom agent's metadata says, as its `model` and `_meta` fields.
 *
 * The first model is the agent's `model`, and the whole list is
 * `vscode.models` only where there are two or more, as VS Code's
 * `makeAgentCustomization` builds one. `reasoning-effort` is the reasoning
 * preference, and Claude's named `effort` fills it when it is the only one: an
 * integer `effort` says nothing a string preference can carry and is dropped.
 * A policy is kept only where it is one the protocol names, and the empty-chat
 * message and the assisted-approval guidance are read from the `vscode:` map.
 *
 * Nothing is written for a field that is absent or blank, so an agent with no
 * metadata answers an empty object and adds no key to its leaf.
 */
export function agentMetaOf(fields: Bag): { model?: string; _meta?: Record<string, unknown> } {
  const models = modelsOf(fields.model);
  const model = models[0];
  const policy = fields['model-policy'];
  const modelPolicy = policy === 'preferred' || policy === 'required' ? policy : undefined;
  const reasoning = textOf(fields['reasoning-effort']);
  const effort = typeof fields.effort === 'string' && EFFORT_LEVELS.has(fields.effort.trim()) ? fields.effort.trim() : undefined;
  const reasoningEffort = reasoning ?? effort;
  const argumentHint = typeof fields['argument-hint'] === 'string' ? fields['argument-hint'].trim() : '';
  const vscode = isRecord(fields.vscode) ? fields.vscode : {};
  const welcomeMessage = textOf(vscode['welcome-message']);
  const assistedApprovalInstructions = typeof vscode['assisted-approval-instructions'] === 'string' ? vscode['assisted-approval-instructions'].trim() : '';

  const meta: Record<string, unknown> = {
    ...(models.length > 1 ? { 'vscode.models': models } : {}),
    ...(reasoningEffort !== undefined ? { 'vscode.reasoningEffort': reasoningEffort } : {}),
    ...(modelPolicy !== undefined ? { 'vscode.modelPolicy': modelPolicy } : {}),
    ...(argumentHint !== '' ? { 'vscode.argumentHint': argumentHint } : {}),
    ...(welcomeMessage !== undefined ? { 'vscode.welcomeMessage': welcomeMessage } : {}),
    ...(assistedApprovalInstructions !== '' ? { 'vscode.assistedApprovalInstructions': assistedApprovalInstructions } : {}),
  };
  return {
    ...(model !== undefined ? { model } : {}),
    ...(Object.keys(meta).length > 0 ? { _meta: meta } : {}),
  };
}
