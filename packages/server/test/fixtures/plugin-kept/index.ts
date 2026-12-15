import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { idOf } from '@ahpd/sdk';
import type { Listed, Plugin } from '@ahpd/sdk';
import { echo } from '../../../../../examples/echo/agent.ts';

/**
 * The example backend, with a catalogue that outlives its process.
 *
 * `echo` keeps its sessions in memory, so a restarted daemon lists none. This
 * one writes each new session to a file under the daemon's path and lists what
 * the file holds, the way a real backend reads what its harness wrote, so a
 * session made before a restart is one the daemon after it can list.
 */

export const name = 'kept';

export const apply: Plugin['apply'] = (host) => {
  const file = join(host.path, 'kept-sessions.jsonl');
  const base = echo({ path: host.path, pace: 0 });
  const probe = process.env.AHPD_QUEUED_RESTART_PROBE;
  const first = 'hold this turn until the daemon stops';
  let finish: (() => void) | undefined;
  const record = (event: object): void => {
    if (probe !== undefined) appendFileSync(probe, `${JSON.stringify({ pid: process.pid, ...event })}\n`);
  };
  if (probe !== undefined) {
    host.on('stopping', () => { record({ type: 'stopping' }); finish?.(); });
    host.on('turn_start', (event) => record(event));
    host.on('turn_end', (event) => record(event));
  }
  host.registerAgent({
    ...base,
    provider: 'kept',
    displayName: 'Kept',
    transcript: async (...args) => (await base.transcript?.(...args)) ?? (probe === undefined ? undefined : [{
      id: 'held', startedAt: new Date().toISOString(), message: { origin: { kind: 'user' }, text: first },
      state: 'complete', responseParts: [], usage: undefined,
    }]),
    list: async (): Promise<Listed[]> => {
      let held = '';
      try { held = readFileSync(file, 'utf8'); }
      catch { return []; }
      return held.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Listed);
    },
    create: (start) => {
      if (start.resume === undefined) {
        const at = new Date().toISOString();
        const row: Listed = {
          id: idOf(start.uri),
          title: 'Kept session',
          createdAt: at,
          modifiedAt: at,
          workingDirectories: [`file://${host.path}`],
        };
        appendFileSync(file, `${JSON.stringify(row)}\n`);
      }
      const session = base.create(start);
      if (probe === undefined) return session;
      return {
        ...session,
        sendMessage: (turnId, text, from, attachments) => {
          record({ type: 'accepted', turnId, text });
          if (text === first) {
            finish = () => start.emit('chat', { type: 'chat/turnComplete', turnId, duration: 1 });
            return;
          }
          return session.sendMessage(turnId, text, from, attachments);
        },
      };
    },
  });
};
