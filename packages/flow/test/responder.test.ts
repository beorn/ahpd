import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loggerOf, memoryRecords, pluginHost, sdkVersion } from '@ahpd/sdk';
import type { Catalog, LoaderContext } from '@ahpd/sdk';
import { apply } from '../src/index.js';
import type { FlowDefinition } from '../src/index.js';

interface Responder {
  onMessage(event: unknown): Promise<void>;
  onWake?(event: unknown): Promise<void>;
}

const catalog = (lang: string): Catalog =>
  JSON.parse(readFileSync(new URL(`../i18n/${lang}.json`, import.meta.url), 'utf8')) as Catalog;

/** The flow plugin over one flow, its `messaging.responder`, and a fake conversation that records what the flow did. */
const setup = async (flow: FlowDefinition, options: Record<string, unknown> = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-flow-responder-'));
  mkdirSync(join(dir, 'flows'), { recursive: true });
  writeFileSync(join(dir, 'flows', `${flow.id}.json`), JSON.stringify(flow), 'utf8');
  const ctx: LoaderContext = {
    path: dir,
    paths: [dir],
    version: sdkVersion(),
    hostName: 'test',
    configDir: dir,
    log: loggerOf(() => {}),
    say: () => {},
    parseYaml: (s) => JSON.parse(s),
    stringifyYaml: (v) => JSON.stringify(v, null, 2),
  };
  const records = memoryRecords();
  const plugin = pluginHost('flow', ctx, { records: async () => records, i18n: { pt: catalog('pt'), es: catalog('es') } });
  apply(plugin.host, options);
  const responder = (plugin.contribution.slots?.['messaging.responder'] ?? [])[0] as Responder;
  const done: string[] = [];
  let active = true;
  const eventOf = (text: string) => ({
    conversationId: 'c1',
    conversationUri: 'conversation://c1',
    responderId: flow.id,
    contact: { id: 'k1', name: 'Maria', vars: {} },
    message: { text },
    say: async (message: { text?: string }) => { done.push(`say:${message.text ?? ''}`); },
    handoff: async (target: { team?: string }) => { active = false; done.push(`handoff:${target.team ?? ''}`); },
    setContactVars: async () => {},
    close: async () => { active = false; done.push('close'); },
    isActive: async () => active,
  });
  return { responder, done, eventOf, records, reopen: () => { active = true; } };
};

const ends: FlowDefinition = {
  id: 'ends',
  entry: 'hello',
  nodes: { hello: { type: 'say', text: 'Oi', next: 'done' }, done: { type: 'end' } },
};

const fails: FlowDefinition = {
  id: 'fails',
  locale: 'pt-BR',
  entry: 'hello',
  nodes: { hello: { type: 'say', text: 'Oi', next: 'jump' }, jump: { type: 'flow', flow: 'nowhere' } },
};

it('closes the conversation when its flow ends, by default', async () => {
  const { responder, done, eventOf } = await setup(ends);
  await responder.onMessage(eventOf('hi'));
  expect(done).toEqual(['say:Oi', 'close']);
});

it('puts the conversation in the queue, or leaves it with the flow, as onEnd says', async () => {
  const waiting = await setup(ends, { onEnd: 'waiting' });
  await waiting.responder.onMessage(waiting.eventOf('hi'));
  expect(waiting.done).toEqual(['say:Oi', 'handoff:']);
  const stay = await setup(ends, { onEnd: 'stay' });
  await stay.responder.onMessage(stay.eventOf('hi'));
  expect(stay.done).toEqual(['say:Oi']);
});

it('tells the contact in the flow\'s language when the flow fails, and sends the conversation to the queue', async () => {
  const { responder, done, eventOf } = await setup(fails);
  await responder.onMessage(eventOf('hi'));
  expect(done).toEqual(['say:Oi', `say:${(catalog('pt')['messages'] as Record<string, string>)['flowErrorWaiting']}`, 'handoff:']);
});

it('uses the onError text, team and destination when set, and English with no locale', async () => {
  const set = await setup({ ...fails, locale: undefined } as unknown as FlowDefinition, { onError: { text: 'Falhou.', to: 'waiting', team: 'team:support' } });
  await set.responder.onMessage(set.eventOf('hi'));
  expect(set.done).toEqual(['say:Oi', 'say:Falhou.', 'handoff:team:support']);

  const plain = await setup({ ...fails, locale: undefined } as unknown as FlowDefinition, { onError: { to: 'close' } });
  await plain.responder.onMessage(plain.eventOf('hi'));
  expect(plain.done).toEqual(['say:Oi', 'say:Sorry, something went wrong. Please send a message again later.', 'close']);

  const quiet = await setup(fails, { onError: { text: '', to: 'stay' }, locale: 'es' });
  await quiet.responder.onMessage(quiet.eventOf('hi'));
  expect(quiet.done).toEqual(['say:Oi']);
});

it('fires an ask timeout that passed while the daemon was down, on wake', async () => {
  const flow: FlowDefinition = {
    id: 'asks',
    entry: 'menu',
    nodes: {
      menu: { type: 'ask', text: 'Menu', options: [{ key: 'a', label: 'A', next: 'picked' }], timeout: { after: '1h', next: 'late' } },
      picked: { type: 'say', text: 'picked' },
      late: { type: 'say', text: 'Ainda aí?' },
    },
  };
  const { responder, done, eventOf, records } = await setup(flow);
  await responder.onMessage(eventOf('hi'));
  expect(done).toEqual(['say:Menu']);

  const runs = await records.collection('flow-runs');
  const saved = (await runs.list())[0]!;
  const data = saved['data'] as Record<string, unknown>;

  // The same plugin still holds a timer for the run, so a new plugin over the same records stands for the restart
  const again = await setup(flow);
  const restartedRuns = await again.records.collection('flow-runs');
  await restartedRuns.put({ ...saved, data: { ...data, dueAt: new Date(Date.now() - 1000).toISOString() } });
  await again.responder.onWake!(again.eventOf(''));
  expect(again.done).toEqual(['say:Ainda aí?', 'close']);
});
