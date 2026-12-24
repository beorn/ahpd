/**
 * Vendor-specific ACP extensions advertised by the Antigravity CLI (`agy acp`).
 *
 * Antigravity carries three extensions under `_meta.antigravity` and one
 * wire-level error quirk:
 *
 * - `initialize` advertises `agentCapabilities._meta.antigravity` with
 *   `systemPrompt: { append: true }` and `tier: true`.
 * - Opening calls (`session/new`, `session/load`, `session/resume`,
 *   `session/fork`) accept `_meta.antigravity.systemPrompt.append` so the
 *   host's session instructions go into the system prompt instead of opening
 *   the first user prompt.
 * - Opening answers carry `_meta.antigravity.tier` (`{ name, id, ... }`),
 *   which maps to the host's account plan report when `tier: true` was
 *   advertised on the handshake.
 * - Executor and API failures can arrive as a single plain-text
 *   `agent_message_chunk` starting with `⚠ agent executor error:` followed by
 *   `stopReason: "end_turn"` instead of a JSON-RPC error.
 * - An account Google has not verified answers a turn the same way, with the
 *   one chunk `"\n⚠ Verification Required\n"`, and no link: the page to open
 *   is read with the row's `verify` command, in `verification.ts`.
 *
 * Every branch is gated on the handshake advertising `_meta.antigravity`, so
 * no other ACP server is affected.
 */

import type { AgentCapabilities } from '@agentclientprotocol/sdk';
import { bag, isRecord, str } from '@ahpd/sdk';
import type { Account, QuotaSnapshots } from '@ahpd/sdk';

/** What the handshake advertised under `agentCapabilities._meta.antigravity`. */
export interface AntigravityCapabilities {
  /** Whether the server advertised the `_meta.antigravity` block at all. */
  advertised: boolean;
  /** Whether the server accepts `_meta.antigravity.systemPrompt.append` on session opening calls. */
  systemPromptAppend: boolean;
  /** Whether the server reports the signed-in tier under `_meta.antigravity.tier` on opening answers. */
  tier: boolean;
}

/** No Antigravity capability advertised, the state before `initialize` or for any other ACP server. */
export const NO_ANTIGRAVITY: AntigravityCapabilities = {
  advertised: false,
  systemPromptAppend: false,
  tier: false,
};

/** Read Antigravity's capability flags out of an `initialize` answer. */
export const antigravityCapabilitiesOf = (capabilities: AgentCapabilities | undefined): AntigravityCapabilities => {
  const block = capabilities?._meta?.['antigravity'];
  if (!isRecord(block)) return { ...NO_ANTIGRAVITY };
  const prompt = bag(block['systemPrompt']);
  return {
    advertised: true,
    systemPromptAppend: prompt['append'] === true,
    tier: block['tier'] === true,
  };
};

/**
 * The `_meta` block to send on `session/new`, `session/load`, `session/resume`
 * or `session/fork` when the server accepts `_meta.antigravity.systemPrompt.append`
 * and the host passed non-empty session instructions.
 */
export const antigravityOpeningMeta = (
  capabilities: AntigravityCapabilities,
  instructions: readonly string[] | undefined,
): Record<string, unknown> | undefined => {
  if (!capabilities.systemPromptAppend || instructions === undefined) return undefined;
  const kept = instructions.filter((one) => one.trim() !== '');
  if (kept.length === 0) return undefined;
  return {
    antigravity: {
      systemPrompt: {
        append: kept.join('\n\n'),
      },
    },
  };
};

/**
 * The host tools Antigravity is offered on the `host` MCP server.
 *
 * Antigravity has its own built-in `ask_question` tool over ACP
 * `elicitation/create` (which carries no timeout), while its Go MCP client
 * enforces a hardcoded 3-minute deadline on blocking MCP `tools/call`
 * requests. Leaving out the host's `ask_user` keeps the model on the native
 * tool instead of hitting the 3-minute MCP ceiling, just as Claude drops
 * `ask_user` for `AskUserQuestion`.
 */
export const antigravityToolsOf = <T extends { definition: { name: string } }>(
  capabilities: AntigravityCapabilities,
  tools: readonly T[],
): T[] => (capabilities.advertised ? tools.filter((one) => one.definition.name !== 'ask_user') : [...tools]);

/**
 * The signed-in account plan an opening answer's `_meta.antigravity.tier`
 * names, when the handshake advertised `tier: true`.
 */
export const antigravityAccountOf = (
  capabilities: AntigravityCapabilities,
  meta: Record<string, unknown> | null | undefined,
  at: number = Date.now(),
): Account | undefined => {
  if (!capabilities.tier || !isRecord(meta)) return undefined;
  const block = meta['antigravity'];
  if (!isRecord(block)) return undefined;
  const tier = block['tier'];
  if (!isRecord(tier)) return undefined;
  const plan = str(tier['name']) ?? str(tier['id']);
  if (plan === undefined || plan === '') return undefined;
  return {
    status: 'signedIn',
    planType: plan,
    observedAt: at,
  };
};

/** Prefix identifying Antigravity's inline executor error chunk, or its verification chunk, at the start of a turn. */
const EXECUTOR_ERROR_PREFIX = /^\s*⚠\s*(?:agent executor error:|Verification Required)/iu;

/** Antigravity's whole answer to a turn of an account Google has not verified. */
const VERIFICATION_REQUIRED = /^\s*⚠\s*Verification Required\s*$/iu;

/** Pattern extracting the error message from Antigravity's inline executor error text. */
const EXECUTOR_ERROR = /^\s*⚠\s*agent executor error:\s*([\s\S]+?)\s*$/u;

/** Signals inside an inline executor error that indicate an invalid or unauthorized credential. */
const AUTH_ERROR = /\b(?:API_KEY_INVALID|UNAUTHENTICATED|PERMISSION_DENIED)\b|API key not valid|\bError (?:401|403)\b/iu;

/** Whether a leading message chunk starts with Antigravity's inline executor error prefix. */
export const isAntigravityExecutorPrefix = (text: string): boolean => EXECUTOR_ERROR_PREFIX.test(text);

/** A held failure, as a turn ends with it: `verification` when the account waits on Google's verification. */
export interface HeldFailure {
  errorType: 'authRequired' | 'sendFailed';
  message: string;
  verification?: true;
}

/**
 * Parse held Antigravity inline `⚠ agent executor error:` text into a structured
 * AHP turn error (`authRequired` for credential/permission refusals, `sendFailed`
 * otherwise), and `⚠ Verification Required` into an `authRequired` one marked
 * `verification`.
 */
export const antigravityExecutorErrorText = (
  capabilities: AntigravityCapabilities,
  text: string,
): HeldFailure | undefined => {
  if (!capabilities.advertised) return undefined;
  if (VERIFICATION_REQUIRED.test(text)) return { errorType: 'authRequired', message: 'Verification Required', verification: true };
  const match = EXECUTOR_ERROR.exec(text);
  if (match === null) return undefined;
  const message = (match[1] ?? '').trim();
  if (message === '') return undefined;
  return {
    errorType: AUTH_ERROR.test(message) ? 'authRequired' : 'sendFailed',
    message,
  };
};

/** Map an Antigravity usage bucket id and window into a `QuotaSnapshots` key drawn by `views.ts`. */
const usageKeyOf = (id: string, window: string): string => {
  const prefix = window === '5h' ? 'session' : window === 'weekly' ? 'weekly' : window;
  const suffix = `-${window}`;
  const stem = id.endsWith(suffix) ? id.slice(0, -suffix.length) : id;
  if (stem === '' || stem === window) return prefix;
  if (stem === '3p') return `${prefix}:claude_and_gpt`;
  return `${prefix}:${stem.replace(/-/g, '_')}`;
};

/** Parse the JSON output of `agy usage --json` into `QuotaSnapshots`, or nothing on invalid or error output. */
export const antigravitySnapshotsOf = (raw: unknown): QuotaSnapshots | undefined => {
  if (!isRecord(raw) || raw['status'] !== 'SUCCESS') return undefined;
  const command = raw['command'];
  if (!isRecord(command) || command['name'] !== 'usage') return undefined;
  const data = command['data'];
  if (!isRecord(data) || !Array.isArray(data['groups'])) return undefined;
  const out: QuotaSnapshots = {};
  for (const group of data['groups']) {
    if (!isRecord(group) || !Array.isArray(group['buckets'])) continue;
    for (const bucket of group['buckets']) {
      if (!isRecord(bucket)) continue;
      const id = str(bucket['id']);
      const window = str(bucket['window']);
      if (id === undefined || id === '' || window === undefined || window === '') continue;
      const fraction = bucket['remaining_fraction'];
      const remainingPercentage = typeof fraction === 'number' && Number.isFinite(fraction)
        ? Math.max(0, Math.min(100, Math.round(fraction * 100)))
        : undefined;
      const resetRaw = str(bucket['reset_time']);
      const resetAt = resetRaw === undefined ? Number.NaN : Date.parse(resetRaw);
      // Untouched buckets report the Unix epoch (`1970-01-01T00:00:00Z`), which is not a real reset time.
      const resetDate = Number.isFinite(resetAt) && resetAt > 0 ? new Date(resetAt).toISOString() : undefined;
      if (remainingPercentage === undefined && resetDate === undefined) continue;
      out[usageKeyOf(id, window)] = {
        ...(remainingPercentage === undefined ? {} : { remainingPercentage }),
        ...(resetDate === undefined ? {} : { resetDate }),
      };
    }
  }
  return Object.keys(out).length === 0 ? undefined : out;
};

/** The windows `agy usage --json` writes on stdout, or nothing for output that is not its JSON. Never throws. */
export const antigravityUsageIn = (stdout: string): QuotaSnapshots | undefined => {
  try {
    return antigravitySnapshotsOf(JSON.parse(stdout) as unknown);
  }
  catch {
    return undefined;
  }
};
