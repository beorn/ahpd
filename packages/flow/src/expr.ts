import type { Matcher, MatcherKind } from './types.js';

/** Layered variable scope: `run` > `conversation` > `contact` > `event` > `input`. */
export interface EvalScope {
  run: Record<string, unknown>;
  conversation: Record<string, unknown>;
  contact: Record<string, unknown>;
  event: Record<string, unknown>;
  input?: { text: string; choiceKey?: string; choiceLabel?: string };
}

/** Read a dot-separated path from a nested object safely (blocks prototype keys). */
export const readPath = (root: unknown, segments: readonly string[]): unknown => {
  let cur: unknown = root;
  for (const seg of segments) {
    if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') return undefined;
    if (typeof cur !== 'object' || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
};

/** Resolve a variable path across explicit scope prefixes or implicit fallback order. */
export const resolveVar = (path: string, scope: EvalScope): unknown => {
  const parts = path.trim().split('.').filter((one) => one !== '');
  if (parts.length === 0) return undefined;
  const head = parts[0] as string;
  const rest = parts.slice(1);
  if (head === 'run') return rest.length === 0 ? scope.run : readPath(scope.run, rest);
  if (head === 'conversation') return rest.length === 0 ? scope.conversation : readPath(scope.conversation, rest);
  if (head === 'contact') return rest.length === 0 ? scope.contact : readPath(scope.contact, rest);
  if (head === 'event') return rest.length === 0 ? scope.event : readPath(scope.event, rest);
  if (head === 'input') return rest.length === 0 ? scope.input?.text : readPath(scope.input, rest);

  // Unprefixed lookup order: run -> conversation -> contact -> event
  for (const bag of [scope.run, scope.conversation, scope.contact, scope.event]) {
    const val = readPath(bag, parts);
    if (val !== undefined) return val;
  }
  return undefined;
};

/** Write a variable into its target scope (`run.*`, `conversation.*`, `contact.*`, default `run`). */
export const writeVar = (path: string, value: unknown, scope: EvalScope): { layer: 'run' | 'conversation' | 'contact'; key: string } => {
  const parts = path.trim().split('.').filter((one) => one !== '');
  let layer: 'run' | 'conversation' | 'contact' = 'run';
  let keyParts = parts;
  if (parts[0] === 'run' || parts[0] === 'conversation' || parts[0] === 'contact') {
    layer = parts[0];
    keyParts = parts.slice(1);
  }
  const key = keyParts.join('.');
  const target = layer === 'run' ? scope.run : layer === 'conversation' ? scope.conversation : scope.contact;
  if (keyParts.length === 1 && keyParts[0] !== undefined) {
    target[keyParts[0]] = value;
  }
  else if (keyParts.length > 1) {
    let cur = target;
    for (let i = 0; i < keyParts.length - 1; i++) {
      const seg = keyParts[i] as string;
      if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') return { layer, key };
      if (typeof cur[seg] !== 'object' || cur[seg] === null || Array.isArray(cur[seg])) {
        cur[seg] = {};
      }
      cur = cur[seg] as Record<string, unknown>;
    }
    const last = keyParts[keyParts.length - 1] as string;
    if (last !== '__proto__' && last !== 'constructor' && last !== 'prototype') {
      cur[last] = value;
    }
  }
  return { layer, key };
};

/** Render `{{path}}` placeholders in a string (or recursively in objects/arrays). */
export const renderTemplate = (value: unknown, scope: EvalScope): unknown => {
  if (typeof value === 'string') {
    // Whole-string template preserves non-string values (numbers, objects, arrays)
    const exact = /^\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}$/.exec(value);
    if (exact) {
      const resolved = resolveVar(exact[1] as string, scope);
      return resolved === undefined ? '' : resolved;
    }
    return value.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_whole, path: string) => {
      const resolved = resolveVar(path, scope);
      if (resolved === undefined || resolved === null) return '';
      return typeof resolved === 'object' ? JSON.stringify(resolved) : String(resolved);
    });
  }
  if (Array.isArray(value)) return value.map((one) => renderTemplate(one, scope));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = renderTemplate(v, scope);
    return out;
  }
  return value;
};

/** Parse a short duration string (`30s`, `5m`, `2h`, `500ms`) into milliseconds. */
export const parseDurationMs = (raw: string, fallbackMs = 30_000): number => {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?\s*$/i.exec(raw);
  if (!match) return fallbackMs;
  const n = Number(match[1]);
  const unit = (match[2] ?? 's').toLowerCase();
  if (unit === 'ms') return Math.round(n);
  if (unit === 's') return Math.round(n * 1000);
  if (unit === 'm') return Math.round(n * 60_000);
  if (unit === 'h') return Math.round(n * 3_600_000);
  if (unit === 'd') return Math.round(n * 86_400_000);
  return fallbackMs;
};

/** A CPF or CNPJ as it is stored: letters and digits only, upper case. */
export const brDocumentOf = (raw: string): string => raw.toUpperCase().replace(/[^0-9A-Z]/g, '');

/**
 * Validate a Brazilian CPF (11 digits) or CNPJ (14 characters).
 *
 * A CNPJ's first 12 characters may be letters as well as digits, as Receita Federal issues them
 * from July 2026; each counts as its char code less 48 ('0'-'9' -> 0-9, 'A'-'Z' -> 17-42). The two
 * check digits stay numeric.
 */
export const isValidBrDocument = (raw: string): boolean => {
  const doc = brDocumentOf(raw);
  if (/^\d{11}$/.test(doc)) {
    if (/^(\d)\1{10}$/.test(doc)) return false;
    const calc = (len: number): number => {
      let sum = 0;
      for (let i = 0; i < len; i++) sum += Number(doc[i]) * (len + 1 - i);
      const rem = (sum * 10) % 11;
      return rem === 10 ? 0 : rem;
    };
    return calc(9) === Number(doc[9]) && calc(10) === Number(doc[10]);
  }
  if (/^[0-9A-Z]{12}\d{2}$/.test(doc)) {
    if (/^(\d)\1{13}$/.test(doc)) return false;
    const weights1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const weights2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const calc = (weights: number[]): number => {
      let sum = 0;
      for (let i = 0; i < weights.length; i++) sum += (doc.charCodeAt(i) - 48) * (weights[i] as number);
      const rem = sum % 11;
      return rem < 2 ? 0 : 11 - rem;
    };
    return calc(weights1) === Number(doc[12]) && calc(weights2) === Number(doc[13]);
  }
  return false;
};

/** A `DD/MM/YYYY` or `YYYY-MM-DD` date that exists, as `YYYY-MM-DD`; nothing otherwise. */
export const isoDate = (raw: string): string | undefined => {
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const [y, m, d] = br ? [br[3], br[2], br[1]] : iso ? [iso[1], iso[2], iso[3]] : [];
  if (y === undefined || m === undefined || d === undefined) return undefined;
  const at = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (at.getUTCFullYear() !== Number(y) || at.getUTCMonth() !== Number(m) - 1 || at.getUTCDate() !== Number(d)) return undefined;
  return `${y}-${m}-${d}`;
};

/**
 * What one matcher says about an answer.
 *
 * `normalized` is true for the validators (`br_document`, `date`, `email`, `phone`), whose
 * `captured` is the canonical form; the other matchers accept the answer as it stands and
 * capture it whole.
 */
export interface MatchResult {
  matched: boolean;
  captured: string;
  normalized: boolean;
}

/** Match an answer against one matcher object (no unbounded regex). */
export const matchMatcher = (
  matcher: Matcher,
  input: { text: string; choiceKey?: string },
): MatchResult => {
  const kind = matcher.type ?? matcher.kind ?? 'any';
  const text = input.text.trim();
  const lower = text.toLowerCase();
  const values = (matcher.values ?? (matcher.value === undefined ? [] : [matcher.value]))
    .map((one) => String(one).trim().toLowerCase())
    .filter((one) => one !== '');
  const miss: MatchResult = { matched: false, captured: '', normalized: false };
  const whole = (matched: boolean): MatchResult => (matched ? { matched, captured: text, normalized: false } : miss);
  const valid = (captured: string | undefined): MatchResult => (captured === undefined ? miss : { matched: true, captured, normalized: true });

  if (kind === 'any') return whole(text.length > 0);
  if (kind === 'key') {
    const key = input.choiceKey;
    return key !== undefined && values.includes(key.toLowerCase()) ? { matched: true, captured: key, normalized: false } : miss;
  }
  if (kind === 'exact') return whole(values.includes(lower));
  if (kind === 'contains') return whole(values.some((one) => lower.includes(one)));
  if (kind === 'prefix') return whole(values.some((one) => lower.startsWith(one)));
  if (kind === 'email') return valid(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? lower : undefined);
  if (kind === 'phone') {
    const digits = text.replace(/\D/g, '');
    return valid(digits.length >= 8 && digits.length <= 15 ? digits : undefined);
  }
  if (kind === 'date') return valid(isoDate(text));
  if (kind === 'br_document') {
    const doc = brDocumentOf(text);
    return valid(isValidBrDocument(doc) ? doc : undefined);
  }
  if (kind === 'regex') {
    const pattern = (matcher.pattern ?? matcher.value ?? '').trim();
    if (pattern === '' || pattern.length > 200 || text.length > 500) return miss;
    try {
      const found = new RegExp(pattern, 'i').exec(text);
      return found === null ? miss : { matched: true, captured: found[0], normalized: false };
    }
    catch {
      return miss;
    }
  }
  return miss;
};

/** Match an answer against one matcher kind and value: the earlier form of `matchMatcher`. */
export const matchInput = (
  kind: MatcherKind,
  input: { text: string; choiceKey?: string },
  expected?: string,
): { matched: boolean; captured: string } => {
  const { matched, captured } = matchMatcher({ type: kind, ...(expected === undefined ? {} : { value: expected }) }, input);
  return { matched, captured };
};

/**
 * Safe non-JS boolean expression evaluator for `router` branch `when` conditions.
 * Supports: `exists`, `not`, `and`, `or`, parentheses, `==`, `!=`, `>`, `>=`, `<`, `<=`,
 * `contains`, `startsWith`, string/number/boolean literals, and variable paths.
 */
type Token =
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'op'; value: string }
  | { type: 'string'; value: string }
  | { type: 'number'; value: number }
  | { type: 'ident'; value: string };

const tokenize = (expr: string): Token[] => {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i] as string;
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '(') { tokens.push({ type: 'lparen' }); i++; continue; }
    if (ch === ')') { tokens.push({ type: 'rparen' }); i++; continue; }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let buf = '';
      while (i < expr.length && expr[i] !== quote) {
        if (expr[i] === '\\' && i + 1 < expr.length) { i++; buf += expr[i]; i++; }
        else { buf += expr[i]; i++; }
      }
      if (i < expr.length) i++;
      tokens.push({ type: 'string', value: buf });
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '>=' || two === '<=' || two === '&&' || two === '||') {
      tokens.push({ type: 'op', value: two === '&&' ? 'and' : two === '||' ? 'or' : two });
      i += 2;
      continue;
    }
    if (ch === '>' || ch === '<' || ch === '!') {
      tokens.push({ type: 'op', value: ch === '!' ? 'not' : ch });
      i++;
      continue;
    }
    if (/\d/.test(ch) || (ch === '-' && /\d/.test(expr[i + 1] ?? ''))) {
      let end = i + 1;
      while (end < expr.length && /[\d.]/.test(expr[end] as string)) end++;
      tokens.push({ type: 'number', value: Number(expr.slice(i, end)) });
      i = end;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let end = i + 1;
      while (end < expr.length && /[a-zA-Z0-9_.-]/.test(expr[end] as string)) end++;
      const word = expr.slice(i, end);
      const lower = word.toLowerCase();
      if (lower === 'and' || lower === 'or' || lower === 'not' || lower === 'exists' || lower === 'contains' || lower === 'startswith') {
        tokens.push({ type: 'op', value: lower });
      }
      else {
        tokens.push({ type: 'ident', value: word });
      }
      i = end;
      continue;
    }
    throw new Error(`Unexpected character ${JSON.stringify(ch)} in expression`);
  }
  return tokens;
};

export const evalExpression = (expr: string, scope: EvalScope): boolean => {
  const tokens = tokenize(expr);
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const next = (): Token | undefined => tokens[pos++];

  const parseOr = (): unknown => {
    let left = parseAnd();
    while (peek()?.type === 'op' && (peek() as { value: string }).value === 'or') {
      next();
      const right = parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  };

  const parseAnd = (): unknown => {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek() as { value: string }).value === 'and') {
      next();
      const right = parseUnary();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  };

  const parseUnary = (): unknown => {
    if (peek()?.type === 'op' && (peek() as { value: string }).value === 'not') {
      next();
      return !Boolean(parseUnary());
    }
    return parseComparison();
  };

  const parseComparison = (): unknown => {
    const left = parsePrimary();
    const tok = peek();
    if (tok?.type !== 'op') return left;
    if (tok.value === 'exists') {
      next();
      return left !== undefined && left !== null && left !== '';
    }
    if (tok.value === '==' || tok.value === '!=' || tok.value === '>' || tok.value === '>=' || tok.value === '<' || tok.value === '<=' || tok.value === 'contains' || tok.value === 'startswith') {
      next();
      const right = parsePrimary();
      if (tok.value === '==') return left === right || String(left ?? '') === String(right ?? '');
      if (tok.value === '!=') return !(left === right || String(left ?? '') === String(right ?? ''));
      if (tok.value === '>') return Number(left) > Number(right);
      if (tok.value === '>=') return Number(left) >= Number(right);
      if (tok.value === '<') return Number(left) < Number(right);
      if (tok.value === '<=') return Number(left) <= Number(right);
      if (tok.value === 'contains') {
        if (Array.isArray(left)) return left.includes(right);
        return String(left ?? '').toLowerCase().includes(String(right ?? '').toLowerCase());
      }
      if (tok.value === 'startswith') {
        return String(left ?? '').toLowerCase().startsWith(String(right ?? '').toLowerCase());
      }
    }
    return left;
  };

  const parsePrimary = (): unknown => {
    const tok = next();
    if (tok === undefined) return undefined;
    if (tok.type === 'lparen') {
      const inner = parseOr();
      if (peek()?.type === 'rparen') next();
      return inner;
    }
    if (tok.type === 'string') return tok.value;
    if (tok.type === 'number') return tok.value;
    if (tok.type === 'ident') {
      if (tok.value === 'true') return true;
      if (tok.value === 'false') return false;
      if (tok.value === 'null') return null;
      return resolveVar(tok.value, scope);
    }
    return undefined;
  };

  return Boolean(parseOr());
};
