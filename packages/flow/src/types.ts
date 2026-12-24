/** Deterministic flow definition and runtime state types for `@ahpd/flow`. */

export type MatcherKind =
  | 'any'
  | 'exact'
  | 'contains'
  | 'prefix'
  | 'regex'
  | 'br_document'
  | 'date'
  | 'email'
  | 'phone'
  | 'key';

/** One way an `ask` option recognises a typed answer (Controllr's matcher object). */
export interface Matcher {
  type?: MatcherKind;
  /** The values `exact`, `contains`, `prefix` and `key` compare with; any one hit is a match. */
  values?: string[];
  /** The expression `regex` runs. */
  pattern?: string;
  /** Earlier spelling of `type`. */
  kind?: MatcherKind;
  /** Earlier spelling of one entry of `values` (or of `pattern`). */
  value?: string;
}

export interface AskOption {
  /** Sent as the button or list row id; defaults to the option's position. */
  key?: string;
  /** Shown text. An option with no label is never shown: it is a silent matcher. */
  label?: string;
  description?: string;
  match?: Matcher[];
  /** Where the (normalized) answer is kept when this option matches. */
  var?: string;
  /** The option is shown and matched only while this expression is true. */
  when?: string;
  /** No `next` ends the run. */
  next?: string;
}

/** How an `ask` draws its labelled options. */
export type AskMenu = 'none' | 'auto' | 'buttons' | 'list';

/** Earlier free-text capture, read as one silent option. */
export interface AskCapture {
  match: MatcherKind;
  value?: string;
  var: string;
}

export interface RouterBranch {
  when?: string;
  else?: boolean;
  next: string;
}

/** One `{ var, value }` entry of a `set` node. */
export interface SetEntry {
  var: string;
  value?: unknown;
}

export type FlowNode = (
  | {
    /** `text` is Controllr's name for the same node. */
    type: 'say' | 'text';
    text?: string;
    media?: { kind: 'image' | 'audio' | 'video' | 'document'; uri: string; caption?: string; filename?: string };
    template?: { name: string; language?: string; values?: Record<string, string> | string[] };
    next?: string;
  }
  | {
    type: 'ask';
    text: string;
    options?: AskOption[];
    /** Alias for `options` (matches messaging/WhatsApp `choices` vocabulary). */
    choices?: AskOption[];
    menu?: AskMenu;
    /** The text on the button that opens a list (at most 20 characters). */
    button?: string;
    /** Where the raw answer is kept on any accepted answer. */
    var?: string;
    capture?: AskCapture;
    /** How many times the question may be asked (arrival and each re-ask) before `on_max`; default 3. */
    attempts?: number;
    on_invalid?: { text?: string; next?: string };
    on_max?: { text?: string; next?: string };
    timeout?: { after: string; next: string };
    next?: string;
  }
  | {
    type: 'router';
    branches: RouterBranch[];
  }
  | {
    type: 'set';
    /** A list of `{ var, value }`, or a map of var to value. An empty value clears the var. */
    vars: SetEntry[] | Record<string, unknown>;
    next?: string;
  }
  | {
    /** `tool` is Controllr's name for the same node. */
    type: 'call' | 'tool';
    tool: string;
    params?: Record<string, unknown>;
    /** Earlier spelling of `params`. */
    input?: Record<string, unknown>;
    as?: string;
    timeout?: string;
    next?: string;
    on_error?: string;
  }
  | {
    type: 'flow';
    flow?: string;
    /** Earlier spelling of `flow`. */
    target?: string;
    /** Start the target flow at this node rather than its `entry`. */
    node?: string;
    return?: boolean;
    next?: string;
  }
  | {
    type: 'handoff';
    team?: string;
    person?: string;
    bot?: string;
    text?: string;
    /** Earlier spelling of `text`. */
    say?: string;
    note?: string;
  }
  | {
    /** Hands the conversation to a bot, as a `handoff` with `bot` does. */
    type: 'agent';
    bot?: string;
    /** Not supported yet: validation refuses it. */
    prompt?: string;
    note?: string;
  }
  | {
    type: 'wait';
    after: string;
    next: string;
  }
  | {
    type: 'end';
    result?: unknown;
  }
) & {
  /** Contact tags applied when a run reaches the node; `-label` removes one. */
  tags?: string[];
};

export interface FlowDefinition {
  id: string;
  title?: string;
  description?: string;
  owner?: string;
  /** The language of the messages the plugin sends for this flow, such as a failure notice: `pt-BR`. */
  locale?: string;
  entry: string;
  nodes: Record<string, FlowNode>;
}

export interface FlowReturnFrame {
  flowId: string;
  nextNode: string;
}

export interface FlowRunState {
  id: string;
  flowId: string;
  currentNode?: string | undefined;
  waiting?: 'ask' | 'wait' | undefined;
  /** How many times each `ask` node was asked in this run, by node id. */
  asked?: Record<string, number>;
  /** When a paused `wait` node, or an `ask` node's timeout, is due, so a lost timer can be made up for. */
  dueAt?: string | undefined;
  attempts: number;
  runVars: Record<string, unknown>;
  conversationVars: Record<string, unknown>;
  contactVars: Record<string, unknown>;
  stack: FlowReturnFrame[];
  done: boolean;
  result?: unknown;
  /** When this run began; a run that began before the responder last changed is stale. */
  startedAt?: string;
  updatedAt: string;
}

export interface FlowOptions {
  /** Maximum steps executed per input before halting (default 32). */
  maxSteps?: number;
  /** Default tool call timeout in milliseconds (default 30000). */
  defaultCallTimeoutMs?: number;
}
