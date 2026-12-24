import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostSandboxPlace, hostSandboxRefusal, sandboxedCommand, sandboxSettingsOf, writeSandboxSettings } from '../../src/sandbox.js';
import type { ComputerPort } from '../../../sdk/src/types/computers.js';

/*
 * The sandbox runtime this plugin runs on this host, as a port a test hands a
 * host or a backend: `sandboxed` answers a command inside `@ahpio/sandbox-runtime`
 * with the chat's settings, as the plugin's own does for a session on this host.
 *
 * The runtime makes its sockets in its folder, and a socket's path holds 108
 * bytes at most, so the folder is a short one under `/tmp` rather than the
 * test run's own temporary folder, whose path is long.
 */

/** A short folder for the runtime's settings and sockets, which the case removes. */
export const runtimeFolder = (): string => mkdtempSync(process.platform === 'win32' ? join(tmpdir(), 'sbx-') : '/tmp/ahpd-sbx-');

/** Why the runtime cannot run here, or nothing where it can: a case that needs it skips with this reason. */
export const runtimeRefusal = async (configDir: string): Promise<string | undefined> => {
  if (process.platform === 'win32') return 'the sandbox runtime does not run on Windows';
  return await hostSandboxRefusal(configDir);
};

/** The port's two sandbox verbs, on this host. */
export const hostRuntimePort = (configDir: string): Pick<ComputerPort, 'sandboxSupport' | 'sandboxed'> => ({
  sandboxSupport: async () => await runtimeRefusal(configDir),
  sandboxed: async (_id, asked) => {
    const sandbox = asked.sandbox ?? {};
    const { chat, server: _server, unsandboxed: _unsandboxed, sandbox: _sandbox, ...options } = asked;
    const place = hostSandboxPlace(chat ?? '', configDir);
    const configPath = writeSandboxSettings(place, (path) => sandboxSettingsOf(sandbox, place, options.cwd, path));
    return sandboxedCommand(place, configPath, options, false);
  },
});
