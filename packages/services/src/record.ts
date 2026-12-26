/**
 * The neutral service record, and its mapping to and from a process-compose
 * entry (#38277).
 *
 * The neutral record is the only shape Hightea sees. It names the fields every
 * supervisor the driver may later speak to can carry; everything else in a
 * process-compose entry is native and is never read, written or dropped here.
 *
 * Secrets: process-compose starts, restarts and schedules programs itself, so
 * ahpd cannot hand a value in at each start (@cto, wrapper option). A service
 * with `env` is written with the wrapper as its native command:
 *
 *     ahpd secrets exec <service> --env KEY=<scope>:<name> ... -- '<command>'
 *
 * The references travel in the wrapper's own arguments, so the wrapper needs
 * nothing but its argv and the vault, and the native file never holds a value.
 * The command is one single-quoted shell word that the wrapper runs with the
 * shell, so `a && b` stays one program under the wrapper rather than being
 * split by process-compose's own shell. On read the wrapper is mapped back to
 * the neutral `command` and `env`; a wrapper not in exactly this form is not
 * something the driver wrote, and that entry is read-only.
 */

import { isWrapperCommand, ownWrapperExecutable } from './self-command.js';

/** A reference into the machine's vault; the only form an `env` value may take. */
export interface SecretRef {
  readonly $secret: string;
}

/**
 * A value that is not a secret at all, written on the entry as `--set NAME=VALUE` (#38276): the handful of paths a
 * resident needs at start, such as the tribe socket. Only a name on {@link PLAIN_ENV} may use it: a blanket plain
 * value is how a secret ends up in the machine's file, so the exception is a list, not a permission.
 */
export interface PlainEnv {
  readonly plain: string;
}

/** One `env` value: a vault reference, or a plain value for a name this list allows. */
export type EnvValue = SecretRef | PlainEnv;

/**
 * The names whose value may be written plainly. Every mover that speaks on the wire needs the socket's path, and a
 * path is not a secret; nothing that carries an identity may appear here.
 */
export const PLAIN_ENV = ['TRIBE_SOCKET'] as const;

/** process-compose's `availability.restart` values. */
export const RESTART_POLICIES = ['always', 'on_failure', 'exit_on_failure', 'no'] as const;
export type RestartPolicy = (typeof RESTART_POLICIES)[number];

/** process-compose's `depends_on.<name>.condition` values. */
export const CONDITIONS = [
  'process_started',
  'process_healthy',
  'process_completed',
  'process_completed_successfully',
  'process_log_ready',
] as const;
export type Condition = (typeof CONDITIONS)[number];

/** When a scheduled program runs: exactly one of `cron` (five fields) or `interval` (a Go duration). */
export interface Schedule {
  readonly cron?: string;
  readonly interval?: string;
  readonly timezone?: string;
  readonly run_on_start?: boolean;
}

export interface Restart {
  readonly policy: RestartPolicy;
  readonly backoff_seconds?: number;
  readonly max_restarts?: number;
}

export interface Dependency {
  readonly name: string;
  readonly condition: Condition;
}

/** A readiness check: a command to run, or a URL to get. */
export type Health =
  | { readonly exec: string }
  | { readonly http: { readonly port: number; readonly host?: string; readonly path?: string; readonly scheme?: 'http' | 'https' } };

/** One step of a deploy: a command, and only secrets by reference. */
export interface ServiceDeployCommand {
  readonly command: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, SecretRef>>;
  readonly timeoutMs?: number;
  /**
   * A `check` step that only verifies: it may read what the new release serves, and never restarts the service.
   * Needed only where a service also declares `landing` (#38276, @cto deede311): the landing watch is the single
   * restarter there, so a check that restarts would be a second one.
   */
  readonly verifyOnly?: boolean;
}

/**
 * A service's deploy declaration (#38549, @cto 2026-11-25): this machine's own
 * answer to how the service's version is fetched, built, switched and checked.
 *
 * Written on the entry as `x-hh-deploy`, the extension key process-compose
 * ignores (measured with 1.122.0 --dry-run: a bare `deploy:` key is refused,
 * `x-hh-deploy:` validates). That is what lets the deploy operation take
 * {service, version} and nothing that chooses a command, so holding
 * `deploy:deploy` no longer means holding arbitrary execution.
 */
export interface ServiceDeployDeclaration {
  /** The repository the version must be reachable from: a local path or a URL git can fetch. */
  readonly repo: string;
  /** The declared ref. Reachability is checked against it, never against main by accident. */
  readonly ref: string;
  /** `expand-only` is the only value, and the only one that permits an automatic switch-back. */
  readonly migrations?: 'expand-only';
  readonly build?: ServiceDeployCommand;
  /** Runs on the new release while `current` still points at the old one. */
  readonly before_switch?: ServiceDeployCommand;
  /** Runs after the switch. Its absence is what makes a deploy `switched, unchecked`. */
  readonly check?: ServiceDeployCommand;
  /**
   * How many release folders to keep, current included; or (#38276 Arc B, @cto f5b5ee2b) a command that prints the
   * shas to keep, one per line, beside current and the previous release. A failing keep command prunes nothing.
   */
  readonly keep?: number | ServiceDeployCommand;
  /**
   * Where the releases live, when not in the driver's own state (#38276 Arc B, @cto f5b5ee2b): each release is
   * `<releases>/<sha>` and the link is `<releases>/current`. With it the driver fetches nothing; the declared build
   * makes the release. It needs a keep command, so pruning by commit time never touches such a home.
   */
  readonly releases?: string;
}

/**
 * A deploy-only row (#38276 Arc B, @cto 60968658): a deploy declaration with no process. It lives in the file's
 * top-level `x-hh-deploys:` map, which process-compose ignores (1.124.0 --dry-run, measured), so it never becomes a
 * process; the services listing answers it under `deploys`, never `services`, so no drift, health or landing pass
 * that walks the services ever sees it.
 */
export interface DeployOnlyRecord {
  readonly name: string;
  readonly deployOnly: true;
  readonly deploy: ServiceDeployDeclaration;
  readonly source?: ServiceSource;
  readonly owner?: string;
}

/** What put a service on this machine: the four places one can come from (#38278, @cto b6ff041e). */
export const SOURCE_KINDS = ['file', 'program', 'agent', 'ci'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/**
 * Who a service belongs to: the file, program, agent or CI job that declared
 * it, and its id there. Written on the entry as `x-hh-source`, beside
 * `x-hh-deploy` and for the same reason (process-compose ignores `x-` keys).
 * An entry without one is not ours to prune.
 */
export interface ServiceSource {
  readonly kind: SourceKind;
  readonly id: string;
}

/** One service, as the driver reads it and Hightea sees it. */
export interface ServiceRecord {
  readonly name: string;
  readonly command: string;
  readonly cwd?: string;
  /**
   * The landing this resident is served from (#39156 acceptance A): the deployed link a promotion moves.
   * The watch restarts the resident when the link resolves somewhere new; a service with no landing is ignored.
   */
  readonly landing?: string;
  readonly env?: Readonly<Record<string, EnvValue>>;
  readonly schedule?: Schedule;
  readonly restart?: Restart;
  readonly depends_on?: readonly Dependency[];
  readonly health?: Health;
  readonly deploy?: ServiceDeployDeclaration;
  readonly source?: ServiceSource;
  /** The per-run memory cap: an alarm value and a kill value, read at each check (#39156 C). */
  readonly memory?: ServiceMemory;
  /**
   * The mailbox paged for this service's memory alarm and kill (#39617). The steward sends the incident to this seat,
   * and to `@chief` when the entry declares none, so a memory episode never depends on one configured recipient.
   */
  readonly owner?: string;
  /**
   * The child's own identity (#39156 B): the name the published service declaration lists as this service's child.
   * The wrapper mints a token for it at every start, so the child acts as itself, never as the parent's service row.
   */
  readonly child?: string;
}

/**
 * A put: the name plus the fields it changes. A field left out is left as it
 * is; a field set to `null` is taken off the entry. `command` is required only
 * for a new entry.
 */
export interface ServicePatch {
  readonly name: string;
  readonly command?: string;
  readonly cwd?: string | null;
  readonly landing?: string | null;
  readonly env?: Readonly<Record<string, EnvValue>> | null;
  readonly schedule?: Schedule | null;
  readonly restart?: Restart | null;
  readonly depends_on?: readonly Dependency[] | null;
  readonly health?: Health | null;
  readonly deploy?: ServiceDeployDeclaration | null;
  readonly source?: ServiceSource | null;
  readonly memory?: ServiceMemory | null;
  readonly owner?: string | null;
  readonly child?: string | null;
}

/** The neutral fields, in the order they are written; `list` answers them as the capability list. */
export const FIELDS = ['name', 'command', 'cwd', 'landing', 'env', 'schedule', 'restart', 'depends_on', 'health', 'deploy', 'source', 'memory', 'owner', 'child'] as const;

/** The native key a deploy declaration is written under: process-compose ignores `x-` extensions. */
export const DEPLOY_KEY = 'x-hh-deploy';

/** The native key a service's source is written under, beside the deploy declaration. */
export const SOURCE_KEY = 'x-hh-source';

/** The native key a service's per-run memory cap is written under, beside the deploy declaration and its source. */
export const MEMORY_KEY = 'x-hh-memory';

/**
 * The native key a service's page owner is written under (#39617), beside its source and memory cap. A seat name, not
 * a routing table: an entry without one pages `@chief`.
 */
export const OWNER_KEY = 'x-hh-owner';

/** The top-level key deploy-only rows are written under (#38276 Arc B): process-compose ignores top-level `x-` keys. */
export const DEPLOYS_KEY = 'x-hh-deploys';

/** A seat name as Wire writes it: one `@`-led path of letters, digits, `_`, `.` or `-`. */
const SEAT = /^@[A-Za-z0-9][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*)*$/u;

/** The extension key an entry names its landing under: process-compose ignores `x-` keys, as it does `x-hh-deploy`. */
export const LANDING_KEY = 'x-hh-landing';

/**
 * A per-run memory cap (#39156 acceptance C): the value at which the driver alarms, and the value at which it
 * stops the process. Sizes are a person's spelling - `3G`, `512M`, `1024K` - as host-backup states them.
 */
export interface ServiceMemory {
  readonly alarm: string;
  /**
   * The poll's kill (#39156 C). Required without `max`, refused with it: one cap wins, and for a row the kernel caps
   * the poll never restarts it (#39512, @cto 2026-12-04: "alarm < max is required and the poll kill is refused").
   */
  readonly kill?: string;
  /**
   * The kernel cap (#39512): the row's whole process tree is killed by the cgroup's `memory.max` at this value, and
   * a first sight of the value is what makes the driver write the row's command through `ahpd cgroup exec`. Absent
   * keeps today's behaviour exactly: the poll alarms and kills, and nothing of the kernel's is involved.
   */
  readonly max?: string;
  /** The kernel swap cap. Absent means `0`: a capped row cannot pass its cap through the disk. */
  readonly swapMax?: string;
  /** Whether the kernel kills the row's whole tree together. Absent means yes, as hab's own cap does. */
  readonly oomGroup?: boolean;
}

/** A size as a person writes it: `3G`, `512M`, `1024K`. Powers of 1024, and a bare number is bytes. */
export function bytesOfSize(text: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)\s*([KMGT]?)(?:i?B)?$/iu.exec(text.trim());
  if (match === null) return undefined;
  const scale = { '': 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 }[match[2]!.toUpperCase() as '' | 'K' | 'M' | 'G' | 'T'];
  return Math.round(Number(match[1]) * scale);
}

/** The wrapper's fixed words, after the executable word. */
export const WRAPPER_WORDS = 'secrets exec';

/** A name that is a plain YAML key, a plain shell word and a process-compose name, all at once. */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** `<scope>:<name>`, from characters that need no quoting in the wrapper's argv. */
const REFERENCE = /^[A-Za-z0-9_.-]+:[A-Za-z0-9_./@-]+$/;
const DURATION = /^(?:\d+(?:\.\d+)?(?:ns|us|µs|ms|s|m|h))+$/;
const NON_NEGATIVE = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** Why a patch cannot be written, with the code the caller gets. */
export interface Invalid {
  readonly code: 'INVALID' | 'PLAIN_ENV_VALUE';
  readonly message: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The deploy declaration's fields, in the order a refusal lists them. */
const DEPLOY_KEYS = ['repo', 'ref', 'migrations', 'build', 'before_switch', 'check', 'keep', 'releases'] as const;
/** The steps of a deploy, each one a command. */
const DEPLOY_STEPS = ['build', 'before_switch', 'check'] as const;

/** One deploy step as the record carries it, or the sentence saying why it is not one. */
function readDeployStep(value: unknown, where: string): ServiceDeployCommand | string {
  if (!isObject(value)) return `${where} is an object { command, args?, cwd?, env?, timeoutMs? }`;
  const fields = where === 'check' ? 'command, args, cwd, env, timeoutMs, verify_only' : 'command, args, cwd, env, timeoutMs';
  for (const key of Object.keys(value)) if (!fields.split(', ').includes(key)) return `${where}.${key} is not a step field; the fields are ${fields}`;
  const command = value['command'];
  if (typeof command !== 'string' || command.trim() === '') return `${where}.command is a non-empty string`;
  if (command.includes('{{')) return `${where}.command holds "{{", which process-compose reads as a template`;
  const args = value['args'];
  if (args !== undefined && (!Array.isArray(args) || args.some((one) => typeof one !== 'string' || one.includes('{{')))) {
    return `${where}.args is a list of strings, none holding "{{"`;
  }
  const cwd = value['cwd'];
  if (cwd !== undefined && (typeof cwd !== 'string' || cwd.trim() === '' || cwd.includes('{{'))) return `${where}.cwd is a non-empty path without "{{"`;
  const timeoutMs = value['timeoutMs'];
  if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < 1)) return `${where}.timeoutMs is a whole number of milliseconds`;
  const out: Record<string, unknown> = { command };
  if (args !== undefined) out['args'] = args;
  if (cwd !== undefined) out['cwd'] = cwd;
  if (timeoutMs !== undefined) out['timeoutMs'] = timeoutMs;
  const verifyOnly = value['verify_only'];
  if (verifyOnly !== undefined) {
    if (typeof verifyOnly !== 'boolean') return `${where}.verify_only is true or false`;
    if (where !== 'check') return `${where}.verify_only is only a check field: only a check may be told it verifies and does not restart`;
    if (verifyOnly) out['verifyOnly'] = true;
  }
  const env = value['env'];
  if (env !== undefined) {
    if (!isObject(env)) return `${where}.env is an object of NAME: {"$secret": "<scope>:<name>"}`;
    const refs: Record<string, SecretRef> = {};
    for (const [key, held] of Object.entries(env)) {
      if (!VARIABLE.test(key)) return `${where}.env name "${key}" is not a variable name`;
      const ref = isObject(held) && Object.keys(held).length === 1 ? held['$secret'] : undefined;
      if (typeof ref !== 'string' || !REFERENCE.test(ref)) return `${where}.env ${key} must be a secret reference {"$secret":"<scope>:<name>"}; a plain value is never written to the machine's file`;
      refs[key] = { $secret: ref };
    }
    out['env'] = refs;
  }
  return out as unknown as ServiceDeployCommand;
}

/** One deploy declaration, or the sentence saying why the value is not one. */
export function readDeploy(value: unknown): ServiceDeployDeclaration | string {
  if (!isObject(value)) return 'it is not an object';
  for (const key of Object.keys(value)) {
    if (!(DEPLOY_KEYS as readonly string[]).includes(key)) return `${key} is not a deploy field; the fields are ${DEPLOY_KEYS.join(', ')}`;
  }
  const repo = value['repo'];
  if (typeof repo !== 'string' || repo.trim() === '' || repo.includes('{{')) return 'repo is the repository the version is fetched from: a path or a URL git can fetch';
  const ref = value['ref'];
  if (typeof ref !== 'string' || ref.trim() === '' || ref.includes('{{')) return 'ref is a non-empty ref name';
  const migrations = value['migrations'];
  if (migrations !== undefined && migrations !== 'expand-only') return `migrations knows one value, expand-only; it was given ${String(migrations)}`;
  const keep = value['keep'];
  let keepRead: number | ServiceDeployCommand | undefined;
  if (isObject(keep)) {
    if (keep['env'] !== undefined) return 'keep.env is not taken: a keep command only reads what is in use, and needs no secret';
    const step = readDeployStep(keep, 'keep');
    if (typeof step === 'string') return step;
    keepRead = step;
  }
  else if (keep !== undefined && (typeof keep !== 'number' || !Number.isInteger(keep) || keep < 2 || keep > 60)) {
    return 'keep is a whole number of release folders from 2 to 60 (one kept release is a folder with no way back), or a command { command, args?, cwd?, timeoutMs? } that prints the shas to keep';
  }
  else keepRead = keep;
  const releases = value['releases'];
  if (releases !== undefined && (typeof releases !== 'string' || !releases.startsWith('/') || releases.includes('{{'))) {
    return 'releases is an absolute directory path without "{{": each release is <releases>/<sha>';
  }
  if (releases !== undefined && (keepRead === undefined || typeof keepRead === 'number')) {
    return 'releases needs keep as a command that prints the shas in use: a release home outside the driver is never pruned by commit time';
  }
  const out: Record<string, unknown> = { repo, ref };
  if (migrations !== undefined) out['migrations'] = 'expand-only';
  if (keepRead !== undefined) out['keep'] = keepRead;
  if (releases !== undefined) out['releases'] = releases;
  for (const step of DEPLOY_STEPS) {
    const held = value[step];
    if (held === undefined) continue;
    const read = readDeployStep(held, step);
    if (typeof read === 'string') return read;
    out[step] = read;
  }
  return out as unknown as ServiceDeployDeclaration;
}

/**
 * One deploy-only row from the top-level `x-hh-deploys:` map, or the sentence saying why it is not one. Its fields are
 * the entry keys a process entry would carry for the same facts: `x-hh-deploy` (required), `x-hh-owner`, `x-hh-source`.
 */
export function readDeployOnly(name: string, value: unknown): DeployOnlyRecord | string {
  if (!isObject(value)) return 'it is an object { x-hh-deploy, x-hh-owner?, x-hh-source? }';
  for (const key of Object.keys(value)) {
    if (key !== DEPLOY_KEY && key !== OWNER_KEY && key !== SOURCE_KEY) {
      return `${key} is not a deploy-only row field; the fields are ${DEPLOY_KEY}, ${OWNER_KEY}, ${SOURCE_KEY} (a row with a command is a process: write it under processes:)`;
    }
  }
  if (value[DEPLOY_KEY] === undefined) return `a deploy-only row needs ${DEPLOY_KEY}`;
  const deploy = readDeploy(value[DEPLOY_KEY]);
  if (typeof deploy === 'string') return `${DEPLOY_KEY}: ${deploy}`;
  const out: { name: string; deployOnly: true; deploy: ServiceDeployDeclaration; source?: ServiceSource; owner?: string } = { name, deployOnly: true, deploy };
  if (value[OWNER_KEY] !== undefined) {
    const owner = readOwner(value[OWNER_KEY]);
    if ('why' in owner) return `${OWNER_KEY}: ${owner.why}`;
    out.owner = owner.owner;
  }
  if (value[SOURCE_KEY] !== undefined) {
    const source = readSource(value[SOURCE_KEY]);
    if (typeof source === 'string') return `${SOURCE_KEY}: ${source}`;
    out.source = source;
  }
  return out;
}

/** One page owner, or the sentence saying why the value is not one. */
export function readOwner(value: unknown): { owner: string } | { why: string } {
  if (typeof value !== 'string') return { why: 'it is a seat name such as "@dev/10"' };
  if (value.includes('{{')) return { why: 'it holds "{{", which process-compose reads as a template' };
  if (!SEAT.test(value)) return { why: 'it is a seat name such as "@dev/10": one @, then letters, digits, "_", "." or "-"' };
  return { owner: value };
}

/** One source, or the sentence saying why the value is not one. */
export function readSource(value: unknown): ServiceSource | string {
  if (!isObject(value)) return 'it is an object { kind, id }';
  for (const key of Object.keys(value)) if (key !== 'kind' && key !== 'id') return `${key} is not a source field; the fields are kind, id`;
  const kind = value['kind'];
  if (!(SOURCE_KINDS as readonly unknown[]).includes(kind)) return `kind must be one of ${SOURCE_KINDS.join(', ')}`;
  const id = value['id'];
  if (typeof id !== 'string' || id.trim() === '') return 'id is a non-empty string';
  if (id.includes('{{')) return 'id holds "{{", which process-compose reads as a template';
  return { kind: kind as SourceKind, id };
}

/** Fields whose text a shell or a program reads, so a line break or a tab in it means something; both are written escaped. */
const COMMAND_TEXT: ReadonlySet<string> = new Set(['command', 'exec', 'args']);
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
/** What no text in the file may hold: every control character but a tab and a line break, and the three line ends `yaml` does not know. */
export const UNWRITABLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/u;

/**
 * The first text in a put that holds a control character, as a sentence naming its field (hh #48748). U+0085, U+2028
 * and U+2029 count: process-compose ends a line on them where the parser this driver checks its own edit with does
 * not, so text after one could be read there as another service with a command of its own.
 */
export function controlText(value: unknown, where = '', inCommand = false): string | undefined {
  if (typeof value === 'string') {
    if (!(inCommand ? UNWRITABLE : CONTROL).test(value)) return undefined;
    return `${where || 'the text'} holds a control character or a special line break, which could be read as another line of the services file`;
  }
  if (Array.isArray(value)) {
    for (const one of value) { const wrong = controlText(one, where, inCommand); if (wrong) return wrong; }
    return undefined;
  }
  if (!isObject(value)) return undefined;
  for (const [key, held] of Object.entries(value)) {
    if (CONTROL.test(key)) return `a field name${where === '' ? '' : ` in ${where}`} holds a control character or a special line break`;
    const wrong = controlText(held, where === '' ? key : `${where}.${key}`, COMMAND_TEXT.has(key));
    if (wrong) return wrong;
  }
  return undefined;
}

/**
 * Whether a patch is one the driver will write, or the first reason it is not.
 *
 * Every refusal names the field. A plain `env` value is refused on its own
 * code, by key, and its value is never echoed: it is very likely the secret.
 * `{{` is refused in any string because process-compose would template it,
 * and the entry would then read back as one the driver cannot edit.
 */
export function checkPatch(patch: unknown): Invalid | undefined {
  const bad = (message: string): Invalid => ({ code: 'INVALID', message });
  if (!isObject(patch)) return bad('a service must be an object');
  for (const key of Object.keys(patch)) {
    if (!(FIELDS as readonly string[]).includes(key)) return bad(`"${key}" is not a service field; the fields are ${FIELDS.join(', ')}`);
  }
  const unsafe = controlText(patch);
  if (unsafe !== undefined) return bad(unsafe);
  const { name, command, cwd, landing, env, schedule, restart, depends_on: depends, health, deploy, source, memory, owner, child } = patch;
  if (typeof name !== 'string' || !SAFE_NAME.test(name)) return bad('name must be letters, digits, "_", "." or "-", starting with a letter or digit');
  const text = (field: string, value: unknown): Invalid | undefined => {
    if (typeof value !== 'string' || value.trim() === '') return bad(`${field} must be a non-empty string`);
    if (value.includes('{{')) return bad(`${field} holds "{{", which process-compose reads as a template`);
    return undefined;
  };
  if (command !== undefined) { const wrong = text('command', command); if (wrong) return wrong; }
  if (cwd !== undefined && cwd !== null) { const wrong = text('cwd', cwd); if (wrong) return wrong; }
  if (landing !== undefined && landing !== null) { const wrong = text('landing', landing); if (wrong) return wrong; }
  if (env !== undefined && env !== null) {
    if (!isObject(env)) return bad('env must be an object of NAME: {"$secret": "<scope>:<name>"}');
    for (const [key, value] of Object.entries(env)) {
      if (!VARIABLE.test(key)) return bad(`env name "${key}" is not a variable name`);
      const ref = isObject(value) && Object.keys(value).length === 1 ? value['$secret'] : undefined;
      const plain = isObject(value) && Object.keys(value).length === 1 ? value['plain'] : undefined;
      if (plain !== undefined) {
        if (!(PLAIN_ENV as readonly string[]).includes(key)) return { code: 'PLAIN_ENV_VALUE', message: `env ${key} may not be a plain value: only ${PLAIN_ENV.join(', ')} may be written plainly, and every other name must be {"$secret":"<scope>:<name>"}` };
        if (typeof plain !== 'string' || plain.trim() === '') return bad(`env ${key}: plain is a non-empty string`);
        if (plain.includes('{{')) return bad(`env ${key}: plain holds "{{", which process-compose reads as a template`);
        if (/[\s'"]/u.test(plain)) return bad(`env ${key}: plain holds a space or a quote, which the wrapper's line cannot carry`);
        continue;
      }
      if (typeof ref !== 'string') {
        return { code: 'PLAIN_ENV_VALUE', message: `env ${key} must be a secret reference {"$secret":"<scope>:<name>"}; a plain value is never written to the machine's file` };
      }
      if (!REFERENCE.test(ref)) return bad(`env ${key}: "${ref}" is not a reference of the form <scope>:<name>`);
    }
  }
  if (schedule !== undefined && schedule !== null) {
    if (!isObject(schedule)) return bad('schedule must be an object');
    for (const key of Object.keys(schedule)) {
      if (!['cron', 'interval', 'timezone', 'run_on_start'].includes(key)) return bad(`schedule.${key} is not a schedule field`);
    }
    const { cron, interval, timezone, run_on_start: onStart } = schedule;
    if ((cron === undefined) === (interval === undefined)) return bad('schedule needs exactly one of cron or interval');
    if (cron !== undefined && (typeof cron !== 'string' || cron.trim().split(/\s+/).length !== 5)) return bad('schedule.cron must be five cron fields');
    if (interval !== undefined && (typeof interval !== 'string' || !DURATION.test(interval))) return bad('schedule.interval must be a duration such as 90s, 5m or 1h30m');
    if (timezone !== undefined && (typeof timezone !== 'string' || timezone === '')) return bad('schedule.timezone must be a non-empty string');
    if (onStart !== undefined && typeof onStart !== 'boolean') return bad('schedule.run_on_start must be true or false');
  }
  if (restart !== undefined && restart !== null) {
    if (!isObject(restart)) return bad('restart must be an object');
    for (const key of Object.keys(restart)) {
      if (!['policy', 'backoff_seconds', 'max_restarts'].includes(key)) return bad(`restart.${key} is not a restart field`);
    }
    if (!(RESTART_POLICIES as readonly unknown[]).includes(restart['policy'])) return bad(`restart.policy must be one of ${RESTART_POLICIES.join(', ')}`);
    if (restart['backoff_seconds'] !== undefined && !NON_NEGATIVE(restart['backoff_seconds'])) return bad('restart.backoff_seconds must be a whole number of seconds');
    if (restart['max_restarts'] !== undefined && !NON_NEGATIVE(restart['max_restarts'])) return bad('restart.max_restarts must be a whole number');
  }
  if (depends !== undefined && depends !== null) {
    if (!Array.isArray(depends)) return bad('depends_on must be a list of {name, condition}');
    const seen = new Set<string>();
    for (const one of depends as unknown[]) {
      if (!isObject(one) || typeof one['name'] !== 'string' || !SAFE_NAME.test(one['name'])) return bad('depends_on: each entry needs a service name');
      if (!(CONDITIONS as readonly unknown[]).includes(one['condition'])) return bad(`depends_on ${one['name']}: condition must be one of ${CONDITIONS.join(', ')}`);
      if (seen.has(one['name'])) return bad(`depends_on names ${one['name']} twice`);
      seen.add(one['name']);
    }
  }
  if (health !== undefined && health !== null) {
    if (!isObject(health) || Object.keys(health).length !== 1) return bad('health must be {exec: "<command>"} or {http: {port, host?, path?, scheme?}}');
    if ('exec' in health) { const wrong = text('health.exec', health['exec']); if (wrong) return wrong; }
    else if (isObject(health['http'])) {
      const http = health['http'];
      for (const key of Object.keys(http)) {
        if (!['port', 'host', 'path', 'scheme'].includes(key)) return bad(`health.http.${key} is not an http check field`);
      }
      const port = http['port'];
      if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return bad('health.http.port must be a port number');
      for (const key of ['host', 'path'] as const) {
        if (http[key] !== undefined) { const wrong = text(`health.http.${key}`, http[key]); if (wrong) return wrong; }
      }
      if (http['scheme'] !== undefined && http['scheme'] !== 'http' && http['scheme'] !== 'https') return bad('health.http.scheme must be http or https');
    }
    else return bad('health must be {exec: "<command>"} or {http: {port, host?, path?, scheme?}}');
  }
  if (deploy !== undefined && deploy !== null) {
    const read = readDeploy(deploy);
    if (typeof read === 'string') return bad(`deploy: ${read}`);
  }
  if (source !== undefined && source !== null) {
    const read = readSource(source);
    if (typeof read === 'string') return bad(`source: ${read}`);
  }
  if (memory !== undefined && memory !== null) {
    if (!isObject(memory)) return bad('memory must be {alarm: "<size>", kill?: "<size>", max?: "<size>", swapMax?: "<size>", oomGroup?: true|false}');
    const unknown = Object.keys(memory).filter((key) => !['alarm', 'kill', 'max', 'swapMax', 'oomGroup'].includes(key));
    if (unknown.length > 0) return bad(`memory does not take ${unknown.join(', ')} (it takes alarm, kill, max, swapMax, oomGroup)`);
    if (memory['alarm'] === undefined) return bad('memory needs an alarm value, with or without a kernel max');
    for (const key of ['alarm', 'kill', 'max', 'swapMax'] as const) {
      if (memory[key] === undefined) continue;
      const size = text(`memory.${key}`, memory[key]);
      if (size) return size;
      if (bytesOfSize(memory[key] as string) === undefined) return bad(`memory.${key} is not a size such as 3G, 512M or 1024K`);
    }
    if (memory['oomGroup'] !== undefined && typeof memory['oomGroup'] !== 'boolean') return bad('memory.oomGroup is not true or false');
    if (memory['max'] === undefined) {
      // Without a kernel cap the poll is the only killer, so it needs its kill value, and the kernel-only fields have
      // nothing that would read them - refused rather than accepted as words no code acts on.
      if (memory['kill'] === undefined) return bad('memory needs a kill value when it has no kernel max: the poll is the only killer');
      if (memory['swapMax'] !== undefined) return bad('memory.swapMax is only enforced with memory.max; without it the swap cap would never be written');
      if (memory['oomGroup'] !== undefined) return bad('memory.oomGroup is only enforced with memory.max; without it nothing would group the kill');
    }
    else {
      // One cap wins (@cto 2026-12-04): the kernel kills the tree at `memory.max`, and the poll's own kill is refused
      // for the same row rather than left armed as a second, slower killer the kernel would always beat.
      if (memory['kill'] !== undefined) {
        return bad(`memory declares both max (${memory['max'] as string}) and kill (${memory['kill'] as string}): the kernel's cap is the row's killer, so its poll kill is refused and must be left out`);
      }
      const max = bytesOfSize(memory['max'] as string)!;
      const alarm = bytesOfSize(memory['alarm'] as string)!;
      if (max <= 0) return bad('memory.max is zero: the kernel would kill the row on its first allocation');
      // Strict: an alarm at exactly the cap could only arrive with the kill, so it would never page anything.
      if (alarm >= max) return bad(`memory.alarm (${String(alarm)} bytes) is not below memory.max (${String(max)} bytes), so the alarm could never page before the kernel killed the row`);
    }
  }
  if (owner !== undefined && owner !== null) {
    const read = readOwner(owner);
    if ('why' in read) return bad(`owner: ${read.why}`);
  }
  if (child !== undefined && child !== null) {
    if (typeof child !== 'string') return bad('child must be the name the service declaration lists');
    const wrong = text('child', child);
    if (wrong) return wrong;
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/u.test(child)) return bad('child must be the name the service declaration lists: letters, digits, "_", "." or "-"');
  }
  return undefined;
}

/** A patch laid over the record it changes (or over nothing, for a new entry). */
export function applyPatch(before: ServiceRecord | undefined, patch: ServicePatch): ServiceRecord {
  const merged: Record<string, unknown> = { ...(before ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  if (isObject(merged['env']) && Object.keys(merged['env']).length === 0) delete merged['env'];
  if (Array.isArray(merged['depends_on']) && merged['depends_on'].length === 0) delete merged['depends_on'];
  return merged as unknown as ServiceRecord;
}

const quoteWord = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** The words a capped row's command carries after the launcher: bytes, never a person's spelling. */
export function cgroupWords(memory: ServiceMemory): string {
  const max = bytesOfSize(memory.max ?? '');
  if (max === undefined) throw new Error('cgroupWords was called for a row with no memory.max');
  const swap = memory.swapMax === undefined ? 0 : bytesOfSize(memory.swapMax);
  if (swap === undefined) throw new Error(`memory.swapMax "${String(memory.swapMax)}" is not a size`);
  const group = memory.oomGroup === undefined ? true : memory.oomGroup;
  return `--max ${String(max)} --swap-max ${String(swap)} --oom-group ${group ? '1' : '0'}`;
}

/**
 * The native `command` for a neutral command, its references, its child identity and its kernel cap (#39512).
 *
 * A row with no secrets and no child is its own command, as before. The secrets wrapper is still written exactly as
 * it was; a kernel cap is written OUTSIDE it, so the cap's launcher starts the secrets wrapper as its program and
 * the whole tree - wrapper, shell, program, grandchildren - is one leaf.
 */
export function nativeCommand(
  name: string,
  command: string,
  env: Readonly<Record<string, EnvValue>> | undefined,
  child?: string,
  memory?: ServiceMemory,
): string {
  const refs = Object.entries(env ?? {});
  const wrapped = refs.length === 0 && child === undefined
    ? command
    : `${ownWrapperExecutable()} ${WRAPPER_WORDS} ${name}${refs.map(([key, value]) => ('$secret' in value ? ` --env ${key}=${value.$secret}` : ` --set ${key}=${value.plain}`)).join('')}${child === undefined ? '' : ` --child ${child}`} -- ${quoteWord(command)}`;
  if (memory?.max === undefined) return wrapped;
  return `${ownWrapperExecutable()} cgroup exec ${name} ${cgroupWords(memory)} -- ${quoteWord(wrapped)}`;
}

/** A launcher line the driver wrote, peeled off the command it starts. */
const CGROUP_LINE = /^(?:ahpd|\/\S*\/bin\/ahpd) cgroup exec (\S+) --max (\d+) --swap-max (\d+) --oom-group (0|1) -- '((?:[^']|'\\'')*)'$/;

/** The launcher's words as a record's cap, or why the line is not one this driver writes. */
function cgroupCap(name: string, native: string): { readonly inner: string; readonly max: string; readonly swapMax: string; readonly oomGroup: boolean } | string {
  const match = CGROUP_LINE.exec(native);
  if (match === null) return 'its cgroup launcher is not in the form the driver writes';
  if (match[1] !== name) return `its cgroup launcher names the service ${match[1]}`;
  const max = Number(match[2]);
  const swap = Number(match[3]);
  if (!Number.isSafeInteger(max) || max <= 0) return 'its cgroup launcher names no positive memory.max';
  return { inner: (match[5] ?? '').replace(/'\\''/g, `'`), max: String(max), swapMax: String(swap), oomGroup: match[4] === '1' };
}

const WRAPPED = /^(?:ahpd|\/\S*\/bin\/ahpd) secrets exec (\S+)((?: --env [A-Za-z_][A-Za-z0-9_]*=\S+)*)((?: --set [A-Za-z_][A-Za-z0-9_]*=\S+)*)(?: --child ([A-Za-z0-9][A-Za-z0-9_.-]*))? -- '((?:[^']|'\\'')*)'$/;

/** The neutral command, references and child a native command carries, or why it is not the wrapper the driver writes. */
function neutralCommand(name: string, native: string): { command: string; env?: Record<string, EnvValue>; child?: string; cgroup?: { max: string; swapMax: string; oomGroup: boolean } } | string {
  // A kernel cap is written outside every other wrapper, so it is peeled first and the rest read as it always was.
  let rest = native;
  let cgroup: { max: string; swapMax: string; oomGroup: boolean } | undefined;
  if (/(?:^|\s)(?:ahpd|\/\S*\/bin\/ahpd) cgroup exec /u.test(native)) {
    const peeled = cgroupCap(name, native);
    if (typeof peeled === 'string') return `its command uses the cgroup launcher in a form the driver does not write: ${peeled}`;
    cgroup = { max: peeled.max, swapMax: peeled.swapMax, oomGroup: peeled.oomGroup };
    rest = peeled.inner;
  }
  const withCap = (read: { command: string; env?: Record<string, EnvValue>; child?: string }) => (cgroup === undefined ? read : { ...read, cgroup });
  if (!isWrapperCommand(rest)) return withCap({ command: rest });
  const match = WRAPPED.exec(rest);
  if (!match) return 'its command uses the secrets wrapper in a form the driver does not write';
  if (match[1] !== name) return `its secrets wrapper names the service ${match[1]}`;
  const env: Record<string, EnvValue> = {};
  for (const [, key, ref] of (match[2] ?? '').matchAll(/ --env ([A-Za-z_][A-Za-z0-9_]*)=(\S+)/g)) {
    if (!REFERENCE.test(ref!)) return `its secrets wrapper names "${ref}", which is not a reference`;
    env[key!] = { $secret: ref! };
  }
  for (const [, key, plain] of (match[3] ?? '').matchAll(/ --set ([A-Za-z_][A-Za-z0-9_]*)=(\S+)/g)) {
    if (!(PLAIN_ENV as readonly string[]).includes(key!)) return `its secrets wrapper sets ${key} plainly, and only ${PLAIN_ENV.join(', ')} may be written that way`;
    env[key!] = { plain: plain! };
  }
  return withCap({
    command: (match[5] ?? '').replace(/'\\''/g, `'`),
    env,
    ...(match[4] === undefined ? {} : { child: match[4] }),
  });
}

/**
 * The neutral record of one process-compose entry, or the reason the driver
 * cannot read it faithfully (which makes it read-only).
 *
 * `entry` is the entry as plain data. Only the neutral fields are read; any
 * other key is native and is left to process-compose.
 */
export function fromNative(name: string, entry: unknown): ServiceRecord | string {
  if (!isObject(entry)) return 'it is not a mapping';
  if (entry['extends'] !== undefined) return 'it uses extends';
  if (entry['vars'] !== undefined) return 'it uses vars templating';
  for (const key of ['entrypoint', 'args', 'executable']) {
    if (entry[key] !== undefined) return `it uses ${key}`;
  }
  if (typeof entry['command'] !== 'string') return 'it has no command string';
  if (JSON.stringify(entry).includes('{{')) return 'it uses templated values';
  const command = neutralCommand(name, entry['command']);
  if (typeof command === 'string') return command;
  if (command.env === undefined && JSON.stringify(entry['environment'] ?? null).includes('$secret')) {
    return 'it uses $secret without the ahpd secrets wrapper';
  }
  const record: Record<string, unknown> = { name, command: command.command };
  if (command.env !== undefined && Object.keys(command.env).length > 0) record['env'] = command.env;
  if (command.child !== undefined) record['child'] = command.child;

  const cwd = entry['working_dir'];
  if (cwd !== undefined && cwd !== null) {
    if (typeof cwd !== 'string') return 'its working_dir is not a string';
    record['cwd'] = cwd;
  }

  const landing = entry[LANDING_KEY];
  if (landing !== undefined && landing !== null) {
    if (typeof landing !== 'string' || landing === '') return `its ${LANDING_KEY} is not a path`;
    record['landing'] = landing;
  }

  const schedule = entry['schedule'];
  if (schedule !== undefined && schedule !== null) {
    if (!isObject(schedule)) return 'its schedule is not a mapping';
    if (schedule['cron'] !== undefined && schedule['interval'] !== undefined) return 'its schedule sets both cron and interval';
    const out: Record<string, unknown> = {};
    for (const key of ['cron', 'interval', 'timezone'] as const) {
      if (schedule[key] === undefined) continue;
      if (typeof schedule[key] !== 'string') return `its schedule.${key} is not a string`;
      out[key] = schedule[key];
    }
    if (schedule['run_on_start'] !== undefined) {
      if (typeof schedule['run_on_start'] !== 'boolean') return 'its schedule.run_on_start is not true or false';
      out['run_on_start'] = schedule['run_on_start'];
    }
    if (out['cron'] === undefined && out['interval'] === undefined) return 'its schedule has neither cron nor interval';
    record['schedule'] = out;
  }

  const availability = entry['availability'];
  if (availability !== undefined && availability !== null) {
    if (!isObject(availability)) return 'its availability is not a mapping';
    const { restart, backoff_seconds: backoff, max_restarts: most } = availability;
    if (restart !== undefined || backoff !== undefined || most !== undefined) {
      if (restart === undefined) return 'its availability sets backoff or max_restarts without restart';
      if (!(RESTART_POLICIES as readonly unknown[]).includes(restart)) return `its availability.restart "${String(restart)}" is not one the driver knows`;
      if (backoff !== undefined && !NON_NEGATIVE(backoff)) return 'its availability.backoff_seconds is not a whole number';
      if (most !== undefined && !NON_NEGATIVE(most)) return 'its availability.max_restarts is not a whole number';
      record['restart'] = {
        policy: restart,
        ...(backoff === undefined ? {} : { backoff_seconds: backoff }),
        ...(most === undefined ? {} : { max_restarts: most }),
      };
    }
  }

  const depends = entry['depends_on'];
  if (depends !== undefined && depends !== null) {
    if (!isObject(depends)) return 'its depends_on is not a mapping';
    const out: Dependency[] = [];
    for (const [other, how] of Object.entries(depends)) {
      const condition = isObject(how) ? how['condition'] : undefined;
      if (!(CONDITIONS as readonly unknown[]).includes(condition)) return `its depends_on.${other} has no condition the driver knows`;
      out.push({ name: other, condition: condition as Condition });
    }
    if (out.length > 0) record['depends_on'] = out;
  }

  const probe = entry['readiness_probe'];
  if (probe !== undefined && probe !== null) {
    if (!isObject(probe)) return 'its readiness_probe is not a mapping';
    const exec = probe['exec'];
    const http = probe['http_get'];
    if (exec !== undefined && http !== undefined) return 'its readiness_probe sets both exec and http_get';
    if (isObject(exec) && typeof exec['command'] === 'string') record['health'] = { exec: exec['command'] };
    else if (isObject(http)) {
      if (http['num_port'] !== undefined) return 'its readiness_probe uses num_port';
      const port = typeof http['port'] === 'string' && /^\d+$/.test(http['port']) ? Number(http['port']) : http['port'];
      if (typeof port !== 'number' || !Number.isInteger(port)) return 'its readiness_probe.http_get.port is not a port number';
      const out: Record<string, unknown> = { port };
      for (const key of ['host', 'path', 'scheme'] as const) {
        if (http[key] === undefined) continue;
        if (typeof http[key] !== 'string') return `its readiness_probe.http_get.${key} is not a string`;
        out[key] = http[key];
      }
      if (out['scheme'] !== undefined && out['scheme'] !== 'http' && out['scheme'] !== 'https') return 'its readiness_probe.http_get.scheme is not http or https';
      record['health'] = { http: out };
    }
    else return 'its readiness_probe is neither an exec command nor an http_get';
  }

  const deployed = entry[DEPLOY_KEY];
  if (deployed !== undefined && deployed !== null) {
    const read = readDeploy(deployed);
    if (typeof read === 'string') return `its ${DEPLOY_KEY} is not a declaration the driver knows: ${read}`;
    record['deploy'] = read;
  }

  const source = entry[SOURCE_KEY];
  if (source !== undefined && source !== null) {
    const read = readSource(source);
    if (typeof read === 'string') return `its ${SOURCE_KEY} is not a source the driver knows: ${read}`;
    record['source'] = read;
  }

  const owner = entry[OWNER_KEY];
  if (owner !== undefined && owner !== null) {
    const read = readOwner(owner);
    if ('why' in read) return `its ${OWNER_KEY} is not a page owner the driver knows: ${read.why}`;
    record['owner'] = read.owner;
  }

  const cap = entry[MEMORY_KEY];
  // #39512: a kernel cap is declared once, in x-hh-memory, and written twice - the declaration and the launcher
  // line it makes. The two must agree, or the row is read-only: a cap that says one thing and runs another is the
  // one state where guessing would leave a row uncapped while it reads as capped.
  const declaredCgroup = command.cgroup;
  if (cap !== undefined && cap !== null) {
    if (!isObject(cap)) return `its ${MEMORY_KEY} is not a mapping`;
    const alarm = cap['alarm'];
    const kill = cap['kill'];
    if (typeof alarm !== 'string') return `its ${MEMORY_KEY} alarm is not a string`;
    if (kill !== undefined && typeof kill !== 'string') return `its ${MEMORY_KEY} kill is not a string`;
    const max = cap['max'];
    const swapMax = cap['swapMax'];
    const oomGroup = cap['oomGroup'];
    if (max !== undefined && (typeof max !== 'string' || bytesOfSize(max) === undefined)) return `its ${MEMORY_KEY} max is not a size`;
    if (swapMax !== undefined && (typeof swapMax !== 'string' || bytesOfSize(swapMax) === undefined)) return `its ${MEMORY_KEY} swapMax is not a size`;
    if (oomGroup !== undefined && typeof oomGroup !== 'boolean') return `its ${MEMORY_KEY} oomGroup is not true or false`;
    if (bytesOfSize(alarm) === undefined) return `its ${MEMORY_KEY} alarm is not a size`;
    if (typeof kill === 'string' && bytesOfSize(kill) === undefined) return `its ${MEMORY_KEY} kill is not a size`;
    // The same two rules the put enforces, read back: one killer, and an alarm below the kernel's cap (#39512).
    if (typeof max === 'string' && kill !== undefined) return `its ${MEMORY_KEY} declares both max and kill; the kernel's cap is the row's killer, so its poll kill is refused`;
    if (typeof max !== 'string' && kill === undefined) return `its ${MEMORY_KEY} declares neither max nor kill, so nothing would stop the row`;
    if (typeof max === 'string' && bytesOfSize(alarm)! >= bytesOfSize(max)!) return `its ${MEMORY_KEY} alarm is not below its max, so the alarm could never page before the kernel killed the row`;
    const memory: Record<string, unknown> = { alarm, ...(typeof kill === 'string' ? { kill } : {}) };
    if (typeof max === 'string') memory['max'] = max;
    if (typeof swapMax === 'string') memory['swapMax'] = swapMax;
    if (typeof oomGroup === 'boolean') memory['oomGroup'] = oomGroup;
    record['memory'] = memory;
    if (typeof max === 'string' && declaredCgroup === undefined) {
      return `its ${MEMORY_KEY} declares max ${max} but its command does not run through the cgroup launcher, so the cap would never be enforced`;
    }
    if (typeof max === 'string' && declaredCgroup !== undefined) {
      const wanted = { max: String(bytesOfSize(max)), swapMax: String(typeof swapMax === 'string' ? bytesOfSize(swapMax) : 0), oomGroup: typeof oomGroup === 'boolean' ? oomGroup : true };
      if (declaredCgroup.max !== wanted.max || declaredCgroup.swapMax !== wanted.swapMax || declaredCgroup.oomGroup !== wanted.oomGroup) {
        return `its command's cgroup launcher (${declaredCgroup.max} bytes${declaredCgroup.oomGroup ? ', group kill' : ''}) does not match its ${MEMORY_KEY} (${wanted.max} bytes${wanted.oomGroup ? ', group kill' : ''})`;
      }
    }
  }
  if (declaredCgroup !== undefined && cap === undefined) {
    return `its command runs through the cgroup launcher but the entry declares no ${MEMORY_KEY}, so the cap it runs under is not the row's own`;
  }
  const read = record as unknown as ServiceRecord;
  const conflict = landingConflict(read);
  if (conflict !== undefined) return conflict;
  return read;
}

/**
 * #38276 (@cto deede311): one restarter per service per promotion.
 *
 * On process-compose the landing watch restarts a resident whose landing moved. A deploy's `check` step that also
 * restarts would be a second restarter for the same promotion, so an entry naming both is refused by name unless
 * the check declares `verify_only: true`. A deploy with no `check` step restarts nothing and is allowed.
 */
export function landingConflict(record: ServiceRecord): string | undefined {
  if (record.landing === undefined) return undefined;
  const check = record.deploy?.check;
  if (check === undefined || check.verifyOnly === true) return undefined;
  return `"${record.name}" declares both ${LANDING_KEY} and an ${DEPLOY_KEY} whose check restarts: the landing watch is the single restarter on process-compose, so the deploy's check must say verify_only: true, or the entry drops one of the two (one restarter per service per promotion, #38276)`;
}

/** Remove the native subtree at this path. */
export const REMOVE = Symbol('remove');
/** A native value: a scalar, or (for a new key) a mapping of them. */
export type NativeValue = string | number | boolean | readonly string[];
/** One native change: a path under the entry, and the scalar it becomes or REMOVE. */
export type NativeChange = readonly [readonly string[], NativeValue | typeof REMOVE];

/** The same plain JSON with every mapping's keys sorted, so its order cannot spell a difference that is not one. */
const ordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(ordered);
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = ordered((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
};

/**
 * Structural equality over the plain JSON a record is made of. A mapping's key order is not part of that data: a
 * record built by laying a patch over an entry carries the patch's order, while the same record read back from the
 * file carries the declared field order, so comparing serializations refused every `hightea service add --patch`
 * whose patch named a field before `name` as "did not read back as the record" (#38899). Arrays keep their order:
 * `depends_on` and a command's arguments mean the order they are written in.
 */
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

/**
 * The native changes that turn the entry `before` describes into `after`.
 *
 * Only a neutral field whose value differs contributes, and only the native
 * keys that field owns: `max_concurrent` beside a schedule, `exit_on_end`
 * beside a restart policy or the probe's timing beside its check are native
 * and are never named here, so they stay as they are. Taking a whole field off
 * (`schedule`, `health`, `depends_on`) removes its native key; a restart policy
 * removes only its own three keys.
 */
export function nativeChanges(before: ServiceRecord | undefined, after: ServiceRecord): NativeChange[] {
  const out: NativeChange[] = [];
  const changed = (field: keyof ServiceRecord): boolean => before === undefined || !same(before[field], after[field]);
  const leaf = (path: string[], value: NativeValue | undefined): void => { out.push([path, value === undefined ? REMOVE : value]); };

  if (changed('command') || changed('env') || changed('child') || changed('memory')) leaf(['command'], nativeCommand(after.name, after.command, after.env, after.child, after.memory));
  if (changed('cwd')) leaf(['working_dir'], after.cwd);
  if (changed('landing')) leaf([LANDING_KEY], after.landing);
  if (changed('restart')) {
    leaf(['availability', 'restart'], after.restart?.policy);
    leaf(['availability', 'backoff_seconds'], after.restart?.backoff_seconds);
    leaf(['availability', 'max_restarts'], after.restart?.max_restarts);
  }
  if (changed('depends_on')) {
    if (after.depends_on === undefined) leaf(['depends_on'], undefined);
    else {
      const keep = new Set(after.depends_on.map((one) => one.name));
      for (const gone of before?.depends_on ?? []) if (!keep.has(gone.name)) leaf(['depends_on', gone.name], undefined);
      for (const one of after.depends_on) leaf(['depends_on', one.name, 'condition'], one.condition);
    }
  }
  if (changed('health')) {
    const health = after.health;
    if (health === undefined) leaf(['readiness_probe'], undefined);
    else if ('exec' in health) {
      leaf(['readiness_probe', 'http_get'], undefined);
      leaf(['readiness_probe', 'exec', 'command'], health.exec);
    }
    else {
      leaf(['readiness_probe', 'exec'], undefined);
      leaf(['readiness_probe', 'http_get', 'host'], health.http.host);
      leaf(['readiness_probe', 'http_get', 'port'], health.http.port);
      leaf(['readiness_probe', 'http_get', 'path'], health.http.path);
      leaf(['readiness_probe', 'http_get', 'scheme'], health.http.scheme);
    }
  }
  out.push(...declarationChanges(before, after));
  if (changed('memory')) {
    if (after.memory === undefined) leaf([MEMORY_KEY], undefined);
    else {
      leaf([MEMORY_KEY, 'alarm'], after.memory.alarm);
      leaf([MEMORY_KEY, 'kill'], after.memory.kill);
      leaf([MEMORY_KEY, 'max'], after.memory.max);
      leaf([MEMORY_KEY, 'swapMax'], after.memory.swapMax);
      leaf([MEMORY_KEY, 'oomGroup'], after.memory.oomGroup);
    }
  }
  if (changed('schedule')) {
    const schedule = after.schedule;
    if (schedule === undefined) leaf(['schedule'], undefined);
    else {
      leaf(['schedule', 'cron'], schedule.cron);
      leaf(['schedule', 'interval'], schedule.interval);
      leaf(['schedule', 'timezone'], schedule.timezone);
      leaf(['schedule', 'run_on_start'], schedule.run_on_start);
    }
  }
  return out;
}

/** The keys a process entry and a deploy-only row both carry, spelled the same in both (#38276 Arc B). */
type Declared = Pick<ServiceRecord, 'deploy' | 'source' | 'owner'>;

/**
 * The native changes for `x-hh-deploy`, `x-hh-source` and `x-hh-owner`: one writer for a process entry's
 * declaration and a deploy-only row (#38276 Arc B, @cto 82511412), so the two are never spelled two ways.
 */
export function declarationChanges(before: Declared | undefined, after: Declared): NativeChange[] {
  const out: NativeChange[] = [];
  const changed = (field: keyof Declared): boolean => before === undefined || !same(before[field], after[field]);
  const leaf = (path: string[], value: NativeValue | undefined): void => { out.push([path, value === undefined ? REMOVE : value]); };
  if (changed('deploy')) {
    const deploy = after.deploy;
    if (deploy === undefined) leaf([DEPLOY_KEY], undefined);
    else {
      leaf([DEPLOY_KEY, 'repo'], deploy.repo);
      leaf([DEPLOY_KEY, 'ref'], deploy.ref);
      leaf([DEPLOY_KEY, 'migrations'], deploy.migrations);
      const keep = deploy.keep;
      if (keep === undefined || typeof keep === 'number') leaf([DEPLOY_KEY, 'keep'], keep);
      else {
        // #38276 Arc B: a keep command; a number written before is taken off first, so the key can become a map.
        if (typeof before?.deploy?.keep === 'number') leaf([DEPLOY_KEY, 'keep'], undefined);
        leaf([DEPLOY_KEY, 'keep', 'command'], keep.command);
        leaf([DEPLOY_KEY, 'keep', 'args'], keep.args);
        leaf([DEPLOY_KEY, 'keep', 'cwd'], keep.cwd);
        leaf([DEPLOY_KEY, 'keep', 'timeoutMs'], keep.timeoutMs);
      }
      leaf([DEPLOY_KEY, 'releases'], deploy.releases);
      for (const step of DEPLOY_STEPS) {
        const held = deploy[step];
        const at = [DEPLOY_KEY, step];
        if (held === undefined) { leaf(at, undefined); continue; }
        leaf([...at, 'command'], held.command);
        leaf([...at, 'args'], held.args);
        leaf([...at, 'cwd'], held.cwd);
        leaf([...at, 'timeoutMs'], held.timeoutMs);
        leaf([...at, 'verify_only'], held.verifyOnly);
        const kept = new Set(Object.keys(held.env ?? {}));
        for (const gone of Object.keys(before?.deploy?.[step]?.env ?? {})) if (!kept.has(gone)) leaf([...at, 'env', gone], undefined);
        for (const [key, ref] of Object.entries(held.env ?? {})) leaf([...at, 'env', key, '$secret'], ref.$secret);
      }
    }
  }
  if (changed('source')) {
    if (after.source === undefined) leaf([SOURCE_KEY], undefined);
    else {
      leaf([SOURCE_KEY, 'kind'], after.source.kind);
      leaf([SOURCE_KEY, 'id'], after.source.id);
    }
  }
  if (changed('owner')) leaf([OWNER_KEY], after.owner);
  return out;
}
