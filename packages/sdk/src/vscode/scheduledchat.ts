/**
 * VS Code's scheduled-chat keys, read and written as its host reads and writes
 * them.
 *
 * Vendored from VS Code's `agentHostAutomationsMeta.ts`
 * (`AgentHostScheduledChatExistingConversationCapabilityMetaKey`,
 * `getAgentHostScheduledChat`, `withAgentHostOneTimeRun`), with the names this
 * package uses and the shape of the marker unchanged: `true` is a marker with
 * no conversation, and a shape it does not know is `null`.
 * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/common/meta/vscode/agentHostAutomationsMeta.ts#L84-L139
 */

/** The `initialize` flag a window reads to offer a scheduled chat into an existing chat. */
export const SCHEDULED_CHAT_EXISTING_CONVERSATION = 'vscode.scheduledChatExistingConversation';

/** The key under a definition's `_meta` that marks it a scheduled chat. */
const SCHEDULED_CHAT_KEY = 'vscode.scheduledChat';

/** The key under an entry's `_meta` that names the run a one-time trigger created. */
const ONE_TIME_RUN_KEY = 'vscode.oneTimeRun';

/** Existing chat that receives a scheduled chat. The host neither creates nor owns its session. */
export interface ScheduledChatConversation {
  readonly session: string;
  readonly chat: string;
}

/** Marks a definition or run as a scheduled chat. */
export interface ScheduledChat {
  readonly conversation?: ScheduledChatConversation;
}

const recordOf = (value: unknown): Record<string, unknown> =>
  (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;

/** Reads the scheduled-chat marker; `null` when present but malformed. */
export function scheduledChatOf(value: unknown): ScheduledChat | null | undefined {
  const marker = recordOf(recordOf(value)['_meta'])[SCHEDULED_CHAT_KEY];
  if (marker === undefined) return undefined;
  if (marker === true) return {};
  const conversation = marker && typeof marker === 'object' ? (marker as { conversation?: unknown }).conversation : undefined;
  const { session, chat } = conversation && typeof conversation === 'object' ? conversation as Record<string, unknown> : {};
  return typeof session === 'string' && typeof chat === 'string' ? { conversation: { session, chat } } : null;
}

/** The meta with `vscode.oneTimeRun` set, keeping the keys it already holds. */
export function withOneTimeRun(meta: Record<string, unknown> | undefined, run: string): Record<string, unknown> {
  return { ...meta, [ONE_TIME_RUN_KEY]: run };
}
