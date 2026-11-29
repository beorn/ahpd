import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { holds } from '../../sdk/src/access/users.js';
import { createHost } from '../../sdk/src/host.js';
import { echo } from '../../../examples/echo/agent.js';
import manifest from '../package.json' with { type: 'json' };
import type { Grant, Principal } from '../../sdk/src/types/users.js';

/*
 * What the plugin's manifest asks is what its own connection gets on a host
 * with no users directory. Its session with a bot is `createSession` on
 * `bot-chat`, a host agent, so its `grants` have to reach that start.
 */

const DIR = mkdtempSync(join(tmpdir(), 'ahpd-webhook-needs-'));

it("starts its session with a bot on a host with no users, holding only its manifest's grants", async () => {
  const needs = manifest.ahpd.grants as Grant[];
  const principal: Principal = Object.freeze({
    id: 'plugin:webhook', plugin: 'webhook', roles: Object.freeze([]), grants: Object.freeze([...needs]),
    can: (grant: Grant) => holds(new Set(needs), grant),
  });
  const host = createHost({ path: DIR, agents: [{ ...echo({ path: DIR, pace: 0 }), provider: 'bot-chat', displayName: 'Bot' }] });
  const peer = { send: () => {}, notify: () => {}, request: async () => ({}), answered: () => {}, close: () => {} };
  const conn = host.accept(peer, principal);
  await conn.handle({ method: 'initialize', params: { clientId: 'webhook', protocolVersions: ['0.9.0'] } });

  const answer = await conn.handle({ method: 'createSession', params: { channel: 'ahp-session:/one', provider: 'bot-chat', config: { bot: 'motion' } } })
    .then(() => 'started', (error: { message: string }) => error.message);

  expect(answer).toBe('started');
  await host.close();
});
