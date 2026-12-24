import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { memoryRecords } from '@ahpd/sdk';
import type { BoundTool, PluginHost } from '@ahpd/sdk';
import {
  checkFlowLinks, createFlowEngine, createFlowStore, evalExpression,
  isValidBrDocument, matchInput, renderTemplate, validateFlow,
} from '../src/index.js';
import type { FlowDefinition } from '../src/index.js';

const minimalHost = (): PluginHost => ({
  parseYaml: (s: string) => JSON.parse(s),
  stringifyYaml: (v: unknown) => JSON.stringify(v, null, 2),
  problem: () => {},
}) as unknown as PluginHost;

it('evaluates safe expressions, templates, and Brazilian CPF/CNPJ matchers without JS eval', () => {
  const scope = {
    run: { total: 150, status: 'open' },
    conversation: { retries: 1 },
    contact: { name: 'Maria', tags: ['vip', 'cliente'], client: 'client://acme' },
    event: { source: 'schedule' },
  };
  expect(evalExpression('contact.client exists and run.total >= 100', scope)).toBe(true);
  expect(evalExpression('contact.tags contains "vip" and not (run.status == "closed")', scope)).toBe(true);
  expect(evalExpression('contact.missing exists or run.total < 50', scope)).toBe(false);
  expect(renderTemplate('Oi {{contact.name}}, total {{run.total}}', scope)).toBe('Oi Maria, total 150');

  // Valid CPF (52998224725) and invalid CPF
  expect(isValidBrDocument('529.982.247-25')).toBe(true);
  expect(isValidBrDocument('111.111.111-11')).toBe(false);
  expect(isValidBrDocument('529.982.247-26')).toBe(false);
  expect(matchInput('email', { text: 'Maria@Example.com' })).toEqual({ matched: true, captured: 'maria@example.com' });
});

it('validates flow graphs and reports offending nodes', () => {
  const bad = validateFlow({
    id: 'broken',
    entry: 'start',
    nodes: {
      start: { type: 'say', text: 'hi', next: 'ghost' },
    },
  });
  expect(bad.ok).toBe(false);
  expect(bad.errors[0]).toContain('Node start');
  expect(bad.errors[0]).toContain('ghost');

  const emptyAsk = validateFlow({
    id: 'empty-ask',
    entry: 'menu',
    nodes: {
      menu: { type: 'ask', text: 'Pick one' },
    },
  });
  expect(emptyAsk.ok).toBe(false);
  expect(emptyAsk.errors[0]).toContain('options/choices or a next node');
});

it('accepts choices as an alias for options on ask nodes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-flow-choices-'));
  const store = createFlowStore(minimalHost(), dir);
  await store.save({
    id: 'welcome-choices',
    entry: 'menu',
    nodes: {
      menu: {
        type: 'ask',
        text: 'Oi {{contact.name}}!',
        choices: [
          { key: 'human', label: 'Atendente', next: 'done' },
        ],
      },
      done: { type: 'say', text: 'Transferindo...', next: 'end' },
      end: { type: 'end' },
    },
  });
  const runs = await memoryRecords().collection('flow-runs');
  const engine = createFlowEngine(store, runs);
  const sent: unknown[] = [];
  const ctx = {
    runId: 'chat://choices-1',
    tools: [],
    say: async (payload: unknown) => { sent.push(payload); },
    handoff: async () => {},
  };
  await engine.step({ flowId: 'welcome-choices', input: { text: 'oi' }, contactVars: { name: 'Ana' }, ctx });
  expect(sent[0]).toMatchObject({ text: 'Oi Ana!', choices: [{ key: 'human', label: 'Atendente' }] });
  const r2 = await engine.step({ flowId: 'welcome-choices', input: { text: 'Atendente' }, contactVars: { name: 'Ana' }, ctx });
  expect(r2.state.done).toBe(true);
  expect(sent[1]).toMatchObject({ text: 'Transferindo...' });
  engine.close();
});

it('walks a multi-turn chatbot flow: router -> ask (choices + retries) -> capture CPF -> tool call -> subflow -> handoff', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-flow-test-'));
  const store = createFlowStore(minimalHost(), dir);

  const subflow: FlowDefinition = {
    id: 'invoice-send',
    entry: 'lookup',
    nodes: {
      lookup: {
        type: 'call',
        tool: 'billing_invoice',
        input: { doc: '{{contact.doc}}' },
        as: 'invoice',
        next: 'reply_invoice',
        on_error: 'err',
      },
      reply_invoice: {
        type: 'say',
        text: 'Invoice {{invoice.code}} ready for {{contact.name}}!',
        next: 'done',
      },
      err: {
        type: 'say',
        text: 'Could not fetch invoice: {{run.lastError}}',
        next: 'done',
      },
      done: { type: 'end', result: { delivered: true } },
    },
  };

  const mainFlow: FlowDefinition = {
    id: 'support-welcome',
    title: 'Support Welcome',
    entry: 'menu',
    nodes: {
      menu: {
        type: 'ask',
        text: 'Oi {{contact.name}}! Como podemos ajudar?',
        options: [
          { key: 'billing', label: 'Segunda via', next: 'ask_doc' },
          { key: 'human', label: 'Falar com alguem', next: 'to_team' },
        ],
        attempts: 2,
        on_invalid: { text: 'Escolha 1 ou 2.' },
        on_max: { text: 'Transferindo...', next: 'to_team' },
      },
      ask_doc: {
        type: 'ask',
        text: 'Digite seu CPF:',
        capture: { match: 'br_document', var: 'contact.doc' },
        next: 'run_invoice',
      },
      run_invoice: {
        type: 'flow',
        target: 'invoice-send',
        return: true,
        next: 'after_invoice',
      },
      after_invoice: {
        type: 'say',
        text: 'Algo mais? Encerrando.',
        next: 'finish',
      },
      to_team: {
        type: 'handoff',
        team: 'team:support',
        say: 'Um atendente vai continuar por aqui.',
      },
      finish: { type: 'end', result: { ok: true } },
    },
  };

  await store.save(subflow);
  await store.save(mainFlow);

  const records = memoryRecords();
  const runs = await records.collection('flow-runs');
  const engine = createFlowEngine(store, runs);

  const sent: unknown[] = [];
  const savedContactVars: Record<string, unknown>[] = [];
  const invoiceTool: BoundTool = {
    definition: { name: 'billing_invoice', description: 'Lookup invoice', inputSchema: { type: 'object' } },
    run: async (input) => JSON.stringify({ code: `INV-${String(input['doc']).slice(0, 4)}` }),
  };
  const ctx = {
    runId: 'conv-1',
    tools: [invoiceTool],
    say: async (p: unknown) => { sent.push(p); },
    handoff: async (t: unknown) => { sent.push({ handoff: t }); },
    setContactVars: async (v: Record<string, unknown>) => { savedContactVars.push(v); },
  };

  // Turn 1: greeting -> menu choices sent, paused on `ask`
  const t1 = await engine.step({ flowId: 'support-welcome', input: { text: 'oi' }, contactVars: { name: 'Maria' }, ctx });
  expect(t1.state.waiting).toBe('ask');
  expect(sent[0]).toMatchObject({ text: 'Oi Maria! Como podemos ajudar?', choices: [{ key: 'billing', label: 'Segunda via' }, { key: 'human', label: 'Falar com alguem' }] });

  // Turn 2: invalid text -> on_invalid message with the buttons again, still waiting on `ask`
  const t2 = await engine.step({ flowId: 'support-welcome', input: { text: 'banana' }, ctx });
  expect(t2.state.waiting).toBe('ask');
  expect(sent[1]).toMatchObject({ text: 'Escolha 1 ou 2.', choices: [{ key: 'billing' }, { key: 'human' }] });

  // Turn 3: button tap (`choiceKey: 'billing'`) -> asks for CPF
  const t3 = await engine.step({ flowId: 'support-welcome', input: { text: 'Segunda via', choiceKey: 'billing' }, ctx });
  expect(t3.state.waiting).toBe('ask');
  expect(sent[2]).toEqual({ text: 'Digite seu CPF:' });

  // Turn 4: valid CPF -> persists contact.doc -> calls subflow -> calls billing_invoice tool -> returns to parent -> finishes!
  const t4 = await engine.step({ flowId: 'support-welcome', input: { text: '529.982.247-25' }, ctx });
  expect(t4.state.done).toBe(true);
  expect(savedContactVars).toEqual([{ doc: '52998224725' }]);
  expect(sent[3]).toEqual({ text: 'Invoice INV-5299 ready for Maria!' });
  expect(sent[4]).toEqual({ text: 'Algo mais? Encerrando.' });
});

it('resets a stale paused ask run when resetIfBefore is newer than the run, and skips timers when isActive returns false', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpd-flow-reentry-'));
  const store = createFlowStore(minimalHost(), dir);
  await store.save({
    id: 'intake',
    entry: 'step1',
    nodes: {
      step1: {
        type: 'ask',
        text: 'Step 1: what is your email?',
        capture: { match: 'email', var: 'contact.email' },
        timeout: { after: '1s', next: 'timed_out' },
        next: 'step2',
      },
      step2: {
        type: 'ask',
        text: 'Step 2: choose one',
        options: [{ key: 'a', label: 'A', next: 'done' }],
      },
      timed_out: { type: 'say', text: 'Timed out!', next: 'done' },
      done: { type: 'end' },
    },
  });

  const runs = await memoryRecords().collection('flow-runs');
  const engine = createFlowEngine(store, runs);
  const sent: unknown[] = [];
  let active = true;
  let scheduledCallback: (() => Promise<void>) | undefined;
  const ctx = {
    runId: 'conv-reentry',
    tools: [],
    say: async (p: unknown) => { sent.push(p); },
    handoff: async () => {},
    isActive: async () => active,
    schedule: (_ms: number, onDue: () => Promise<void>) => {
      scheduledCallback = onDue;
      return () => { scheduledCallback = undefined; };
    },
  };

  // Start flow -> pauses on step1, advance to step2
  await engine.step({ flowId: 'intake', input: { text: 'hi' }, ctx });
  expect(sent[0]).toEqual({ text: 'Step 1: what is your email?' });
  const r2 = await engine.step({ flowId: 'intake', input: { text: 'ana@example.com' }, ctx });
  expect(r2.state.currentNode).toBe('step2');
  expect(sent[1]).toMatchObject({ text: 'Step 2: choose one' });

  // Simulate handoff to another responder at a timestamp AFTER r2.state.updatedAt:
  // a delayed timer firing while inactive must NOT post anything.
  active = false;
  if (scheduledCallback !== undefined) await scheduledCallback();
  expect(sent).toHaveLength(2);

  // Now re-enter the same flow with resetIfBefore newer than r2.state.updatedAt -> restarts cleanly from step1!
  active = true;
  const future = new Date(Date.parse(r2.state.updatedAt) + 1000).toISOString();
  const r3 = await engine.step({ flowId: 'intake', input: { text: 'back again' }, resetIfBefore: future, ctx });
  expect(r3.state.currentNode).toBe('step1');
  expect(sent[2]).toEqual({ text: 'Step 1: what is your email?' });
  engine.close();
});

const engineFor = async (flow: FlowDefinition, maxSteps?: number) => {
  const store = createFlowStore(minimalHost(), mkdtempSync(join(tmpdir(), 'ahpd-flow-edges-')));
  await store.save(flow);
  const runs = await memoryRecords().collection('flow-runs');
  const engine = createFlowEngine(store, runs, maxSteps === undefined ? {} : { maxSteps });
  const said: string[] = [];
  const timers: { ms: number; due: () => Promise<void> }[] = [];
  const ctx = {
    runId: 'run-1',
    tools: [],
    say: async (p: { text?: string }) => { said.push(p.text ?? ''); },
    handoff: async () => {},
    schedule: (ms: number, due: () => Promise<void>) => { timers.push({ ms, due }); return () => {}; },
  };
  return { store, runs, engine, said, timers, ctx };
};

it('ends the run when a picked option has no next, rather than calling the answer invalid', async () => {
  const { engine, said, ctx } = await engineFor({
    id: 'last-menu',
    entry: 'menu',
    nodes: { menu: { type: 'ask', text: 'Pick', options: [{ key: 'bye', label: 'Bye' } as never] } },
  });
  await engine.step({ flowId: 'last-menu', input: { text: 'hi' }, ctx });
  const { state } = await engine.step({ flowId: 'last-menu', input: { text: 'Bye' }, ctx });
  expect(said).toEqual(['Pick']);
  expect(state.done).toBe(true);
});

it('finishes a flow that uses exactly the step budget', async () => {
  const { engine, ctx } = await engineFor({
    id: 'four-says',
    entry: 's1',
    nodes: {
      s1: { type: 'say', text: '1', next: 's2' },
      s2: { type: 'say', text: '2', next: 's3' },
      s3: { type: 'say', text: '3', next: 's4' },
      s4: { type: 'say', text: '4' },
    },
  }, 4);
  const { state } = await engine.step({ flowId: 'four-says', input: { text: 'hi' }, ctx });
  expect(state.done).toBe(true);
});

it('ends after a wait with no next instead of starting again at entry', async () => {
  const { engine, said, timers, ctx } = await engineFor({
    id: 'wait-end',
    entry: 'hello',
    nodes: { hello: { type: 'say', text: 'start', next: 'pause' }, pause: { type: 'wait', after: '1s' } as never },
  });
  await engine.step({ flowId: 'wait-end', input: { text: 'hi' }, ctx });
  await timers[0]!.due();
  expect(said).toEqual(['start']);
});

it('keeps a wait running when a message arrives, and makes up for a timer lost to a restart', async () => {
  const flow: FlowDefinition = {
    id: 'wait-then',
    entry: 'pause',
    nodes: { pause: { type: 'wait', after: '1h', next: 'after' }, after: { type: 'say', text: 'after' } },
  };
  const { store, runs, engine, said, timers, ctx } = await engineFor(flow);
  await engine.step({ flowId: 'wait-then', input: { text: 'hi' }, ctx });
  await engine.step({ flowId: 'wait-then', input: { text: 'again' }, ctx });
  expect(timers).toHaveLength(1);
  expect(said).toEqual([]);

  // A new engine over the same records has no timer: it arms one for what is left of the hour
  const restarted = createFlowEngine(store, runs);
  await restarted.step({ flowId: 'wait-then', input: { text: 'still there?' }, ctx });
  expect(timers).toHaveLength(2);
  expect(timers[1]!.ms).toBeGreaterThan(3_500_000);
  expect(said).toEqual([]);

  // Once the wait is due, the next message carries the run on
  const saved = (await runs.list())[0]!;
  const data = saved['data'] as { dueAt: string };
  await runs.put({ ...saved, data: { ...data, dueAt: new Date(Date.now() - 1000).toISOString() } });
  await restarted.step({ flowId: 'wait-then', input: { text: 'hello?' }, ctx });
  expect(said).toEqual(['after']);
});

it('treats a run that began before the responder changed as stale, even if it saved later', async () => {
  const { engine, said, ctx } = await engineFor({
    id: 'menu-again',
    entry: 'menu',
    nodes: {
      menu: { type: 'ask', text: 'Menu', options: [{ key: 'a', label: 'A', next: 'second' }] },
      second: { type: 'ask', text: 'Second', next: 'third' },
      third: { type: 'say', text: 'Third' },
    },
  });
  await engine.step({ flowId: 'menu-again', input: { text: 'hi' }, ctx });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const changedAt = new Date().toISOString();
  await new Promise((resolve) => setTimeout(resolve, 5));
  // This save lands after the change, as a walk racing a takeover would
  await engine.step({ flowId: 'menu-again', input: { text: 'A' }, ctx });
  await engine.step({ flowId: 'menu-again', input: { text: 'back' }, resetIfBefore: changedAt, ctx });
  expect(said).toEqual(['Menu', 'Second', 'Menu']);
});

it('keeps an ask timeout due time, so a wake after a restart fires it or arms it again', async () => {
  const flow: FlowDefinition = {
    id: 'ask-timeout',
    entry: 'menu',
    nodes: {
      menu: { type: 'ask', text: 'Menu', options: [{ key: 'a', label: 'A', next: 'picked' }], timeout: { after: '1h', next: 'late' } },
      picked: { type: 'say', text: 'picked' },
      late: { type: 'say', text: 'still there?' },
    },
  };
  const { store, runs, engine, said, timers, ctx } = await engineFor(flow);
  await engine.step({ flowId: 'ask-timeout', input: { text: 'hi' }, ctx });
  const saved = (await runs.list())[0]!;
  const data = saved['data'] as { dueAt?: string; waiting?: string };
  expect(data.waiting).toBe('ask');
  expect(Date.parse(data.dueAt!)).toBeGreaterThan(Date.now() + 3_500_000);

  // A wake on the engine that still holds the timer does nothing
  expect(await engine.wake({ flowId: 'ask-timeout', ctx })).toBeUndefined();
  expect(timers).toHaveLength(1);

  // After a restart, a wake arms the timer again for what is left
  const restarted = createFlowEngine(store, runs);
  expect(await restarted.wake({ flowId: 'ask-timeout', ctx })).toBeUndefined();
  expect(timers).toHaveLength(2);
  expect(timers[1]!.ms).toBeGreaterThan(3_500_000);

  // A wake past the due time fires the timeout at once
  const again = createFlowEngine(store, runs);
  await runs.put({ ...saved, data: { ...data, dueAt: new Date(Date.now() - 1000).toISOString() } });
  const woke = await again.wake({ flowId: 'ask-timeout', ctx });
  expect(woke?.state.done).toBe(true);
  expect(said).toEqual(['Menu', 'still there?']);

  // A run with nothing due does nothing on wake
  expect(await again.wake({ flowId: 'ask-timeout', ctx })).toBeUndefined();
});

it('clears the ask due time once the ask is answered', async () => {
  const { runs, engine, ctx } = await engineFor({
    id: 'ask-answered',
    entry: 'menu',
    nodes: {
      menu: { type: 'ask', text: 'Menu', options: [{ key: 'a', label: 'A', next: 'pause' }], timeout: { after: '1h', next: 'late' } },
      pause: { type: 'ask', text: 'Name?', var: 'run.name', next: 'late' },
      late: { type: 'say', text: 'late' },
    },
  });
  await engine.step({ flowId: 'ask-answered', input: { text: 'hi' }, ctx });
  await engine.step({ flowId: 'ask-answered', input: { text: 'A' }, ctx });
  const data = (await runs.list())[0]!['data'] as { dueAt?: string; currentNode?: string };
  expect(data.currentNode).toBe('pause');
  expect(data.dueAt).toBeUndefined();
});

it('calls ended when a run finishes on its own, and not after a handoff', async () => {
  const { engine, ctx } = await engineFor({
    id: 'ends',
    entry: 'menu',
    nodes: {
      menu: { type: 'ask', text: 'Menu', options: [{ key: 'bye', label: 'Bye', next: 'bye' }, { key: 'human', label: 'Human', next: 'human' }] },
      bye: { type: 'say', text: 'bye', next: 'done' },
      done: { type: 'end' },
      human: { type: 'handoff', team: 'support' },
    },
  });
  let ended = 0;
  const withEnd = { ...ctx, ended: async () => { ended += 1; } };
  await engine.step({ flowId: 'ends', input: { text: 'hi' }, ctx: withEnd });
  await engine.step({ flowId: 'ends', input: { text: 'Bye' }, ctx: withEnd });
  expect(ended).toBe(1);
  await engine.step({ flowId: 'ends', input: { text: 'hi' }, ctx: withEnd });
  await engine.step({ flowId: 'ends', input: { text: 'Human' }, ctx: withEnd });
  expect(ended).toBe(1);
});

it('passes an error in a walk a timer started to failed', async () => {
  const { engine, timers, ctx } = await engineFor({
    id: 'wait-fails',
    entry: 'pause',
    nodes: { pause: { type: 'wait', after: '1s', next: 'jump' }, jump: { type: 'flow', flow: 'nowhere' } },
  });
  const errors: string[] = [];
  const withFail = { ...ctx, failed: async (error: unknown) => { errors.push(String(error)); } };
  await engine.step({ flowId: 'wait-fails', input: { text: 'hi' }, ctx: withFail });
  await timers[0]!.due();
  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain('nowhere');
});

it('reports flow nodes that go to a flow or a node that does not exist', () => {
  const flows: FlowDefinition[] = [
    { id: 'main', entry: 'a', nodes: {
      a: { type: 'flow', flow: 'flow://help', next: 'b' },
      b: { type: 'flow', flow: 'help', node: 'ghost' },
      c: { type: 'flow', flow: 'missing' },
    } },
    { id: 'help', entry: 'start', nodes: { start: { type: 'say', text: 'help' } } },
  ];
  expect(checkFlowLinks(flows).map((one) => one.problem)).toEqual([
    'Flow main node b: flow help has no node ghost',
    'Flow main node c: flow missing does not exist',
  ]);
  expect(validateFlow({ id: 'x', locale: 'pt BR', entry: 'a', nodes: { a: { type: 'end' } } }).errors).toEqual(['Flow locale must be a language tag, such as pt-BR']);
});
