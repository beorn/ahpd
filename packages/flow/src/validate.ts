import type { AskOption, FlowDefinition, FlowNode, Matcher } from './types.js';

const VALID_TYPES = new Set(['say', 'text', 'ask', 'router', 'set', 'call', 'tool', 'flow', 'handoff', 'agent', 'wait', 'end']);
const MATCHER_TYPES = new Set(['any', 'exact', 'contains', 'prefix', 'regex', 'br_document', 'date', 'email', 'phone', 'key']);
const VALUE_MATCHERS = new Set(['exact', 'contains', 'prefix', 'key']);
const MENUS = new Set(['none', 'auto', 'buttons', 'list']);

export interface FlowValidationResult {
  ok: boolean;
  errors: string[];
}

/** Validate a `FlowDefinition`, naming the offending node on every error. */
export const validateFlow = (raw: unknown): FlowValidationResult => {
  const errors: string[] = [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: ['Flow must be an object'] };
  }
  const flow = raw as Partial<FlowDefinition>;
  if (typeof flow.id !== 'string' || !/^[a-z0-9][a-z0-9-_]{0,63}$/i.test(flow.id)) {
    errors.push('Flow requires a valid slug `id`');
  }
  if (typeof flow.nodes !== 'object' || flow.nodes === null || Array.isArray(flow.nodes)) {
    errors.push('Flow requires a `nodes` map');
    return { ok: false, errors };
  }
  if (flow.locale !== undefined && (typeof flow.locale !== 'string' || !/^[a-z]{2,3}([-_][a-z0-9]{2,8})*$/i.test(flow.locale))) {
    errors.push('Flow locale must be a language tag, such as pt-BR');
  }
  const nodeIds = new Set(Object.keys(flow.nodes));
  if (typeof flow.entry !== 'string' || !nodeIds.has(flow.entry)) {
    errors.push(`Flow entry node ${JSON.stringify(flow.entry)} does not exist in nodes`);
  }

  const checkTarget = (from: string, field: string, target: unknown): void => {
    if (target === undefined || target === null) return;
    if (typeof target !== 'string' || !nodeIds.has(target)) {
      errors.push(`Node ${from}: ${field} points to unknown node ${JSON.stringify(target)}`);
    }
  };

  const checkMatcher = (from: string, where: string, matcher: Matcher): void => {
    if (typeof matcher !== 'object' || matcher === null) {
      errors.push(`Node ${from}: ${where} must be a matcher object like { type: contains, values: [...] }`);
      return;
    }
    const kind = matcher.type ?? matcher.kind;
    if (kind === undefined || !MATCHER_TYPES.has(kind)) {
      errors.push(`Node ${from}: ${where} has unknown type ${JSON.stringify(kind)}`);
      return;
    }
    const values = matcher.values ?? (matcher.value === undefined ? [] : [matcher.value]);
    if (matcher.values !== undefined && !Array.isArray(matcher.values)) {
      errors.push(`Node ${from}: ${where} values must be a list`);
    }
    else if (VALUE_MATCHERS.has(kind) && values.length === 0) {
      errors.push(`Node ${from}: ${where} (${kind}) needs values`);
    }
    if (kind === 'regex') {
      const pattern = matcher.pattern ?? matcher.value;
      if (typeof pattern !== 'string' || pattern === '') errors.push(`Node ${from}: ${where} (regex) needs a pattern`);
      else if (pattern.length > 200) errors.push(`Node ${from}: ${where} pattern is longer than 200 characters`);
      else {
        try { new RegExp(pattern); }
        catch { errors.push(`Node ${from}: ${where} pattern is not a valid regular expression`); }
      }
    }
  };

  const checkOption = (from: string, index: number, opt: AskOption): void => {
    const name = `options[${opt.key ?? index}]`;
    if (typeof opt !== 'object' || opt === null) {
      errors.push(`Node ${from}: ${name} must be an object`);
      return;
    }
    const labelled = typeof opt.label === 'string' && opt.label !== '';
    const matchers = opt.match ?? [];
    if (!Array.isArray(matchers)) errors.push(`Node ${from}: ${name}.match must be a list`);
    else matchers.forEach((m, i) => { checkMatcher(from, `${name}.match[${i}]`, m); });
    if (!labelled && (!Array.isArray(matchers) || matchers.length === 0)) {
      errors.push(`Node ${from}: ${name} has no label and no match, so nothing can pick it`);
    }
    if (opt.var !== undefined && (typeof opt.var !== 'string' || opt.var.trim() === '')) {
      errors.push(`Node ${from}: ${name}.var must be a var name`);
    }
    if (opt.when !== undefined && typeof opt.when !== 'string') {
      errors.push(`Node ${from}: ${name}.when must be an expression`);
    }
    checkTarget(from, `${name}.next`, opt.next);
  };

  for (const [id, rawNode] of Object.entries(flow.nodes)) {
    if (typeof rawNode !== 'object' || rawNode === null || Array.isArray(rawNode)) {
      errors.push(`Node ${id}: must be an object`);
      continue;
    }
    const node = rawNode as FlowNode;
    if (!VALID_TYPES.has(node.type)) {
      errors.push(`Node ${id}: unknown type ${JSON.stringify((rawNode as Record<string, unknown>)['type'])}`);
      continue;
    }
    if (node.tags !== undefined && (!Array.isArray(node.tags) || node.tags.some((one) => typeof one !== 'string'))) {
      errors.push(`Node ${id}: tags must be a list of labels`);
    }
    if (node.type === 'say' || node.type === 'text') {
      if (!node.text && !node.media && !node.template) {
        errors.push(`Node ${id}: say node requires text, media, or template`);
      }
      checkTarget(id, 'next', node.next);
    }
    else if (node.type === 'ask') {
      if (typeof node.text !== 'string' || node.text === '') {
        errors.push(`Node ${id}: ask node requires text`);
      }
      const options = node.options ?? node.choices;
      if (options !== undefined && !Array.isArray(options)) {
        errors.push(`Node ${id}: options must be a list`);
      }
      const list = Array.isArray(options) ? options : [];
      if (list.length === 0 && node.capture === undefined && node.next === undefined) {
        errors.push(`Node ${id}: ask node requires options/choices or a next node`);
      }
      list.forEach((opt, i) => { checkOption(id, i, opt); });
      const keys = list.map((opt, i) => opt.key ?? String(i + 1));
      const twice = keys.find((key, i) => keys.indexOf(key) !== i);
      if (twice !== undefined) errors.push(`Node ${id}: option key ${JSON.stringify(twice)} is used twice`);
      if (node.menu !== undefined && !MENUS.has(node.menu)) {
        errors.push(`Node ${id}: menu must be one of none, auto, buttons, list`);
      }
      const labelled = list.filter((opt) => typeof opt.label === 'string' && opt.label !== '').length;
      if (node.menu === 'buttons' && labelled > 3) {
        errors.push(`Node ${id}: menu buttons shows at most 3 options, and ${labelled} have labels`);
      }
      if (node.menu === 'list' && labelled > 10) {
        errors.push(`Node ${id}: menu list shows at most 10 options, and ${labelled} have labels`);
      }
      if (node.button !== undefined && (typeof node.button !== 'string' || node.button.length > 20)) {
        errors.push(`Node ${id}: button must be text of at most 20 characters`);
      }
      if (node.attempts !== undefined && (typeof node.attempts !== 'number' || node.attempts < 1)) {
        errors.push(`Node ${id}: attempts must be a number of at least 1`);
      }
      checkTarget(id, 'next', node.next);
      checkTarget(id, 'on_invalid.next', node.on_invalid?.next);
      checkTarget(id, 'on_max.next', node.on_max?.next);
      checkTarget(id, 'timeout.next', node.timeout?.next);
    }
    else if (node.type === 'router') {
      if (!Array.isArray(node.branches) || node.branches.length === 0) {
        errors.push(`Node ${id}: router node requires at least one branch`);
      }
      for (let i = 0; i < (node.branches ?? []).length; i++) {
        const b = node.branches[i]!;
        if (!b.else && !b.when) errors.push(`Node ${id}: router branch ${i} requires when or else: true`);
        checkTarget(id, `branches[${i}].next`, b.next);
      }
    }
    else if (node.type === 'set') {
      if (Array.isArray(node.vars)) {
        node.vars.forEach((entry, i) => {
          if (typeof entry !== 'object' || entry === null || typeof entry.var !== 'string' || entry.var.trim() === '') {
            errors.push(`Node ${id}: vars[${i}] needs a var name`);
          }
        });
      }
      else if (typeof node.vars !== 'object' || node.vars === null) {
        errors.push(`Node ${id}: set node requires vars, a list of { var, value }`);
      }
      checkTarget(id, 'next', node.next);
    }
    else if (node.type === 'call' || node.type === 'tool') {
      if (typeof node.tool !== 'string' || node.tool.trim() === '') {
        errors.push(`Node ${id}: tool node requires a tool name`);
      }
      const params = node.params ?? node.input;
      if (params !== undefined && (typeof params !== 'object' || params === null || Array.isArray(params))) {
        errors.push(`Node ${id}: params must be an object`);
      }
      checkTarget(id, 'next', node.next);
      checkTarget(id, 'on_error', node.on_error);
    }
    else if (node.type === 'flow') {
      const target = node.flow ?? node.target;
      if (typeof target !== 'string' || target.trim() === '') {
        errors.push(`Node ${id}: flow node requires the flow to go to`);
      }
      if (node.node !== undefined && (typeof node.node !== 'string' || node.node === '')) {
        errors.push(`Node ${id}: node must name a node of the target flow`);
      }
      checkTarget(id, 'next', node.next);
    }
    else if (node.type === 'agent') {
      if (node.prompt !== undefined) {
        errors.push(`Node ${id}: agent prompt is not supported yet; hand over with bot instead`);
      }
      else if (!node.bot) {
        errors.push(`Node ${id}: agent node requires bot`);
      }
    }
    else if (node.type === 'wait') {
      if (typeof node.after !== 'string' || node.after.trim() === '') {
        errors.push(`Node ${id}: wait node requires after duration`);
      }
      checkTarget(id, 'next', node.next);
    }
  }

  return { ok: errors.length === 0, errors };
};

/** A flow id as a `flow` node names it: `support` or `flow://support`. */
const flowIdOf = (target: string): string => target.trim().replace(/^flow:\/\//, '').trim();

/**
 * The links between flows that do not hold: a `flow` node that goes to a flow that does not exist,
 * or to a node its target flow does not have. Each problem names the flow and node it is in.
 * A flow can be saved before the flow it goes to, so these are warnings: the run fails at that node.
 */
export const checkFlowLinks = (flows: readonly FlowDefinition[]): { flow: string; target: string; problem: string }[] => {
  const byId = new Map(flows.map((one) => [one.id, one]));
  const out: { flow: string; target: string; problem: string }[] = [];
  for (const flow of flows) {
    for (const [id, node] of Object.entries(flow.nodes)) {
      if (node?.type !== 'flow') continue;
      const raw = node.flow ?? node.target;
      if (typeof raw !== 'string' || raw.trim() === '') continue;
      const target = flowIdOf(raw);
      const found = byId.get(target);
      if (found === undefined) {
        out.push({ flow: flow.id, target, problem: `Flow ${flow.id} node ${id}: flow ${target} does not exist` });
      }
      else if (node.node !== undefined && !(node.node in found.nodes)) {
        out.push({ flow: flow.id, target, problem: `Flow ${flow.id} node ${id}: flow ${target} has no node ${node.node}` });
      }
    }
  }
  return out;
};
