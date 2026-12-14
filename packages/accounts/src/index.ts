import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@microsoft/agent-host-protocol';
import { bag, isRecordSlug, reason, secretRef, str } from '@ahpd/sdk';
import type { Bag, Plugin, PluginPeer, TurnEndEvent } from '@ahpd/sdk';

const exec = promisify(execFile);
const AGENTS = 'x-ahpd-agents://';

/** Read one explicit flag without guessing which duplicate the launcher used. */
const flag = (args: string[], key: string): { value: string; index: number; inline: boolean } | undefined => {
  const matches = args.flatMap((value, index) => value === key
    ? [{ value: args[index + 1] ?? '', index, inline: false }]
    : value.startsWith(`${key}=`) ? [{ value: value.slice(key.length + 1), index, inline: true }] : []);
  if (matches.length > 1) throw new Error(`the launch has more than one ${key}`);
  const found = matches[0];
  if (found !== undefined && (found.value === '' || found.value.startsWith('-'))) throw new Error(`the launch's ${key} has no value`);
  return found;
};

const revision = (record: Bag): number => {
  const value = record.revision;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('the host returned no valid agent revision');
  return value;
};

const latestError = (state: Bag, turnId: string): boolean => {
  const last = Array.isArray(state.turns) ? bag(state.turns.at(-1)) : {};
  return state.activeTurn == null && last.id === turnId && last.state === 'error';
};

export const name = 'accounts';
export const title = 'Accounts';

function readRecords(options: Bag): Map<string, ReadonlyMap<string, string> | undefined> {
  const entries = options.records;
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('Accounts requires at least one record in its options');
  const records = new Map<string, ReadonlyMap<string, string> | undefined>();
  for (const entry of entries) {
    const { id, homes } = bag(entry);
    if (typeof id !== 'string' || !isRecordSlug(id)) throw new Error(`Accounts has an invalid record id: ${String(id)}`);
    if (records.has(id)) throw new Error(`Accounts lists record ${id} twice`);
    if (homes === undefined) {
      records.set(id, undefined);
      continue;
    }
    if (homes === null || typeof homes !== 'object' || Array.isArray(homes)) throw new Error(`Accounts homes for ${id} must name account directories`);
    const paths = new Map<string, string>();
    for (const [account, path] of Object.entries(homes)) {
      if (account === '' || typeof path !== 'string' || !isAbsolute(path)) throw new Error(`Accounts home for ${id}/${account} must be an absolute directory`);
      paths.set(account, path);
    }
    records.set(id, paths);
  }
  return records;
}

/** Ag chooses; the host owns account replacement, native resume and queue admission. */
export const apply: Plugin['apply'] = (host, options) => {
  const allowed = readRecords(options);
  let peer: PluginPeer | undefined;
  let ready: Promise<PluginPeer> | undefined;
  let closed = false;
  let tail = Promise.resolve();
  const abort = new AbortController();
  const tried = new Map<string, { turn: string; accounts: Set<string> }>();
  const connected = (): Promise<PluginPeer> => {
    if (ready === undefined) {
      peer = host.connect();
      const opened = peer;
      ready = opened.request('initialize', { clientId: name, protocolVersions: [...SUPPORTED_PROTOCOL_VERSIONS] }).then(() => opened);
    }
    return ready;
  };
  const stillOpen = (): void => { if (closed) throw new Error('the accounts plugin is stopping'); };
  const rotate = async (event: TurnEndEvent): Promise<void> => {
    if (closed || event.reason.kind !== 'error') return;
    const evidence = event.reason.error._meta?.['ag.acpError'];
    if (evidence === undefined) return;
    const conn = await connected();
    const state = async (channel: string): Promise<Bag> => {
      const response = bag(await conn.request('subscribe', { channel }));
      const held = bag(response.snapshot).state;
      if (held === null || typeof held !== 'object' || Array.isArray(held)) throw new Error(`the host returned no state for ${channel}`);
      return held as Bag;
    };
    const session = await state(event.session);
    const id = str(session.provider);
    if (id === undefined) throw new Error(`the host returned no provider for ${event.session}`);
    if (!allowed.has(id)) return;
    const homes = allowed.get(id);
    const prior = tried.get(event.session);
    const attempt = prior?.turn === event.turnId ? prior : { turn: event.turnId, accounts: new Set<string>() };
    tried.set(event.session, attempt);
    if (!event.reason.resumable) throw new Error('the confirmed failure has no supported turn retry; its agent was not changed');
    const beforeChat = await state(event.channel);
    if (!latestError(beforeChat, event.turnId)) return;
    const native = str(bag(beforeChat._meta)['ahpd/backendSessionId']);
    // A failed ACP process can no longer report its live id. The host's
    // retained handoff validates it before enabling the replacement.
    const listing = await state(AGENTS);
    if (!Array.isArray(listing.records)) throw new Error('the agent channel returned no records');
    const row = listing.records.map(bag).find((one) => one.id === id);
    if (row === undefined) throw new Error(`the agent channel contains no readable record for ${id}`);
    const record = bag(row.record);
    if (record.owner !== 'host') throw new Error(`${id} is not a host-owned record; no account was changed`);
    if (record.engine !== 'acp') throw new Error(`${id} is not an ACP record`);
    if (record.mode !== undefined && record.mode !== 'enabled') throw new Error(`${id} is already ${String(record.mode)}; its mode was preserved`);
    const config = bag(record.config);
    const command = str(config.command);
    const args = config.args;
    if (command === undefined || !Array.isArray(args) || !args.every((one): one is string => typeof one === 'string')) {
      throw new Error(`${id} needs its declared Ag command and argument list`);
    }
    const acp = args.indexOf('acp');
    if (acp < 0 || args[acp + 1] !== 'codex') throw new Error(`${id} does not launch ag acp codex`);
    const account = flag(args.slice(acp + 2), '--account');
    if (account === undefined || account.value === 'auto') {
      throw new Error(`${id} needs an explicit current --account and matching CODEX_HOME; the active profile is unknown`);
    }
    const env = bag(config.env);
    const homeRef = secretRef(env.CODEX_HOME);
    const home = homeRef === `host:agent/${id}/env.CODEX_HOME`
      ? await host.secret(homeRef)
      : str(env.CODEX_HOME);
    if (home === undefined) throw new Error(`${id} has no declared CODEX_HOME for retained handoff`);
    let currentHome: string;
    try { currentHome = await realpath(home); }
    catch (error: unknown) {
      const code = str(bag(error).code);
      throw new Error(`${id}'s declared CODEX_HOME could not be resolved${code === undefined ? '' : ` (${code})`}`);
    }
    const callAg = async (requested: string[]): Promise<Bag> => {
      stillOpen();
      const { stdout, stderr } = await exec(command, [...args.slice(0, acp), ...requested], {
        timeout: 30_000, maxBuffer: 1024 * 1024, signal: abort.signal,
      });
      if (stderr.trim() !== '') host.log.warn(`${name}: Ag: ${stderr.trim()}`);
      const answer: unknown = JSON.parse(stdout);
      if (answer === null || typeof answer !== 'object' || Array.isArray(answer)) throw new Error('Ag returned no JSON object');
      return answer as Bag;
    };
    const profile = async (accountName: string): Promise<string> => {
      if (homes !== undefined) {
        const declared = homes.get(accountName);
        if (declared === undefined) throw new Error(`Accounts has no declared home for ${id}/${accountName}`);
        const resolved = await realpath(declared);
        if (!(await stat(resolved)).isDirectory()) throw new Error(`Accounts home for ${id}/${accountName} is not a directory: ${declared}`);
        return resolved;
      }
      const answer = await callAg(['profile', 'codex', 'roots', accountName, '--json']);
      const path = str(answer.profileDir);
      if (answer.provider !== 'codex' || answer.account !== accountName || path === undefined) {
        throw new Error(`Ag returned no matching profile root for codex/${accountName}`);
      }
      return realpath(path);
    };
    const expectedHome = await profile(account.value);
    if (expectedHome !== currentHome) {
      throw new Error(`${id}'s CODEX_HOME ${currentHome} does not match the home ${expectedHome} for account ${account.value}`);
    }
    stillOpen();
    const paused = bag(await conn.request('x-ahpd/agents/pause', { id, ifRevision: revision(record) }));
    const model = str(record.model) ?? flag(args.slice(acp + 2), '--model')?.value;
    const choice = await callAg(['route', 'handover', '--provider', 'codex', '--account', account.value,
      '--agent-name', str(env.TRIBE_NAME) ?? id, '--error-json', JSON.stringify(evidence),
      ...(model === undefined ? [] : ['--model', model]), '--json']);
    if (choice.kind !== 'handover') throw new Error(`Ag returned ${String(choice.kind)} for ${id}; the failed turn and queue remain held`);
    const target = bag(choice.to);
    const next = str(target.account);
    if (target.provider !== 'codex' || next === undefined || next === account.value || next === 'auto') {
      throw new Error(`Ag returned no distinct same-provider account for ${id}`);
    }
    attempt.accounts.add(account.value);
    if (attempt.accounts.has(next)) throw new Error(`Ag selected an account already limited on this turn (${next}); ${id} remains paused`);
    const nextHome = await profile(next);
    if (nextHome === currentHome) throw new Error('Ag selected a different account name for the same profile directory');
    const nextArgs = [...args];
    const position = acp + 2 + account.index;
    if (account.inline) nextArgs[position] = `--account=${next}`;
    else nextArgs[position + 1] = next;
    stillOpen();
    const changed = bag(await conn.request('x-ahpd/agents/put', {
      id, engine: record.engine, owner: record.owner, name: record.name,
      ...(record.description === undefined ? {} : { description: record.description }),
      ...(record.icon === undefined ? {} : { icon: record.icon }),
      ...(record.tags === undefined ? {} : { tags: record.tags }),
      ...(record.model === undefined ? {} : { model: record.model }),
      ...(record.mcpServers === undefined ? {} : { mcpServers: record.mcpServers }),
      ifRevision: revision(paused), config: { ...config, args: nextArgs, env: { ...env, CODEX_HOME: nextHome } },
    }));
    stillOpen();
    await conn.request('x-ahpd/agents/enable', { id, ifRevision: revision(changed) });
    const after = await state(event.channel);
    if (!latestError(after, event.turnId)) throw new Error(`${id}'s failed turn changed during handover; no retry was sent`);
    if (native !== undefined && str(bag(after._meta)['ahpd/backendSessionId']) !== native) {
      throw new Error(`${id}'s native session changed during handover; no retry was sent`);
    }
    stillOpen();
    await conn.request('dispatchAction', { channel: event.channel, action: { type: 'chat/turnResume', turnId: event.turnId } });
    host.log.info(`${name}: ${id} moved from ${account.value} to ${next}; retry requested for turn ${event.turnId}`);
  };
  host.on('turn_end', (event) => {
    if (event.reason.kind === 'success') {
      if (tried.delete(event.session)) host.clearAlert(`${name}:${event.session}`);
      return;
    }
    if (event.reason.kind !== 'error' || event.reason.error._meta?.['ag.acpError'] === undefined) return;
    tail = tail.then(() => rotate(event)).catch((error: unknown) => {
      if (closed) return;
      const text = `${name}: ${event.session}: ${reason(error)}. Inspect the agent's record and retry the held turn after correcting the cause.`;
      host.log.error(text);
      host.alert({ level: 'error', ref: `${name}:${event.session}`, text });
    });
  });
  host.on('session_end', (event) => { tried.delete(event.session); });
  host.registerClose(async () => {
    closed = true;
    abort.abort();
    peer?.close();
    await tail;
  });
};
