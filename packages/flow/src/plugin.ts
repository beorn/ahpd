import { join } from 'node:path';
import { reason, Status, translated } from '@ahpd/sdk';
import type { Agent, Bag, BoundTool, HostTool, Owner, PluginHost, Session } from '@ahpd/sdk';
import { createFlowEngine } from './engine.js';
import type { FlowExecutionContext } from './engine.js';
import { createFlowStore, flowKind, flowListDeclaration } from './store.js';
import { checkFlowLinks } from './validate.js';
import type { FlowOptions } from './types.js';

const MESSAGING_RESPONDER_SLOT = 'messaging.responder';

interface MessagingResponderEvent {
  conversationId: string;
  conversationUri: string;
  responderId: string;
  responderChangedAt?: string;
  /** The owner of the connector the conversation came in on. */
  owner?: 'host' | `team:${string}` | `user:${string}`;
  contact: { id: string; name: string; phone?: string; vars: Record<string, unknown> };
  message: { text: string; choiceKey?: string; choiceLabel?: string };
  say(message: Record<string, unknown>): Promise<void>;
  handoff(target: { team?: string; person?: string; bot?: string; flow?: string; note?: string }): Promise<void>;
  setContactVars(vars: Record<string, unknown>): Promise<void>;
  setContactTags?(tags: string[]): Promise<void>;
  close?(): Promise<void>;
  isActive(): Promise<boolean>;
}

/**
 * A contact's vars as a flow reads them: a key a flow kept as `crm.clientId` is read back as
 * `contact.crm.clientId`. Keys are kept flat on the contact, so the Contacts list shows them one per line.
 */
export const nestedVars = (flat: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(flat)) {
    const parts = key.split('.').filter((one) => one !== '');
    if (parts.length === 0 || parts.some((one) => one === '__proto__' || one === 'constructor' || one === 'prototype')) continue;
    let at = out;
    for (const part of parts.slice(0, -1)) {
      const next = at[part];
      if (typeof next !== 'object' || next === null || Array.isArray(next)) at[part] = {};
      at = at[part] as Record<string, unknown>;
    }
    at[parts[parts.length - 1] as string] = value;
  }
  return out;
};

interface MessagingResponder {
  readonly mode: 'flow' | 'bot';
  onMessage(event: MessagingResponderEvent): Promise<void>;
  onLeave?(conversationId: string, responderId: string): Promise<void>;
  onWake?(event: MessagingResponderEvent): Promise<void>;
}

/** Where a bridged conversation goes when its flow ends or fails. */
export type FlowExit = 'close' | 'waiting' | 'stay';

const exitOf = (value: unknown, fallback: FlowExit): FlowExit =>
  value === 'close' || value === 'waiting' || value === 'stay' ? value : fallback;

/** The text a person gets when a flow fails, by where the conversation goes next. */
const ERROR_TEXT: Record<FlowExit, { key: string; english: string }> = {
  waiting: { key: 'flowErrorWaiting', english: 'Sorry, something went wrong. A person will reply to you soon.' },
  close: { key: 'flowErrorClose', english: 'Sorry, something went wrong. Please send a message again later.' },
  stay: { key: 'flowErrorStay', english: 'Sorry, something went wrong. Please send your message again.' },
};

export const name = 'flow';
export const title = 'Flow';
export const FLOW_PROVIDER = 'flow';
export const defaults: FlowOptions = {
  maxSteps: 32,
  defaultCallTimeoutMs: 30_000,
};

export function apply(host: PluginHost, rawOptions: Record<string, unknown> = {}): void {
  const options: FlowOptions = {
    ...defaults,
    ...(typeof rawOptions['maxSteps'] === 'number' ? { maxSteps: rawOptions['maxSteps'] } : {}),
    ...(typeof rawOptions['defaultCallTimeoutMs'] === 'number' ? { defaultCallTimeoutMs: rawOptions['defaultCallTimeoutMs'] } : {}),
  };

  // Bridged conversations: where one goes when its flow ends, and what happens when its flow fails.
  const onEnd = exitOf(rawOptions['onEnd'], 'close');
  const rawOnError = typeof rawOptions['onError'] === 'object' && rawOptions['onError'] !== null
    ? rawOptions['onError'] as Record<string, unknown>
    : {};
  const onError = {
    to: exitOf(rawOnError['to'], 'waiting'),
    ...(typeof rawOnError['text'] === 'string' ? { text: rawOnError['text'] } : {}),
    ...(typeof rawOnError['team'] === 'string' && rawOnError['team'] !== '' ? { team: rawOnError['team'] } : {}),
  };
  const locale = typeof rawOptions['locale'] === 'string' && rawOptions['locale'] !== '' ? rawOptions['locale'] : undefined;

  const flowsDir = join(host.configDir, 'flows');

  const store = createFlowStore(host, flowsDir);
  const runs = host.records('flow-runs');
  const engine = createFlowEngine(store, runs, options);

  // Register `flow` list & kind (`x-ahpd-flows://`)
  host.registerList(flowListDeclaration());
  const reportLinks = (problems: string[]): void => {
    for (const one of problems) host.problem(`flow: ${one}`);
  };
  const kindHandle = host.registerKind(flowKind(store, (id) => { kindHandle.changed(undefined, id); }, reportLinks));
  // Links between flows are checked once at start, and again for a flow when it is saved or removed.
  store.list().then((all) => { reportLinks(checkFlowLinks(all).map((one) => one.problem)); }).catch((error: unknown) => {
    host.log.warn(`flow: link check failed: ${reason(error)}`);
  });

  const scheduleTimer = (delayMs: number, onDue: () => Promise<void>): (() => void) => {
    const timer = setTimeout(() => {
      onDue().catch((error: unknown) => {
        host.log.warn(`flow timer failed: ${reason(error)}`);
      });
    }, delayMs);
    return () => { clearTimeout(timer); };
  };

  // Register the model-less `flow` agent provider (works in automations, guided chats, and subchats)
  const agent: Agent<Promise<Session>> = {
    provider: FLOW_PROVIDER,
    displayName: 'Flow',
    description: 'Deterministic flow engine: runs YAML/JSON node graphs over host, connector, and Activepieces tools with no LLM.',
    schema: () => ({
      properties: {
        flow: { type: 'string', title: 'Flow', description: 'Flow id or flow://<id> to execute.' },
      },
    }),
    defaults: () => ({}),
    list: async () => [],
    find: async () => undefined,
    transcript: async () => undefined,
    create: async (start) => {
      const flowSetting = typeof start.settings['flow'] === 'string' ? start.settings['flow'] : '';
      const turns: Bag[] = [];
      let modified = new Date().toISOString();

      return {
        uri: start.uri,
        chatUri: start.chatUri,
        models: () => [],
        agentId: () => flowSetting || 'flow',
        customizations: () => [],
        allTurns: () => turns,
        status: () => Status.Idle,
        activity: () => undefined,
        title: () => (flowSetting ? `Flow: ${flowSetting}` : 'Flow'),
        modifiedAt: () => modified,
        workingDirectories: () => [],
        sessionState: () => ({
          provider: FLOW_PROVIDER,
          title: flowSetting ? `Flow: ${flowSetting}` : 'Flow',
          status: Status.Idle,
          lifecycle: 'ready',
          defaultChat: start.chatUri,
          chats: [{ resource: start.chatUri, title: flowSetting || 'Flow' }],
          workingDirectories: [],
          customizations: [],
          config: { schema: start.schema(), values: start.settings },
        }),
        chatState: () => ({ resource: start.chatUri, title: flowSetting || 'Flow', status: Status.Idle, modifiedAt: modified, turns }),

        sendMessage: async (turnId, text, from) => {
          const startedAt = new Date().toISOString();
          modified = startedAt;
          const parts: Bag[] = [];
          const outputs: string[] = [];

          const flowId = flowSetting || (typeof from?._meta?.['flow'] === 'string' ? from._meta['flow'] : '');
          if (flowId === '') {
            const msg = 'No flow configured on this session (set config.flow to flow://<id>).';
            const part = { id: `${turnId}:err`, kind: 'markdown', content: msg };
            parts.push(part);
            start.emit('chat', { type: 'chat/responsePart', turnId, part });
            start.emit('chat', { type: 'chat/turnComplete', turnId, duration: 0 });
            turns.push({ id: turnId, startedAt, duration: 0, message: { text, origin: from?.origin ?? { kind: 'user' } }, responseParts: parts, state: 'complete' });
            return;
          }

          let eventObj: Record<string, unknown> = {};
          try {
            const maybeJson = JSON.parse(text);
            if (typeof maybeJson === 'object' && maybeJson !== null && !Array.isArray(maybeJson)) {
              eventObj = maybeJson as Record<string, unknown>;
            }
          }
          catch { /* plain text input */ }

          const boundTools = start.tools ?? [];
          const ctx: FlowExecutionContext = {
            runId: start.chatUri,
            tools: boundTools,
            say: async (payload) => {
              const replyTool = boundTools.find((one) => one.definition.name === 'message_reply');
              if (replyTool?.run !== undefined && payload.template === undefined) {
                await replyTool.run({
                  ...(payload.text !== undefined ? { text: payload.text } : {}),
                  ...(payload.choices !== undefined ? { choices: payload.choices } : {}),
                  ...(payload.button !== undefined ? { button: payload.button } : {}),
                  ...(payload.media !== undefined ? { media: payload.media } : {}),
                });
              }
              const line = payload.text ?? (payload.template ? `[template: ${payload.template.name}]` : `[media: ${payload.media?.kind}]`);
              const opts = payload.choices ? `\n${payload.choices.map((o, i) => `${i + 1}. ${o.label}`).join('\n')}` : '';
              outputs.push(`${line}${opts}`);
            },
            handoff: async (target) => {
              const handoffTool = boundTools.find((one) => one.definition.name === 'conversation_handoff');
              if (handoffTool?.run !== undefined) {
                await handoffTool.run(target as Record<string, unknown>);
              }
              outputs.push(`[handoff: ${target.team ?? target.person ?? target.bot ?? 'waiting'}]`);
            },
            setContactVars: async (vars) => {
              const contactTool = boundTools.find((one) => one.definition.name === 'contact_set');
              if (contactTool?.run !== undefined) {
                await contactTool.run({ vars });
              }
            },
            schedule: scheduleTimer,
          };

          const { state } = await engine.step({
            flowId,
            input: { text },
            event: eventObj,
            ctx,
          });

          const content = outputs.join('\n\n') || (state.done && state.result !== undefined ? JSON.stringify(state.result) : 'Done.');
          const part = { id: `${turnId}:out`, kind: 'markdown', content };
          parts.push(part);
          start.emit('chat', { type: 'chat/responsePart', turnId, part });
          start.emit('chat', { type: 'chat/turnComplete', turnId, duration: 0 });
          turns.push({
            id: turnId,
            startedAt,
            duration: 0,
            message: { text, origin: from?.origin ?? { kind: 'user' } },
            responseParts: parts,
            state: 'complete',
          });
        },
        changeModel: () => {},
        changeAgent: () => {},
        abort: () => {},
        setDraft: () => {},
        confirm: () => false,
        answer: () => false,
        settings: () => start.settings,
        setCustomizationEnabled: async () => false,
        startMcpServer: async () => false,
        stopMcpServer: async () => false,
        close: () => {},
      };
    },
  };
  host.registerAgent(agent);

  // Opt-in `flow_run` tool so other agents can execute a flow programmatically
  const flowRunTool: HostTool = {
    definition: {
      name: 'flow_run',
      title: 'Run Flow',
      description: 'Execute a deterministic flow by id with an optional input payload and return its output and final state.',
      inputSchema: {
        type: 'object',
        properties: {
          flow: { type: 'string', description: 'Flow id or flow://<id>.' },
          input: { type: 'string', description: 'Optional text input.' },
          event: { type: 'object', description: 'Optional event data exposed as {{event.*}}.' },
          runId: { type: 'string', description: 'Optional run id to resume a paused flow.' },
        },
        required: ['flow'],
      },
      annotations: { title: 'Run Flow', readOnlyHint: false, destructiveHint: false },
    },
    optIn: true,
    sessionless: true,
    run: async (input) => {
      const flowId = String(input['flow'] ?? '').trim();
      if (flowId === '') throw new Error('flow_run requires a flow id');
      const runId = typeof input['runId'] === 'string' && input['runId'] !== '' ? input['runId'] : `tool-${Date.now()}`;
      const messages: unknown[] = [];
      const { state, traces } = await engine.step({
        flowId,
        ...(typeof input['input'] === 'string' ? { input: { text: input['input'] } } : {}),
        ...(typeof input['event'] === 'object' && input['event'] !== null ? { event: input['event'] as Record<string, unknown> } : {}),
        ctx: {
          runId,
          tools: [],
          say: async (payload) => { messages.push(payload); },
          handoff: async (target) => { messages.push({ handoff: target }); },
          schedule: scheduleTimer,
        },
      });
      return JSON.stringify({ runId, done: state.done, waiting: state.waiting, result: state.result, messages, traces });
    },
  };
  host.registerTool(flowRunTool);

  /**
   * The tools a flow's `tool` nodes run outside any session: what `/mcp` offers whom the work acts
   * for. That is the owner of the conversation's connector, else the flow's own owner. A connector
   * the host owns acts as this plugin, which is the host. Nobody named means no tools.
   */
  const toolsOf = async (...owners: (string | undefined)[]): Promise<BoundTool[]> => {
    const owner = owners.find((one) => one !== undefined && one !== '');
    if (owner === undefined || host.toolsFor === undefined) return [];
    const acting = (owner === 'host' ? `plugin:${name}` : owner) as Owner;
    try {
      return await host.toolsFor(acting);
    }
    catch (error) {
      host.log.warn(`flow: no tools for ${owner}: ${reason(error)}`);
      return [];
    }
  };

  /** Send a conversation where `to` says: close it, put it in the waiting queue, or leave it with the flow. */
  const exit = async (event: MessagingResponderEvent, to: FlowExit, team?: string): Promise<void> => {
    if (to === 'stay') return;
    if (to === 'close' && event.close !== undefined) {
      await event.close();
      return;
    }
    await event.handoff(team === undefined ? {} : { team });
  };

  /** A flow failed on a bridged conversation: tell the person, start the run over, and send the conversation on. */
  const fail = async (event: MessagingResponderEvent, runId: string, flowLocale: string | undefined, error: unknown): Promise<void> => {
    host.problem(`flow: ${event.responderId} failed on ${event.conversationId}: ${reason(error)}`);
    await engine.reset(runId);
    if (!(await event.isActive())) return;
    const words = ERROR_TEXT[onError.to];
    const text = onError.text ?? translated(['messages', words.key], words.english, flowLocale ?? locale, host.i18n);
    if (text !== '') await event.say({ kind: 'text', text });
    await exit(event, onError.to, onError.team);
  };

  /** The run id and context for a bridged conversation's flow. */
  const bridged = async (event: MessagingResponderEvent): Promise<{ runId: string; flowLocale?: string; ctx: FlowExecutionContext }> => {
    const runId = `${event.conversationUri}::flow:${event.responderId}`;
    const flowDef = await store.get(event.responderId);
    const flowLocale = flowDef?.locale;
    const ctx: FlowExecutionContext = {
      runId,
      tools: await toolsOf(event.owner, flowDef?.owner),
      say: async (payload) => {
        if (payload.template !== undefined) {
          await event.say({
            kind: 'template',
            name: payload.template.name,
            language: payload.template.language ?? 'en_US',
            ...(payload.template.values === undefined ? {} : { values: payload.template.values }),
          });
          return;
        }
        if (payload.choices !== undefined && payload.choices.length > 0) {
          await event.say({
            kind: 'choices',
            text: payload.text ?? 'Choose an option:',
            options: payload.choices,
            ...(payload.menu === undefined ? {} : { menu: payload.menu }),
            ...(payload.button === undefined ? {} : { button: payload.button }),
          });
          return;
        }
        if (payload.media !== undefined) {
          await event.say({
            kind: 'media',
            media: payload.media.kind,
            uri: payload.media.uri,
            ...(payload.media.caption === undefined ? {} : { caption: payload.media.caption }),
            ...(payload.media.filename === undefined ? {} : { filename: payload.media.filename }),
          });
          return;
        }
        const text = payload.text ?? '';
        if (text !== '') {
          await event.say({ kind: 'text', text });
        }
      },
      handoff: async (target) => {
        await event.handoff(target);
      },
      setContactVars: async (vars) => {
        await event.setContactVars(vars);
      },
      ...(event.setContactTags === undefined ? {} : {
        setContactTags: async (tags: string[]) => { await event.setContactTags!(tags); },
      }),
      isActive: () => event.isActive(),
      schedule: scheduleTimer,
      ended: async () => {
        if (await event.isActive()) await exit(event, onEnd);
      },
      failed: async (error) => {
        await fail(event, runId, flowLocale, error);
      },
    };
    return { runId, ...(flowLocale === undefined ? {} : { flowLocale }), ctx };
  };

  // Handle bridged messaging conversations directly via the `messaging.responder` contribution slot
  host.contribute<MessagingResponder>(MESSAGING_RESPONDER_SLOT, {
    mode: 'flow',
    onMessage: async (event) => {
      const contactVars: Record<string, unknown> = nestedVars(event.contact.vars);
      if (event.contact.name !== '') contactVars['name'] = event.contact.name;
      if (event.contact.phone !== undefined && event.contact.phone !== '') contactVars['phone'] = event.contact.phone;
      const { runId, flowLocale, ctx } = await bridged(event);
      try {
        await engine.step({
          flowId: event.responderId,
          input: {
            text: event.message.text,
            ...(event.message.choiceKey === undefined ? {} : { choiceKey: event.message.choiceKey }),
            ...(event.message.choiceLabel === undefined ? {} : { choiceLabel: event.message.choiceLabel }),
          },
          contactVars,
          ...(event.responderChangedAt === undefined ? {} : { resetIfBefore: event.responderChangedAt }),
          ctx,
        });
      }
      catch (error) {
        await fail(event, runId, flowLocale, error);
      }
    },
    onWake: async (event) => {
      const { runId, flowLocale, ctx } = await bridged(event);
      try {
        await engine.wake({ flowId: event.responderId, ctx });
      }
      catch (error) {
        await fail(event, runId, flowLocale, error);
      }
    },
    onLeave: async (conversationId, responderId) => {
      await engine.reset(`conversation://${conversationId}::flow:${responderId}`);
    },
  });

  // Listen to native host `conversation_message` events so `flow:<id>` participants work in internal rooms too
  host.on('conversation_message', (event) => {
    if (event.participant?.startsWith('flow:') === true || event.participant?.startsWith('bot:') === true) return;

    host.conversationParticipants(event.session).then(async (participants) => {
      if (participants === undefined) return;
      for (const p of participants) {
        if (!p.id.startsWith('flow:')) continue;
        const runId = `${event.session}::${p.id}`;
        const speaks = p.speaks ?? 'always';
        if (speaks === 'observe') {
          await engine.reset(runId);
          continue;
        }
        const flowId = p.id.slice('flow:'.length);
        if (speaks === 'mention' && !event.text.includes(`@${flowId}`)) continue;
        if (speaks === 'reply' && event.replyTo === undefined) continue;
        if (speaks === 'mention-or-reply' && !event.text.includes(`@${flowId}`) && event.replyTo === undefined) continue;

        const ctx: FlowExecutionContext = {
          runId,
          tools: await toolsOf((await store.get(flowId))?.owner),
          say: async (payload) => {
            const rendered = payload.choices && payload.choices.length > 0
              ? `${payload.text ?? ''}\n${payload.choices.map((o, i) => `${i + 1}. ${o.label}`).join('\n')}`
              : (payload.text ?? `[${payload.media?.kind ?? 'message'}]`);
            await host.conversationPost(event.session, p.id, rendered, payload.choices
              ? {
                meta: {
                  'ahpd.flow': {
                    text: payload.text ?? '',
                    choices: payload.choices,
                    ...(payload.button === undefined ? {} : { button: payload.button }),
                  },
                },
              }
              : undefined);
          },
          handoff: async () => {
            await host.conversationSetParticipant(event.session, p.id, { speaks: 'observe' });
          },
          isActive: async () => {
            const latest = await host.conversationParticipants(event.session);
            const me = latest?.find((one) => one.id === p.id);
            return me !== undefined && (me.speaks ?? 'always') !== 'observe';
          },
          schedule: scheduleTimer,
        };

        await engine.step({
          flowId,
          input: { text: event.text },
          ctx,
        });
      }
    }).catch((error: unknown) => {
      host.problem(`flow: failed on conversation ${event.session}: ${reason(error)}`);
    });
  });

  host.registerClose(() => {
    engine.close();
  });
}
