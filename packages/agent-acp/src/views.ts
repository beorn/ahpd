/**
 * What an `acp-login` connector and an ACP agent show on their `main` view,
 * and the data model each view reads.
 *
 * Mirrors `packages/agent-claude/src/views.ts` so clients draw ACP logins and
 * agents with the exact same gauges and layout. An agent's view also says
 * what its program is, as the probe's reads found it: one line per fact that
 * is known, its sign-in methods, its usage windows and its local stats, above
 * its logins.
 *
 * Every value a program sent is plain text in the data, bound only to a
 * `Text` or a `KeyValue`, which a client draws as text.
 */

import type { AgentSignInState, PluginView, QuotaSnapshots } from '@ahpd/sdk';
import type { ProgramFacts } from './facts.js';
import type { AgentAbout } from './initialize.js';
import type { PlanNote } from './logins.js';
import type { AcpStatLine } from './types.js';

/** One window of a plan, as a row draws it. */
export type WindowData = {
  /** The window's name, as the plan keys it. */
  name: string;
  /** What is left of the window, as a percentage. Absent when the plan gave none. */
  left?: number;
  /** What is used of the window, as a percentage: 100 less `left`, which the gauge draws. */
  used?: number;
  /** When the window resets, as the ISO time the plan reported. */
  reset?: string;
  /** The seconds from when this data was made to `reset`, and nought once it has passed. */
  resetInSeconds?: number;
  /** Whether extra usage continues once the window is exhausted. Absent when the account has none. */
  extra?: boolean;
  /** The extra usage spent, in credits. */
  extraUsed?: number;
  /** The monthly cap on extra usage, in credits. */
  extraCap?: number;
};

/** What a login's plan draws: the plan type, and one row for each window. */
export type PlanData = {
  /** The plan type the account named. Absent when it named none. */
  plan?: string;
  /** One row for each window the account reported. */
  windows: WindowData[];
};

/** What a login's connector draws: its plan, and the account's email, masked. */
export type LoginData = PlanData & {
  /** The account's email, masked: `som****@example.com`. */
  email?: string;
};

/**
 * One login of an agent, as the agent draws it.
 *
 * Its plan and its name, and no email: the email stays on the login's own view.
 */
export type AgentLoginData = PlanData & {
  /** The login's name, which is its connector's id. */
  name: string;
};

/** One line of a view: a label at its start, and its value at its end. */
export type LineData = {
  label: string;
  value: string;
};

/** How a row reads one fact: by a command it names, from a session, or not at all. */
export type ReadData = { how: 'command'; command: string } | { how: 'session' } | { how: 'none' };

/** What a record's row reads, and the program's facts, as data a client may read beside the lines. */
export type ProgramData = {
  /** What the program's `initialize` answer said, once read. */
  about?: AgentAbout;
  /** Where the daemon user's sign-in of the program stands, once known. */
  signIn?: AgentSignInState;
  /** The daemon user's account on the program, once a session reported it. */
  account?: { email?: string; plan?: string };
  /** The usage windows the row's usage read last found. */
  usage?: QuotaSnapshots;
  /** The local stats lines the row's stats read last found. */
  stats?: AcpStatLine[];
  /** How the row reads usage, models and stats. `stats` is absent for a row that names no reader. */
  reads: { usage: ReadData; models: ReadData; stats?: ReadData };
};

/**
 * What an ACP agent draws: its program's lines, its sign-in methods, its
 * usage windows, and one entry for each login its record names.
 */
export type AgentData = {
  /** One line per known fact of the program, in the order a person reads them. */
  about: LineData[];
  /** "Sign-in methods" while the program names one, else absent. */
  methodsTitle?: string;
  /** One line per sign-in method: its name, and its description. */
  methods: LineData[];
  /** "Usage" while there is a window, else absent. */
  usageTitle?: string;
  /** One row for each window of the daemon user's usage. */
  windows: WindowData[];
  /** "Stats" while the program's stats read found a line, else absent. */
  statsTitle?: string;
  /** One line for each label and value the program's stats read found. */
  stats: LineData[];
  /** The facts the lines are made of, for a client that reads data. Absent for a record that runs no row's command. */
  program?: ProgramData;
  /** The logins the agent may run on now, in the order its record names them. */
  logins: AgentLoginData[];
};

/** What one record's program is, as `agentDataOf` reads it. */
export interface ProgramInput {
  /** What the program said of itself so far. */
  facts?: ProgramFacts;
  /** Where its sign-in stands, where its row names a sign-in or a verification. */
  signIn?: AgentSignInState;
  /** The row's usage command, as `agy usage --json`, or nothing for a row with none. */
  usage?: string;
  /** The row's model command, as `agy models`, or nothing for a row whose models come from a session. */
  models?: string;
  /** The row's stats command, as `opencode stats`, or nothing for a row with none. */
  stats?: string;
  /** The lines the program's stats read last found. */
  statsLines?: AcpStatLine[];
}

/**
 * Mask an account email before it reaches a view: keeps up to the first three
 * characters of the local part and the domain, so the full email never leaves
 * the host.
 */
export const maskedEmail = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return undefined;
  const local = trimmed.slice(0, at);
  const kept = local.length > 3 ? 3 : 1;
  return `${local.slice(0, kept)}${'*'.repeat(Math.max(local.length - kept, 4))}${trimmed.slice(at)}`;
};

/** The name of a window, as its key spells it: `weekly:gemini` is `Weekly: gemini`. */
const nameOf = (key: string): string => {
  const [first = '', ...rest] = key.split(':');
  const head = first.charAt(0).toUpperCase() + first.slice(1);
  return rest.length === 0 ? head : `${head}: ${rest.join(':').replace(/_/g, ' ')}`;
};

/** Extra usage carried on a window, shown as a row after it when present. */
const extraOf = (window: WindowData): WindowData[] =>
  window.extraUsed === undefined || window.extraCap === undefined || window.extraCap <= 0
    ? []
    : [{ name: 'Extra usage', used: Math.min(100, (window.extraUsed / window.extraCap) * 100) }];

/** One entry for each window a plan holds. */
const windowsOf = (snapshots: QuotaSnapshots | undefined, now: number): WindowData[] =>
  Object.entries(snapshots ?? {}).map(([key, snapshot]) => {
    const left = snapshot.remainingPercentage;
    const reset = snapshot.resetDate;
    const resetAt = reset === undefined ? Number.NaN : Date.parse(reset);
    const used = snapshot.overage;
    const cap = snapshot.overageEntitlement;
    return {
      name: nameOf(key),
      ...(left === undefined ? {} : { left, used: 100 - left }),
      ...(reset === undefined ? {} : { reset }),
      ...(Number.isNaN(resetAt) ? {} : { resetInSeconds: Math.max(0, Math.round((resetAt - now) / 1000)) }),
      ...(snapshot.overageAllowedWithExhaustedQuota === undefined ? {} : { extra: snapshot.overageAllowedWithExhaustedQuota }),
      ...(used === undefined ? {} : { extraUsed: used }),
      ...(cap === undefined ? {} : { extraCap: cap }),
    };
  }).flatMap((window) => [window, ...extraOf(window)]);

/** The plan and the windows of a login, from the last plan answer its account gave. */
const planDataOf = (said: PlanNote | undefined, now: number): PlanData => {
  const plan = said?.account?.subscriptionType;
  return {
    ...(plan === undefined ? {} : { plan }),
    windows: windowsOf(said?.quotaSnapshots, now),
  };
};

/** The data a login's connector sends: its plan and its masked email, with each reset counted from `now`. */
export const loginDataOf = (said: PlanNote | undefined, now: number = Date.now()): LoginData => ({
  ...(said?.email === undefined ? {} : { email: said.email }),
  ...planDataOf(said, now),
});

/** Words joined as a person reads a list: `a`, `a and b`, `a, b and c`. */
const listed = (words: readonly string[]): string =>
  words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`;

/** What a program's sessions can do, in words. */
const sessionsOf = (about: AgentAbout): string => {
  const { sessions, loadSession } = about.capabilities;
  const words = [
    ...(loadSession ? ['load'] : []),
    ...(sessions.list ? ['list'] : []),
    ...(sessions.resume ? ['resume'] : []),
    ...(sessions.fork ? ['fork'] : []),
    ...(sessions.close ? ['close'] : []),
    ...(sessions.delete ? ['delete'] : []),
  ];
  const text = listed(words);
  const said = text === '' ? 'New sessions only' : `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  return sessions.additionalDirectories ? `${said}; extra folders` : said;
};

/** What a program's prompt may carry, in words. */
const promptsOf = (about: AgentAbout): string => {
  const { prompt } = about.capabilities;
  return listed(['Text', ...(prompt.image ? ['images'] : []), ...(prompt.audio ? ['audio'] : []), ...(prompt.embeddedContext ? ['embedded files'] : [])]);
};

/** The MCP transports a program takes, in words: stdio always, as ACP asks of every agent. */
const mcpOf = (about: AgentAbout): string =>
  listed(['stdio', ...(about.capabilities.mcp.http ? ['HTTP'] : []), ...(about.capabilities.mcp.sse ? ['SSE'] : [])]);

/** A sign-in state, as a person reads it. */
const SIGN_IN_WORDS: Record<AgentSignInState, string> = {
  required: 'Sign-in required',
  verify: 'Verification required',
  ready: 'Signed in',
};

/** One line, kept only when its value is known. */
const line = (label: string, value: string | undefined): LineData[] => value === undefined || value === '' ? [] : [{ label, value }];

/** The data of one record's program: its lines, methods and windows, and the facts they are made of. */
const programDataOf = (input: ProgramInput, now: number): Omit<AgentData, 'logins'> => {
  const about = input.facts?.about;
  const account = input.facts?.account;
  const usage = input.facts?.usage;
  const statsLines = input.statsLines ?? [];
  const reads: ProgramData['reads'] = {
    usage: input.usage === undefined ? { how: 'none' } : { how: 'command', command: input.usage },
    models: input.models === undefined ? { how: 'session' } : { how: 'command', command: input.models },
    ...(input.stats === undefined ? {} : { stats: { how: 'command', command: input.stats } }),
  };
  const methods = (about?.authMethods ?? []).map((one) => ({ label: one.name, value: one.description ?? '' }));
  const windows = windowsOf(usage, now);
  return {
    about: [
      ...line('Program', about?.agent?.title ?? about?.agent?.name),
      ...line('Version', about?.agent?.version),
      ...line('Protocol', about === undefined ? undefined : `ACP ${String(about.protocolVersion)}`),
      ...line('Sessions', about === undefined ? undefined : sessionsOf(about)),
      ...line('Prompts', about === undefined ? undefined : promptsOf(about)),
      ...line('MCP servers', about === undefined ? undefined : mcpOf(about)),
      ...line('Sign-out', about === undefined ? undefined : about.capabilities.auth.logout ? 'Offered' : 'Not offered'),
      ...line('Sign-in', input.signIn === undefined ? undefined : SIGN_IN_WORDS[input.signIn]),
      ...line('Account', account?.email),
      ...line('Plan', account?.plan),
      ...line('Usage', input.usage === undefined ? 'Not read' : `Read with ${input.usage}`),
      ...line('Models', input.models === undefined ? 'From a session' : `Read with ${input.models}`),
      ...(input.stats === undefined ? [] : line('Stats', statsLines.length === 0 ? 'Not read' : `Read with ${input.stats}`)),
    ],
    ...(methods.length === 0 ? {} : { methodsTitle: 'Sign-in methods' }),
    methods,
    ...(windows.length === 0 ? {} : { usageTitle: 'Usage' }),
    windows,
    ...(statsLines.length === 0 ? {} : { statsTitle: 'Stats' }),
    stats: statsLines.map((one) => ({ label: one.label, value: one.value })),
    program: {
      ...(about === undefined ? {} : { about }),
      ...(input.signIn === undefined ? {} : { signIn: input.signIn }),
      ...(account === undefined ? {} : { account }),
      ...(usage === undefined ? {} : { usage }),
      ...(statsLines.length === 0 ? {} : { stats: statsLines }),
      reads,
    },
  };
};

/**
 * The data an agent sends, from the logins its record names and their last
 * answers, and from its program where the record runs its row's command.
 */
export const agentDataOf = (
  logins: readonly { id: string; said?: PlanNote }[],
  now: number = Date.now(),
  program?: ProgramInput,
): AgentData => ({
  ...(program === undefined ? { about: [], methods: [], windows: [], stats: [] } : programDataOf(program, now)),
  logins: logins.map((login) => ({ name: login.id, ...planDataOf(login.said, now) })),
});

/** The components one window draws, under the ids `prefix` names them. */
const windowOf = (prefix: string): PluginView['components'] => ({
  [prefix]: {
    id: prefix, component: 'Progress', label: { path: 'name' }, value: { path: 'used' }, max: 100, display: 'percent', child: `${prefix}Reset`,
  },
  [`${prefix}Reset`]: { id: `${prefix}Reset`, component: 'DateTime', label: 'Resets', value: { path: 'reset' }, format: 'auto' },
});

/** One line: a label at its start, and the value at `path` at its end. */
const lineOf = (id: string, label: string, path: string): PluginView['components'] => ({
  [id]: { id, component: 'KeyValue', label, value: { path } },
});

/** An `acp-login` connector's view, with no data: masked email, plan type, then a gauge per window. */
export const LOGIN_VIEW: PluginView = {
  root: 'login',
  components: {
    login: { id: 'login', component: 'Column', children: ['email', 'plan', 'windows'] },
    ...lineOf('email', 'Email', '/email'),
    ...lineOf('plan', 'Plan', '/plan'),
    windows: { id: 'windows', component: 'List', children: { path: '/windows', componentId: 'window' } },
    ...windowOf('window'),
  },
};

/** One line of a list: its label and its value, each read from the item. */
const itemLineOf = (id: string): PluginView['components'] => ({
  [id]: { id, component: 'KeyValue', label: { path: 'label' }, value: { path: 'value' } },
});

/**
 * An ACP agent's view, with no data: its program's lines, its sign-in methods
 * under their title, its usage windows under theirs, its local stats under a
 * title of their own, then a list over the agent's logins, each with its plan
 * and gauges. A list with no item and a title the data does not hold draw
 * nothing.
 */
export const AGENT_VIEW: PluginView = {
  root: 'agent',
  components: {
    agent: { id: 'agent', component: 'Column', children: ['about', 'methodsTitle', 'methods', 'usageTitle', 'windows', 'statsTitle', 'stats', 'logins'] },
    about: { id: 'about', component: 'List', children: { path: '/about', componentId: 'aboutLine' } },
    ...itemLineOf('aboutLine'),
    methodsTitle: { id: 'methodsTitle', component: 'Text', text: { path: '/methodsTitle' }, weight: 'bold' },
    methods: { id: 'methods', component: 'List', children: { path: '/methods', componentId: 'methodLine' } },
    ...itemLineOf('methodLine'),
    usageTitle: { id: 'usageTitle', component: 'Text', text: { path: '/usageTitle' }, weight: 'bold' },
    windows: { id: 'windows', component: 'List', children: { path: '/windows', componentId: 'window' } },
    ...windowOf('window'),
    statsTitle: { id: 'statsTitle', component: 'Text', text: { path: '/statsTitle' }, weight: 'bold' },
    stats: { id: 'stats', component: 'List', children: { path: '/stats', componentId: 'statLine' } },
    ...itemLineOf('statLine'),
    logins: { id: 'logins', component: 'List', children: { path: '/logins', componentId: 'login' } },
    login: { id: 'login', component: 'Column', children: ['loginName', 'loginPlan', 'loginWindows'] },
    loginName: { id: 'loginName', component: 'Text', text: { path: 'name' } },
    ...lineOf('loginPlan', 'Plan', 'plan'),
    loginWindows: { id: 'loginWindows', component: 'List', children: { path: 'windows', componentId: 'loginWindow' } },
    ...windowOf('loginWindow'),
  },
};
