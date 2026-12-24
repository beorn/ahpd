/**
 * The example flows in `examples/` walked end to end with a fake CRM, so the structure the README
 * proposes is the one the engine runs.
 */
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeAll, expect, it } from 'vitest';
import { memoryRecords } from '@ahpd/sdk';
import type { BoundTool, PluginHost } from '@ahpd/sdk';
import { createFlowEngine, createFlowStore, validateFlow } from '../src/index.js';
import type { FlowEngine, FlowExecutionContext } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const examples = join(here, '..', 'examples');
// The daemon hands a plugin `host.parseYaml` from @cofold/yaml; the server package depends on it.
const serverRequire = createRequire(join(here, '..', '..', 'server', 'package.json'));
let parseYaml: (text: string) => unknown;

beforeAll(async () => {
  ({ parseYaml } = await import(pathToFileURL(serverRequire.resolve('@cofold/yaml')).href) as { parseYaml: (text: string) => unknown });
});

const VALID_CPF = '529.982.247-25';

interface Crm {
  byPhone?: Record<string, { id: string; name: string }>;
  byDocument?: Record<string, { id: string; name: string }>;
  invoices?: { count: number; oldest?: Record<string, string> };
}

const crmTools = (crm: Crm, calls: { tool: string; input: Record<string, unknown> }[]): BoundTool[] => {
  const tool = (name: string, run: (input: Record<string, unknown>) => unknown): BoundTool => ({
    definition: { name, description: name, inputSchema: { type: 'object' } },
    run: async (input: Record<string, unknown>) => { calls.push({ tool: name, input }); return JSON.stringify(run(input)); },
  }) as BoundTool;
  return [
    tool('crm_client_find', (input) => {
      const client = typeof input['phone'] === 'string' ? crm.byPhone?.[input['phone']] : crm.byDocument?.[String(input['document'])];
      return client === undefined ? { found: false } : { found: true, client };
    }),
    tool('crm_invoices_open', () => crm.invoices ?? { count: 0 }),
    tool('crm_ticket_open', () => ({ protocol: '2026122100042' })),
    tool('crm_lead_create', () => ({ id: 'L-981' })),
  ];
};

const harness = async (crm: Crm, contact: Record<string, unknown> = {}, down = false) => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-flow-examples-'));
  for (const file of readdirSync(examples).filter((one) => one.endsWith('.yaml'))) {
    // The store reads JSON as well; converting here keeps the test off the YAML parser's options.
    writeFileSync(join(dir, file.replace(/\.yaml$/, '.json')), JSON.stringify(parseYaml(readFileSync(join(examples, file), 'utf8'))));
  }
  const host = { parseYaml: (s: string) => JSON.parse(s), stringifyYaml: (v: unknown) => JSON.stringify(v), problem: (m: string) => { throw new Error(m); } } as unknown as PluginHost;
  const store = createFlowStore(host, dir);
  const engine: FlowEngine = createFlowEngine(store, await memoryRecords().collection('flow-runs'));
  const sent: Record<string, unknown>[] = [];
  const handoffs: Record<string, unknown>[] = [];
  const saved: Record<string, unknown> = {};
  const tags: string[] = [];
  const calls: { tool: string; input: Record<string, unknown> }[] = [];
  const ctx: FlowExecutionContext = {
    runId: 'conversation://c1::flow:identify',
    tools: down
      ? crmTools(crm, calls).map((one) => ({ ...one, run: async () => { throw new Error('connect ECONNREFUSED'); } }))
      : crmTools(crm, calls),
    say: async (p) => { sent.push(p as Record<string, unknown>); },
    handoff: async (t) => { handoffs.push(t as Record<string, unknown>); },
    setContactVars: async (v) => { Object.assign(saved, v); },
    setContactTags: async (t) => { tags.push(...t); },
  };
  const contactVars = { name: 'Maria', phone: '5511999990000', ...contact };
  const send = async (text: string, choiceKey?: string) => {
    const before = sent.length;
    const { state } = await engine.step({ flowId: 'identify', input: { text, ...(choiceKey === undefined ? {} : { choiceKey }) }, contactVars, ctx });
    return { state, out: sent.slice(before) };
  };
  return { send, sent, handoffs, saved, tags, calls };
};

it('every example flow is valid', () => {
  for (const file of readdirSync(examples).filter((one) => one.endsWith('.yaml'))) {
    const result = validateFlow(parseYaml(readFileSync(join(examples, file), 'utf8')));
    expect(result.errors, file).toEqual([]);
  }
});

it('a stranger gives a document, is found, and gets the PIX code of the oldest invoice', async () => {
  const h = await harness({
    byDocument: { '52998224725': { id: '123', name: 'Maria Silva' } },
    invoices: { count: 2, oldest: { due: '10/12/2026', amount: '99,90', pix: '000201PIX' } },
  });

  // Phone unknown -> straight to the document question, drawn as text with its one option numbered
  const first = await h.send('oi');
  expect(h.calls[0]).toEqual({ tool: 'crm_client_find', input: { phone: '5511999990000' } });
  expect(first.out).toEqual([{ text: 'Para localizar seu cadastro, envie seu CPF ou CNPJ.\n1. Ainda não sou cliente' }]);

  // An invalid document is re-asked with on_invalid
  const bad = await h.send('123');
  expect(bad.out[0]?.['text']).toContain('não parece válido');

  // A valid one is kept normalized, looked up, and the contact is told and moved to `clients`
  const good = await h.send(VALID_CPF);
  expect(h.saved).toMatchObject({ 'document': '52998224725', 'crm.clientId': '123', 'crm.name': 'Maria Silva', 'crm.verified': 'document' });
  expect(h.tags).toEqual(['cliente', '-visitante']);
  expect(good.out[0]).toEqual({ text: 'Pronto, Maria Silva! Cadastro localizado.' });
  // clients.main: a list, the invoice option shown because 2 are open
  expect(good.out[1]).toMatchObject({ text: 'Como posso te ajudar, Maria Silva?', menu: 'list', button: 'Ver opções' });
  expect((good.out[1]?.['choices'] as { key: string; description?: string }[])[0]).toEqual({ key: 'invoice', label: '2ª via da fatura', description: '2 em aberto' });

  // Tapping the invoice row sends the summary and the PIX code as its own message
  const invoice = await h.send('2ª via da fatura', 'invoice');
  expect(invoice.out.map((one) => one['text'])).toEqual([
    'Você tem 2 fatura(s) em aberto. A mais antiga:\n\nVencimento: 10/12/2026\nValor: R$ 99,90',
    'Copie o código PIX abaixo e cole no app do seu banco:',
    '000201PIX',
    'Posso ajudar em algo mais?',
  ]);

  const bye = await h.send('não, obrigado');
  expect(bye.out).toEqual([{ text: 'Obrigado pelo contato, Maria Silva! Quando precisar, é só chamar.' }]);
  expect(bye.state.done).toBe(true);
});

it('a contact found by phone confirms, and with nothing owed the invoice option is hidden', async () => {
  const h = await harness({ byPhone: { '5511999990000': { id: '77', name: 'João' } }, invoices: { count: 0 } });
  const first = await h.send('bom dia');
  expect(first.out[0]).toMatchObject({ text: 'Olá, João! Encontramos seu cadastro. É você?', menu: 'buttons' });
  expect(h.saved).toMatchObject({ 'crm.clientId': '77', 'crm.verified': 'phone' });

  const yes = await h.send('sim');
  const menu = yes.out[0] as { choices: { key: string }[] };
  expect(menu.choices.map((one) => one.key)).toEqual(['finance', 'support', 'ai', 'person', 'notme']);
});

it('"not me" forgets the client and asks for the document', async () => {
  const h = await harness({}, { crm: { clientId: '77', name: 'João' } });
  const first = await h.send('oi');
  expect(first.out[0]?.['text']).toBe('Olá, João! Encontramos seu cadastro. É você?');
  expect(h.calls).toEqual([]);   // known already: no phone lookup

  const no = await h.send('Não sou eu', 'no');
  expect(h.saved).toMatchObject({ 'crm.clientId': '', 'crm.name': '' });
  expect(no.out[0]?.['text']).toContain('envie seu CPF ou CNPJ');
});

it('three documents not found end in the visitors menu, where the AI option hands to the bot', async () => {
  const h = await harness({});
  await h.send('oi');
  for (let i = 0; i < 2; i++) {
    const miss = await h.send(VALID_CPF);
    expect(miss.out.map((one) => one['text'])).toEqual([
      'Não encontramos esse documento no nosso cadastro.',
      'Para localizar seu cadastro, envie seu CPF ou CNPJ.\n1. Ainda não sou cliente',
    ]);
  }
  // The third miss is past the ask's 3 attempts: on_max sends them on to `visitors`
  const third = await h.send(VALID_CPF);
  expect(third.out.map((one) => one['text'])).toEqual([
    'Não encontramos esse documento no nosso cadastro.',
    'Não consegui localizar seu cadastro.',
    'Como podemos ajudar?',
  ]);
  expect(third.out[2]).toMatchObject({ menu: 'list', button: 'Ver opções' });
  expect(h.tags).toContain('visitante');

  const ai = await h.send('Falar com a IA', 'ai');
  expect(ai.out).toEqual([{ text: 'Conectando você com a nossa IA...' }]);
  expect(h.handoffs).toEqual([{ bot: 'bot://exo', note: 'Visitante (não cliente). Telefone 5511999990000.' }]);
  expect(ai.state.done).toBe(true);
});

it('"I am not a client" typed as the option number goes to visitors; signing up creates a lead', async () => {
  const h = await harness({});
  await h.send('oi');
  const visitor = await h.send('1');
  expect(visitor.out[0]?.['text']).toBe('Como podemos ajudar?');

  await h.send('Fazer cadastro', 'signup');
  await h.send('Maria da Silva');
  await h.send('Maria@Empresa.com');
  const done = await h.send(VALID_CPF);
  expect(h.calls.at(-1)).toEqual({ tool: 'crm_lead_create', input: { name: 'Maria da Silva', phone: '5511999990000', email: 'maria@empresa.com', document: '52998224725' } });
  expect(done.out.map((one) => one['text'])).toEqual([
    'Cadastro recebido, Maria da Silva! Seu número de protocolo é L-981.',
    'Um consultor vai continuar com você por aqui.',
  ]);
  expect(h.handoffs[0]).toMatchObject({ team: 'team:comercial' });
  expect(h.tags).toContain('lead');
});

it('support opens a ticket in the sub-flow and comes back to the clients flow', async () => {
  const h = await harness({ byPhone: { '5511999990000': { id: '77', name: 'João' } } });
  await h.send('oi');
  await h.send('sim');
  const support = await h.send('Suporte técnico', 'support');
  expect(support.out[0]?.['text']).toBe('Descreva o problema em uma mensagem e eu abro o chamado.');

  const opened = await h.send('Minha internet caiu');
  expect(h.calls.at(-1)).toEqual({ tool: 'crm_ticket_open', input: { clientId: '77', text: 'Minha internet caiu' } });
  expect(opened.out.map((one) => one['text'])).toEqual([
    'Chamado 2026122100042 aberto! Nossa equipe já foi avisada.',
    'Posso ajudar em algo mais?',
  ]);
  expect(h.tags).toContain('chamado-aberto');
});

it('a CRM that is down falls back to the document, then hands the conversation to a person', async () => {
  const h = await harness({}, {}, true);
  const first = await h.send('oi');
  expect(first.out[0]?.['text']).toContain('envie seu CPF ou CNPJ');

  const doc = await h.send(VALID_CPF);
  expect(doc.out).toEqual([{ text: 'Nosso sistema está instável agora. Um atendente vai continuar por aqui.' }]);
  expect(h.handoffs).toEqual([{
    team: 'team:atendimento',
    note: 'CRM indisponível ao identificar 5511999990000 / 52998224725: connect ECONNREFUSED',
  }]);
});
