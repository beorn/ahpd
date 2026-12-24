import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHost } from '../src/host.js';
import { shellTerminals } from '../src/machines/terminals.js';
import { echo } from '../../../examples/echo/agent.js';
import type { TerminalStore } from '../src/types/index.js';
import { WAIT_MS } from '../../../tools/wait.ts';
import { clearFolder } from '../../../tools/holders.ts';
import { posix } from '../../../tools/posix.ts';

/*
 * A value the host types into a terminal it owns, and keeps out of what the
 * terminal writes.
 *
 * The terminal runs a real shell on pipes. Each case reads the output three
 * ways: what the opener hears, the `terminal/data` a subscriber is sent, and
 * the content a later subscriber's snapshot holds.
 */

const ROOT = 'ahp-root://';

type Bag = Record<string, any>;

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'ahpd-hide-')); });
afterEach(() => { clearFolder(home); });

/** Wait by the clock until `check` holds. */
const until = async (check: () => boolean, ms = WAIT_MS): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((done) => { setTimeout(done, 5); });
  }
  throw new Error(`still waiting after ${ms} ms`);
};

/**
 * A host with a shell on pipes, a subscriber on one terminal it opens, and
 * the three readings of that terminal's output. With `noHide`, the store's
 * terminals lose `hide`, which is the rule turned off.
 */
const served = async (command: string, noHide = false) => {
  const store = shellTerminals();
  const terminals: TerminalStore = noHide
    ? { ...store, create: (options) => ({ ...store.create(options), hide: () => {} }) }
    : store;
  const host = createHost({ path: home, agents: [echo({ path: home, pace: 0 })], terminals });
  const sent: string[] = [];
  const client = host.accept({
    send: () => {}, request: async () => ({}), answered: () => {}, close: () => {},
    notify: (method, params) => {
      const action = (params as Bag)['action'] as Bag | undefined;
      if (method === 'action' && action?.['type'] === 'terminal/data') sent.push(String(action['data']));
    },
  });
  await client.handle({ method: 'initialize', params: { clientId: 'cy', protocolVersions: ['0.9.0'], initialSubscriptions: [ROOT] } });
  const owned = host.ownedTerminal({ name: 'Log in to Mine', command, shell: '/bin/sh', owner: undefined, client: 'cy' });
  if (owned === undefined) throw new Error('the host opened no terminal');
  let heard = '';
  owned.onData((data) => { heard += data; });
  await client.handle({ method: 'subscribe', params: { channel: owned.uri } });
  /** What a subscriber that comes later reads. */
  const kept = async (): Promise<string> => {
    const answer = await client.handle({ method: 'subscribe', params: { channel: owned.uri } }) as Bag;
    return JSON.stringify(answer['snapshot']['state']['content']);
  };
  return { host, owned, kept, heard: () => heard, sent: () => sent.join('') };
};

// POSIX only: the terminal runs `/bin/sh`.
describe.skipIf(!posix)('a value typed into a terminal the host owns', () => {
  it('reaches the program, and is <secret> in all the terminal writes', async () => {
    const { host, owned, kept, heard, sent } = await served('read line; echo "got [$line]"; echo "again $line"');
    owned.typeHidden('4/0Ab-the-code');
    expect(await owned.exited).toBe(0);
    await until(() => heard().includes('again'));
    for (const said of [heard(), sent(), await kept()]) {
      expect(said).toContain('got [<secret>]');
      expect(said).toContain('again <secret>');
      expect(said).not.toContain('4/0Ab-the-code');
    }
    owned.dispose();
    await host.close();
  });

  it('replaces a value printed in two pieces, and says a tail that only looked like its start', async () => {
    const { host, owned, kept, heard, sent } = await served(
      'read line; printf "half [4/0Ab-"; sleep 0.3; printf "the-code] and "; sleep 0.3; printf "end 4/0Ab"',
    );
    owned.typeHidden('4/0Ab-the-code');
    expect(await owned.exited).toBe(0);
    await until(() => heard().includes('end'));
    for (const said of [heard(), sent(), await kept()]) {
      expect(said).toContain('half [<secret>] and end 4/0Ab');
      expect(said).not.toContain('4/0Ab-the-code');
    }
    owned.dispose();
    await host.close();
  });

  it('shows the value where the terminal does not hide it, which is the rule turned off', async () => {
    const { host, owned, heard } = await served('read line; echo "got [$line]"', true);
    owned.typeHidden('4/0Ab-the-code');
    expect(await owned.exited).toBe(0);
    await until(() => heard().includes('got'));
    expect(heard()).toContain('4/0Ab-the-code');
    owned.dispose();
    await host.close();
  });

  it('types nothing into a terminal that cannot hide a value, or one that has exited', async () => {
    const store = shellTerminals();
    const terminals: TerminalStore = { ...store, create: (options) => { const one = store.create(options); delete (one as { hide?: unknown }).hide; return one; } };
    const host = createHost({ path: home, agents: [echo({ path: home, pace: 0 })], terminals });
    const blind = host.ownedTerminal({ name: 'Log in', command: 'read line; echo "got [$line]"', shell: '/bin/sh', owner: undefined, client: 'cy' });
    expect(() => blind?.typeHidden('4/0Ab-the-code')).toThrow('cannot keep a typed value out of its output');
    blind?.end();
    blind?.dispose();
    await host.close();
    const { host: other, owned: done } = await served('true');
    await done.exited;
    expect(() => { done.typeHidden('4/0Ab-the-code'); }).toThrow('has exited');
    done.dispose();
    await other.close();
  });
});
