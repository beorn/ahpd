import { createHash } from 'node:crypto';
import type { BoundTool, RecordCollection, StoredRecord } from '@ahpd/sdk';
import { evalExpression, matchMatcher, parseDurationMs, renderTemplate, writeVar } from './expr.js';
import type { EvalScope } from './expr.js';
import type { FlowStore } from './store.js';
import type { AskMenu, AskOption, FlowDefinition, FlowNode, FlowOptions, FlowRunState, SetEntry } from './types.js';

export interface FlowStepTrace {
  node: string;
  type: string;
  detail?: string;
}

/** One option as a channel draws it. */
export interface FlowChoice {
  key: string;
  label: string;
  description?: string;
}

export interface FlowExecutionContext {
  /** Unique run key (chat URI or conversation session URI). */
  runId: string;
  /** Bound tools available to `tool` nodes. */
  tools: readonly BoundTool[];
  /** Deliver an outbound text/choices/media/template prompt from `say` or `ask`. */
  say(payload: {
    text?: string;
    choices?: FlowChoice[];
    /** How the choices are drawn where the channel can choose; absent is `auto`. */
    menu?: Exclude<AskMenu, 'none'>;
    button?: string;
    media?: { kind: 'image' | 'audio' | 'video' | 'document'; uri: string; caption?: string; filename?: string };
    template?: { name: string; language?: string; values?: Record<string, string> | string[] };
  }): Promise<void>;
  /** Handoff hook (calls `conversation_handoff` or records handoff). */
  handoff(target: { team?: string; person?: string; bot?: string; note?: string }): Promise<void>;
  /** Persist contact vars back to `@ahpd/messaging` when a `contact.*` var is set. */
  setContactVars?(vars: Record<string, unknown>): Promise<void>;
  /** Apply a node's `tags` to the contact (`-label` removes one). */
  setContactTags?(tags: string[]): Promise<void>;
  /** Optional schedule hook for `ask.timeout` and `wait` nodes. */
  schedule?(delayMs: number, onDue: () => Promise<void>): () => void;
  /** Optional liveness check run before a delayed timer resumes (returns false if handed off). */
  isActive?(): Promise<boolean>;
  /** Optional trace callback (for chat transcript execution logs). */
  onStep?(trace: FlowStepTrace): void;
  /** The run finished on its own: an `end` node, or a node with no `next`. Not called after a handoff. */
  ended?(): Promise<void>;
  /** A walk that a timer started (`wait`, `ask` timeout) failed. Without it, the error goes to `schedule`. */
  failed?(error: unknown): Promise<void>;
}

export interface FlowEngine {
  /** Start or resume a flow run with one inbound message or automation event payload. */
  step(params: {
    flowId: string;
    input?: { text: string; choiceKey?: string; choiceLabel?: string };
    event?: Record<string, unknown>;
    contactVars?: Record<string, unknown>;
    /** A paused run that started before this ISO timestamp is stale: it is reset and starts at `entry`. */
    resetIfBefore?: string;
    ctx: FlowExecutionContext;
  }): Promise<{ state: FlowRunState; traces: FlowStepTrace[] }>;
  /**
   * Pick up a paused run after a restart, with no message: fire a `wait` or an `ask` timeout that
   * is past due, or arm its timer again for the time left. Returns the walk when a timeout fired.
   */
  wake(params: {
    flowId: string;
    event?: Record<string, unknown>;
    ctx: FlowExecutionContext;
  }): Promise<{ state: FlowRunState; traces: FlowStepTrace[] } | undefined>;
  /** Clear saved state for a run id (e.g. when a conversation closes). */
  reset(runId: string): Promise<void>;
  /** Cancel all pending wait/timeout timers. */
  close(): void;
}

type AskNode = Extract<FlowNode, { type: 'ask' }>;
type Input = { text: string; choiceKey?: string; choiceLabel?: string };

const OPTIONS_PLACEHOLDER = /\{\{\s*OPTIONS\s*\}\}/g;

const withTimeout = async <T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => { reject(new Error(`${label} timed out after ${timeoutMs}ms`)); }, timeoutMs);
      }),
    ]);
  }
  finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

/** An ask's options, `choices` being the other name for them and `capture` an earlier silent option. */
export const askOptionsOf = (node: AskNode): AskOption[] => {
  const listed = node.options ?? node.choices ?? [];
  if (listed.length > 0 || node.capture === undefined) return listed;
  return [{
    key: 'capture',
    match: [{ type: node.capture.match, ...(node.capture.value === undefined ? {} : { value: node.capture.value }) }],
    var: node.capture.var,
    ...(node.next === undefined ? {} : { next: node.next }),
  }];
};

/** The id a channel sends back for an option: its `key`, else its place in the list. */
const optionKey = (option: AskOption, index: number): string => option.key ?? String(index + 1);

/** The `{ var, value }` entries of a `set` node, from its list or its map. */
const setEntriesOf = (vars: SetEntry[] | Record<string, unknown>): SetEntry[] =>
  Array.isArray(vars) ? vars : Object.entries(vars).map(([name, value]) => ({ var: name, value }));

export function createFlowEngine(
  store: FlowStore,
  runs: RecordCollection,
  options: FlowOptions = {},
): FlowEngine {
  const maxSteps = options.maxSteps ?? 32;
  const defaultCallTimeoutMs = options.defaultCallTimeoutMs ?? 30_000;
  const timers = new Map<string, () => void>();
  const locks = new Map<string, Promise<unknown>>();

  const arm = (runId: string, ctx: FlowExecutionContext, delayMs: number, onDue: () => Promise<void>): void => {
    if (ctx.schedule === undefined) return;
    let cancel: (() => void) | undefined;
    cancel = ctx.schedule(delayMs, async () => {
      if (timers.get(runId) === cancel) timers.delete(runId);
      try {
        await onDue();
      }
      catch (error) {
        if (ctx.failed === undefined) throw error;
        await ctx.failed(error);
      }
    });
    timers.set(runId, cancel);
  };

  const clearTimer = (runId: string): void => {
    const cancel = timers.get(runId);
    if (cancel !== undefined) {
      cancel();
      timers.delete(runId);
    }
  };

  const runSlug = (runId: string): string =>
    `run-${createHash('sha256').update(runId, 'utf8').digest('hex').slice(0, 24)}`;

  const loadState = async (runId: string, flowId: string, resetIfBefore?: string): Promise<FlowRunState> => {
    const row = await runs.get(runSlug(runId));
    const parsed = (row as StoredRecord | undefined)?.['data'] as FlowRunState | undefined;
    const stale = parsed !== undefined && resetIfBefore !== undefined && (parsed.startedAt ?? parsed.updatedAt) < resetIfBefore;
    if (parsed !== undefined && !parsed.done && !stale) return parsed;
    const now = new Date().toISOString();
    return {
      id: runId,
      flowId,
      attempts: 0,
      asked: {},
      runVars: {},
      conversationVars: {},
      contactVars: {},
      stack: [],
      done: false,
      startedAt: now,
      updatedAt: now,
    };
  };

  const saveState = async (state: FlowRunState): Promise<void> => {
    state.updatedAt = new Date().toISOString();
    await runs.put({ id: runSlug(state.id), data: state });
  };

  const runSerialized = async <T>(runId: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(runId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    locks.set(runId, next.catch(() => {}));
    try { return await next; }
    finally {
      if (locks.get(runId) === next) locks.delete(runId);
    }
  };

  /** Carry on from a paused `wait`, or an `ask` whose timeout passed: go to its `next`. */
  const fireDue = async (state: FlowRunState, flow: FlowDefinition, event: Record<string, unknown>, ctx: FlowExecutionContext): Promise<{ state: FlowRunState; traces: FlowStepTrace[] }> => {
    let current = flow;
    if (state.flowId !== current.id) current = (await store.get(state.flowId)) ?? current;
    const node = state.currentNode === undefined ? undefined : current.nodes[state.currentNode];
    const next = node?.type === 'wait' ? node.next : node?.type === 'ask' ? node.timeout?.next : undefined;
    state.waiting = undefined;
    state.dueAt = undefined;
    state.currentNode = next;
    return await executeWalk(state, current, undefined, event, ctx);
  };

  // Fire a paused `wait` or `ask` timeout once it is due (only called after `executeWalk` below is defined).
  function armDue(state: FlowRunState, flow: FlowDefinition, ctx: FlowExecutionContext, event: Record<string, unknown>, delayMs: number): void {
    const nodeId = state.currentNode;
    const kind = state.waiting;
    arm(state.id, ctx, Math.max(0, delayMs), async () => {
      await runSerialized(state.id, async () => {
        if (ctx.isActive !== undefined && !(await ctx.isActive())) return;
        const latest = await loadState(state.id, flow.id);
        if (latest.done || latest.waiting !== kind || latest.currentNode !== nodeId) return;
        await fireDue(latest, flow, event, ctx);
      });
    });
  }

  const executeWalk = async (
    state: FlowRunState,
    initialFlow: FlowDefinition,
    input: Input | undefined,
    event: Record<string, unknown>,
    ctx: FlowExecutionContext,
  ): Promise<{ state: FlowRunState; traces: FlowStepTrace[] }> => {
    const traces: FlowStepTrace[] = [];
    state.asked ??= {};
    const asked = state.asked;

    let flow: FlowDefinition = initialFlow;
    if (state.flowId !== flow.id) {
      const loaded = await store.get(state.flowId);
      if (loaded !== undefined) flow = loaded;
    }

    // A message during a `wait` does not cut the wait short or restart it.
    // If the timer was lost (the daemon restarted), carry on once the wait is due, or arm it again for the rest.
    if (state.waiting === 'wait' && input !== undefined) {
      const due = state.dueAt === undefined ? 0 : Date.parse(state.dueAt);
      if (Date.now() < due) {
        if (!timers.has(state.id)) armDue(state, flow, ctx, event, due - Date.now());
        return { state, traces };
      }
      const waitNode = state.currentNode === undefined ? undefined : flow.nodes[state.currentNode];
      state.waiting = undefined;
      state.dueAt = undefined;
      state.currentNode = waitNode?.type === 'wait' ? waitNode.next : undefined;
      input = undefined;
    }
    clearTimer(state.id);
    state.dueAt = undefined;
    const scope: EvalScope = {
      run: state.runVars,
      conversation: state.conversationVars,
      contact: state.contactVars,
      event,
      ...(input === undefined ? {} : { input }),
    };

    const trace = (node: string, type: string, detail?: string): void => {
      const entry: FlowStepTrace = { node, type, ...(detail === undefined ? {} : { detail }) };
      traces.push(entry);
      ctx.onStep?.(entry);
    };

    const text = (template: string): string => String(renderTemplate(template, scope));

    /** Write a var, and keep a `contact.*` one on the contact as well. */
    const keep = async (path: string, value: unknown): Promise<void> => {
      const written = writeVar(path, value, scope);
      if (written.layer === 'contact' && ctx.setContactVars !== undefined) {
        await ctx.setContactVars({ [written.key]: value });
      }
    };

    /** The options a person can see and pick now: labelled, and their `when` holds. */
    const shownOptions = (node: AskNode): { option: AskOption; key: string }[] =>
      askOptionsOf(node)
        .map((option, index) => ({ option, key: optionKey(option, index) }))
        .filter(({ option }) => option.label !== undefined && option.label !== ''
          && (option.when === undefined || evalExpression(option.when, scope)));

    /** Send an ask's question, or its `on_invalid` text on a re-ask. */
    const sendAsk = async (node: AskNode, reask: boolean): Promise<void> => {
      const shown = shownOptions(node).map(({ option, key }): FlowChoice => ({
        key,
        label: text(option.label ?? ''),
        ...(option.description === undefined ? {} : { description: text(option.description) }),
      }));
      const numbered = shown.map((one, i) => `${i + 1}. ${one.label}`).join('\n');
      const template = reask && node.on_invalid?.text !== undefined ? node.on_invalid.text : node.text;
      const body = text(template.replace(OPTIONS_PLACEHOLDER, '\u0000OPTIONS\u0000')).replace(/\u0000OPTIONS\u0000/g, numbered).trim();
      const menu = node.menu ?? 'auto';
      if (menu === 'none' || shown.length === 0) {
        await ctx.say({ text: body === '' ? numbered : body });
        return;
      }
      await ctx.say({
        text: body,
        choices: shown,
        ...(menu === 'auto' ? {} : { menu }),
        ...(node.button === undefined ? {} : { button: text(node.button) }),
      });
    };

    /**
     * Count one asking of an ask node. Past its `attempts`, fire `on_max`: say its text and go to
     * its `next` (no `next` ends the run). Otherwise send the question (or the re-ask) and pause.
     */
    const askOrMax = async (nodeId: string, node: AskNode, reask: boolean): Promise<'paused' | 'moved'> => {
      const limit = node.attempts !== undefined && node.attempts > 0 ? node.attempts : 3;
      const count = (asked[nodeId] ?? 0) + 1;
      asked[nodeId] = count;
      if (count > limit) {
        delete asked[nodeId];
        if (node.on_max?.text !== undefined) await ctx.say({ text: text(node.on_max.text) });
        trace(nodeId, 'ask:on_max');
        state.currentNode = node.on_max?.next;
        return 'moved';
      }
      if (reask && node.on_invalid?.next !== undefined) {
        if (node.on_invalid.text !== undefined) await ctx.say({ text: text(node.on_invalid.text) });
        state.currentNode = node.on_invalid.next;
        return 'moved';
      }
      await sendAsk(node, reask);
      state.waiting = 'ask';
      state.currentNode = nodeId;
      const timeoutMs = node.timeout === undefined ? undefined : parseDurationMs(node.timeout.after, 1_800_000);
      // The due time is kept, so a restart can fire the timeout or arm it again (`wake`).
      if (timeoutMs !== undefined) state.dueAt = new Date(Date.now() + timeoutMs).toISOString();
      await saveState(state);
      if (timeoutMs !== undefined) armDue(state, flow, ctx, event, timeoutMs);
      return 'paused';
    };

    /**
     * The option an answer picks: the tapped button or row by its key, a typed number or label of a
     * shown option, then the first option (shown or silent, its `when` holding) whose matcher hits.
     */
    const pick = (node: AskNode, answer: Input): { option: AskOption; captured: string; normalized: boolean } | undefined => {
      const shown = shownOptions(node);
      if (answer.choiceKey !== undefined) {
        const tapped = shown.find(({ key }) => key === answer.choiceKey);
        if (tapped !== undefined) return { option: tapped.option, captured: answer.choiceLabel ?? answer.text, normalized: false };
      }
      const typed = answer.text.trim().toLowerCase();
      const byNumber = /^\d+$/.test(typed) ? shown[Number(typed) - 1] : undefined;
      const byName = byNumber ?? shown.find(({ option, key }) => typed === key.toLowerCase() || typed === text(option.label ?? '').trim().toLowerCase());
      if (byName !== undefined) return { option: byName.option, captured: answer.text.trim(), normalized: false };
      for (const option of askOptionsOf(node)) {
        if (option.when !== undefined && !evalExpression(option.when, scope)) continue;
        for (const matcher of option.match ?? []) {
          const hit = matchMatcher(matcher, answer);
          if (hit.matched) return { option, captured: hit.captured, normalized: hit.normalized };
        }
      }
      return undefined;
    };

    // Resume a paused `ask` node with the newly arrived answer
    if (state.waiting === 'ask' && state.currentNode !== undefined && input !== undefined) {
      const askId = state.currentNode;
      const askNode = flow.nodes[askId];
      if (askNode?.type === 'ask') {
        state.waiting = undefined;
        const listed = askOptionsOf(askNode);
        const picked = listed.length > 0
          ? pick(askNode, input)
          : (input.text.trim() !== '' ? { option: { ...(askNode.next === undefined ? {} : { next: askNode.next }) } as AskOption, captured: input.text.trim(), normalized: false } : undefined);
        if (picked !== undefined) {
          if (askNode.var !== undefined) await keep(askNode.var, input.text.trim());
          if (picked.option.var !== undefined) await keep(picked.option.var, picked.captured);
          // A menu pick resets the count; a capture keeps it, so ask -> lookup -> ask again stays bounded.
          if (picked.option.var === undefined && askNode.var === undefined) delete asked[askId];
          trace(askId, 'ask:matched', picked.option.key ?? picked.option.var ?? 'answer');
          state.currentNode = picked.option.next;
        }
        else if (await askOrMax(askId, askNode, true) === 'paused') {
          return { state, traces };
        }
      }
    }

    let steps = 0;
    while (state.currentNode !== undefined && steps < maxSteps) {
      steps++;
      const nodeId: string = state.currentNode;
      const node: FlowNode | undefined = flow.nodes[nodeId];
      if (node === undefined) {
        throw new Error(`Flow ${flow.id}: unknown node ${nodeId}`);
      }

      if (node.tags !== undefined && node.tags.length > 0 && ctx.setContactTags !== undefined) {
        const tags = node.tags.map((one) => text(one).trim()).filter((one) => one !== '' && one !== '-');
        if (tags.length > 0) await ctx.setContactTags(tags);
      }

      if (node.type === 'say' || node.type === 'text') {
        trace(nodeId, 'say');
        await ctx.say({
          ...(node.text !== undefined ? { text: text(node.text) } : {}),
          ...(node.media !== undefined ? {
            media: {
              kind: node.media.kind,
              uri: text(node.media.uri),
              ...(node.media.caption !== undefined ? { caption: text(node.media.caption) } : {}),
              ...(node.media.filename !== undefined ? { filename: text(node.media.filename) } : {}),
            },
          } : {}),
          ...(node.template !== undefined ? {
            template: {
              name: node.template.name,
              ...(node.template.language === undefined ? {} : { language: node.template.language }),
              ...(node.template.values === undefined ? {} : { values: renderTemplate(node.template.values, scope) as Record<string, string> | string[] }),
            },
          } : {}),
        });
        state.currentNode = node.next;
        continue;
      }

      if (node.type === 'ask') {
        trace(nodeId, 'ask');
        if (await askOrMax(nodeId, node, false) === 'paused') return { state, traces };
        continue;
      }

      if (node.type === 'router') {
        let target: string | undefined;
        for (const branch of node.branches) {
          if (branch.else === true) { target = branch.next; break; }
          if (branch.when !== undefined && evalExpression(branch.when, scope)) { target = branch.next; break; }
        }
        trace(nodeId, 'router', target ?? 'none');
        state.currentNode = target;
        continue;
      }

      if (node.type === 'set') {
        const contactUpdates: Record<string, unknown> = {};
        for (const entry of setEntriesOf(node.vars)) {
          if (typeof entry.var !== 'string' || entry.var.trim() === '') continue;
          // An empty value clears the var.
          const val = entry.value === undefined || entry.value === null || entry.value === '' ? '' : renderTemplate(entry.value, scope);
          const written = writeVar(entry.var, val, scope);
          if (written.layer === 'contact') contactUpdates[written.key] = val;
        }
        if (Object.keys(contactUpdates).length > 0 && ctx.setContactVars !== undefined) {
          await ctx.setContactVars(contactUpdates);
        }
        trace(nodeId, 'set');
        state.currentNode = node.next;
        continue;
      }

      if (node.type === 'call' || node.type === 'tool') {
        const tool = ctx.tools.find((one) => one.definition.name === node.tool);
        const renderedInput = (renderTemplate(node.params ?? node.input ?? {}, scope) ?? {}) as Record<string, unknown>;
        const deadlineMs = node.timeout !== undefined ? parseDurationMs(node.timeout, defaultCallTimeoutMs) : defaultCallTimeoutMs;
        if (tool === undefined || tool.run === undefined) {
          trace(nodeId, 'tool:missing', node.tool);
          if (node.on_error !== undefined) {
            writeVar('run.lastError', `Tool ${node.tool} is not available`, scope);
            state.currentNode = node.on_error;
            continue;
          }
          throw new Error(`Flow ${flow.id} node ${nodeId}: tool ${node.tool} is not available`);
        }
        try {
          const rawAnswer = await withTimeout(Promise.resolve(tool.run(renderedInput)), deadlineMs, `tool ${node.tool}`);
          let parsed: unknown = rawAnswer;
          if (typeof rawAnswer === 'string') {
            try { parsed = JSON.parse(rawAnswer); }
            catch { parsed = rawAnswer; }
          }
          if (node.as !== undefined) await keep(node.as, parsed);
          trace(nodeId, 'tool:ok', node.tool);
          state.currentNode = node.next;
        }
        catch (error) {
          const errMsg = error instanceof Error ? error.message : String(error);
          trace(nodeId, 'tool:error', `${node.tool}: ${errMsg}`);
          writeVar('run.lastError', errMsg, scope);
          if (node.on_error !== undefined) {
            state.currentNode = node.on_error;
          }
          else {
            throw error;
          }
        }
        continue;
      }

      if (node.type === 'flow') {
        const targetId = node.flow ?? node.target ?? '';
        const sub = await store.get(targetId);
        if (sub === undefined) throw new Error(`Flow ${flow.id} node ${nodeId}: target flow ${targetId} not found`);
        const start = node.node ?? sub.entry;
        if (!(start in sub.nodes)) throw new Error(`Flow ${flow.id} node ${nodeId}: flow ${sub.id} has no node ${start}`);
        if (node.return === true && node.next !== undefined) {
          state.stack.push({ flowId: flow.id, nextNode: node.next });
        }
        // Leaving for another flow starts its questions' counts afresh.
        for (const key of Object.keys(asked)) delete asked[key];
        flow = sub;
        state.flowId = sub.id;
        state.currentNode = start;
        trace(nodeId, 'flow', `${sub.id}${node.node === undefined ? '' : `#${start}`}`);
        continue;
      }

      if (node.type === 'handoff') {
        const message = node.text ?? node.say;
        if (message !== undefined) {
          await ctx.say({ text: text(message) });
        }
        await ctx.handoff({
          ...(node.team === undefined ? {} : { team: node.team }),
          ...(node.person === undefined ? {} : { person: node.person }),
          ...(node.bot === undefined ? {} : { bot: node.bot }),
          ...(node.note === undefined ? {} : { note: text(node.note) }),
        });
        trace(nodeId, 'handoff', node.team ?? node.person ?? node.bot ?? 'waiting');
        state.done = true;
        state.currentNode = undefined;
        for (const key of Object.keys(asked)) delete asked[key];
        await saveState(state);
        return { state, traces };
      }

      if (node.type === 'agent') {
        // Hands the conversation to a bot; validation refuses a `prompt`, which no model answers yet.
        if (node.bot === undefined || node.prompt !== undefined) {
          throw new Error(`Flow ${flow.id} node ${nodeId}: an agent node hands over to a bot, and a prompt is not supported yet`);
        }
        await ctx.handoff({
          bot: node.bot,
          ...(node.note === undefined ? {} : { note: text(node.note) }),
        });
        trace(nodeId, 'agent:handoff', node.bot);
        state.done = true;
        state.currentNode = undefined;
        for (const key of Object.keys(asked)) delete asked[key];
        await saveState(state);
        return { state, traces };
      }

      if (node.type === 'wait') {
        const delayMs = parseDurationMs(node.after, 1000);
        trace(nodeId, 'wait', node.after);
        state.waiting = 'wait';
        state.dueAt = new Date(Date.now() + delayMs).toISOString();
        await saveState(state);
        armDue(state, flow, ctx, event, delayMs);
        return { state, traces };
      }

      if (node.type === 'end') {
        const result = node.result === undefined ? undefined : renderTemplate(node.result, scope);
        trace(nodeId, 'end');
        if (state.stack.length > 0) {
          const frame = state.stack.pop()!;
          const parent = await store.get(frame.flowId);
          if (parent !== undefined) {
            flow = parent;
            state.flowId = parent.id;
            state.currentNode = frame.nextNode;
            continue;
          }
        }
        state.done = true;
        state.result = result;
        state.currentNode = undefined;
        await saveState(state);
        await ctx.ended?.();
        return { state, traces };
      }
    }

    if (state.currentNode !== undefined) {
      throw new Error(`Flow ${flow.id} exceeded maximum step budget (${maxSteps})`);
    }

    // Reached a node with no `next` -> pop stack or end cleanly
    if (state.stack.length > 0) {
      const frame = state.stack.pop()!;
      const parent = await store.get(frame.flowId);
      if (parent !== undefined) {
        state.flowId = parent.id;
        state.currentNode = frame.nextNode;
        const rest = await executeWalk(state, parent, undefined, event, ctx);
        return { state: rest.state, traces: [...traces, ...rest.traces] };
      }
    }
    state.done = true;
    await saveState(state);
    await ctx.ended?.();
    return { state, traces };
  };

  return {
    step: ({ flowId, input, event, contactVars, resetIfBefore, ctx }) => runSerialized(ctx.runId, async () => {
      const flow = await store.get(flowId);
      if (flow === undefined) throw new Error(`Flow ${flowId} not found`);
      const state = await loadState(ctx.runId, flow.id, resetIfBefore);
      if (state.currentNode === undefined) state.currentNode = flow.entry;
      if (contactVars !== undefined) {
        state.contactVars = { ...state.contactVars, ...contactVars };
      }
      return await executeWalk(state, flow, input, event ?? {}, ctx);
    }),

    wake: ({ flowId, event, ctx }) => runSerialized(ctx.runId, async () => {
      const flow = await store.get(flowId);
      if (flow === undefined) return undefined;
      const row = await runs.get(runSlug(ctx.runId));
      const state = (row as StoredRecord | undefined)?.['data'] as FlowRunState | undefined;
      if (state === undefined || state.done || state.dueAt === undefined) return undefined;
      if (state.waiting !== 'wait' && state.waiting !== 'ask') return undefined;
      if (timers.has(state.id)) return undefined;
      const left = Date.parse(state.dueAt) - Date.now();
      if (left > 0) {
        armDue(state, flow, ctx, event ?? {}, left);
        return undefined;
      }
      return await fireDue(state, flow, event ?? {}, ctx);
    }),

    reset: async (runId) => {
      clearTimer(runId);
      await runs.remove(runSlug(runId));
    },

    close: () => {
      for (const cancel of timers.values()) cancel();
      timers.clear();
    },
  };
}
