/**
 * The `acp-login` adapter: one ACP credential or isolated account profile as a
 * connector.
 *
 * A connector holds either a vendor API credential (`variable` + vault-stored
 * `value`), or — for host connectors only — non-secret environment variables
 * (`env`, such as `HOME`, `CODEX_HOME`, or `GEMINI_CLI_HOME`) pointing at an
 * isolated CLI profile, optionally paired with an ACP `authenticateMethodId`
 * and shipped `preset` id.
 */

import { childEnvironment, PROBE_TIMEOUT_MS } from '@ahpd/sdk';
import type { Adapter, CheckResult, Connector, QuotaSnapshots } from '@ahpd/sdk';
import { connectAcp } from './connection.js';
import { readUsage } from './facts.js';
import {
  classifyLoginFailure,
  LOGIN_ADAPTER,
  parseLoginConfig,
  redactSecret,
  type OpenLogin,
  type OpenLogins,
} from './logins.js';
import { presets as shipped, type AcpPreset } from './presets.js';

/**
 * How long a connector's usage read may run: the row's command, found by name
 * on the connector's own PATH, as agent-claude's `USAGE_READ_MS` waits.
 */
export const CONNECTOR_USAGE_READ_MS = 30_000;

/** What the adapter is built with. */
export interface AcpLoginAdapterOptions {
  /** Base environment for spawned checks and usage reads; default allowlist when absent. */
  childEnv?: () => Readonly<Record<string, string>>;
  /** Optional override for reading quota usage of an open login (for tests). */
  usage?: (id: string, login: OpenLogin, preset: AcpPreset | undefined, env: Readonly<Record<string, string>>) => Promise<QuotaSnapshots | undefined>;
  /** Optional override for checking a connector (for tests). */
  check?: (connector: Connector, login: OpenLogin, preset: AcpPreset | undefined) => Promise<CheckResult>;
  /** How long a spawned ACP check waits before reporting `unreachable`, in milliseconds; defaults to `PROBE_TIMEOUT_MS`. */
  checkTimeoutMs?: number;
}

/** Run an ACP `initialize` (and `authenticate` when applicable) check against a preset's server. */
export const probePreset = async (
  login: OpenLogin,
  preset: AcpPreset,
  base: Readonly<Record<string, string>>,
  timeoutMs: number,
): Promise<CheckResult> => {
  const mergedEnv: Record<string, string> = { ...(preset.env ?? {}), ...login.env };
  const connection = connectAcp({
    command: preset.command,
    ...(preset.args === undefined ? {} : { args: preset.args }),
    env: mergedEnv,
    base,
    handlers: { update: () => {} },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { reject(new Error('check timed out')); }, timeoutMs);
    timer.unref?.();
  });
  timedOut.catch(() => {});
  try {
    const init = await Promise.race([connection.initialize(), timedOut]);
    const auth = login.authenticate
      ?? (preset.authenticate !== undefined && preset.authenticate.fromEnv.some((name) => mergedEnv[name] !== undefined)
        ? { methodId: preset.authenticate.methodId }
        : undefined);
    if (auth !== undefined) {
      const offered = (init.authMethods ?? []).map((one) => one.id);
      if (!offered.includes(auth.methodId)) {
        const list = offered.join(', ');
        return {
          result: 'failed',
          message: `${preset.name} offers ${list === '' ? 'no sign-in method' : list}, not ${auth.methodId}`,
        };
      }
      await Promise.race([connection.authenticate({ methodId: auth.methodId }), timedOut]);
    }
    return { result: 'ok' };
  }
  catch (why: unknown) {
    const raw = why instanceof Error ? why.message : String(why);
    const message = redactSecret(raw, login.secret);
    const classified = classifyLoginFailure(why, Date.now(), preset.classifyFailure);
    if (classified?.kind === 'refused') return { result: 'denied', message };
    if (/was not found|is not installed|could not be started|check timed out|ENOENT|ECONNREFUSED|ETIMEDOUT/iu.test(raw)) {
      return { result: 'unreachable', message };
    }
    return { result: 'failed', message };
  }
  finally {
    if (timer !== undefined) clearTimeout(timer);
    await connection.close().catch(() => {});
  }
};

/** The `acp-login` adapter, over the logins one plugin load keeps open. */
export function loginAdapter(logins: OpenLogins, options: AcpLoginAdapterOptions = {}): Adapter {
  const baseEnv = (): Readonly<Record<string, string>> => options.childEnv?.() ?? childEnvironment(process.env).env;

  /** Read quota usage for one open login when its preset or test override provides a reader. */
  const measure = async (id: string, login: OpenLogin): Promise<void> => {
    if (logins.held(id)?.fingerprint !== login.fingerprint) return;
    const preset = login.preset === undefined ? undefined : shipped[login.preset];
    const read = options.usage !== undefined
      ? () => options.usage!(id, login, preset, { ...baseEnv(), ...(preset?.env ?? {}), ...login.env })
      : preset?.usage !== undefined
        ? () => readUsage(preset.command, preset.usage!, { ...baseEnv(), ...(preset.env ?? {}), ...login.env }, CONNECTOR_USAGE_READ_MS)
        : undefined;
    if (read === undefined) return;
    const snapshots = await read().catch(() => undefined);
    if (snapshots !== undefined) logins.measured(id, login.fingerprint, snapshots);
  };

  return {
    name: LOGIN_ADAPTER,
    title: 'ACP login',
    description: 'One credential or isolated account profile an ACP agent signs in with.',
    schema: {
      type: 'object',
      properties: {
        variable: {
          type: 'string',
          title: 'Environment variable',
          description: 'The credential environment variable to pass to the ACP server (for example GEMINI_API_KEY, OPENAI_API_KEY or COPILOT_GITHUB_TOKEN). Non-host connectors may only set vendor key variables.',
        },
        value: {
          type: 'string',
          minLength: 1,
          secret: true,
          title: 'Secret value',
          description: 'The credential value, stored in the vault and passed under variable.',
        },
        env: {
          type: 'object',
          additionalProperties: { type: 'string' },
          title: 'Environment (host only)',
          description: 'Non-secret environment variables such as HOME, CODEX_HOME or GEMINI_CLI_HOME for an isolated account profile. Host connectors only.',
        },
        authenticateMethodId: {
          type: 'string',
          title: 'Authenticate method',
          description: 'Optional ACP authMethods id sent after initialize when this login is active.',
        },
        preset: {
          type: 'string',
          title: 'Preset',
          description: 'Optional shipped ACP row id used for checks and quota usage views.',
        },
      },
    },
    capabilities: [{
      type: 'view',
      name: 'main',
      title: 'Plan usage',
      description: 'The account this login signs in to, its plan, and what is left of each window.',
    }],
    icons: [
      { src: './icon.svg', theme: 'light' },
      { src: './icon-dark.svg', theme: 'dark' },
    ],
    open: (connector, view) => {
      const stop = logins.opened(connector, view);
      const held = logins.held(connector.id);
      if (held !== undefined) void measure(connector.id, held);
      return stop;
    },
    check: async (connector) => {
      let parsed: OpenLogin;
      try {
        parsed = parseLoginConfig(connector);
      }
      catch (why: unknown) {
        return { result: 'failed', message: why instanceof Error ? why.message : String(why) };
      }
      void measure(connector.id, parsed);
      const preset = parsed.preset === undefined ? undefined : shipped[parsed.preset];
      if (options.check !== undefined) return await options.check(connector, parsed, preset);
      if (preset !== undefined) {
        return await probePreset(parsed, preset, baseEnv(), options.checkTimeoutMs ?? PROBE_TIMEOUT_MS);
      }
      return { result: 'ok' };
    },
  };
}
