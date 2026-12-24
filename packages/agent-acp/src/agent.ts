/**
 * The ACP bridge as an AHP backend.
 *
 * The Agent Client Protocol owns the conversation, the tools and the model
 * choice; the server behind it owns the runtime. What this package adds is the
 * AHP half, so a program that speaks ACP is a configuration line rather than a
 * package of its own.
 *
 * This file holds the backend's identity: the provider, the schema a client
 * fills in and the defaults. The session that runs a turn is `session.ts`, the
 * connection is `connection.ts`, the update mapping is `mapping.ts`, and the
 * catalogue is `catalog.ts`.
 */

import { looksLikeCredentialName, machineAsked, notInstalled, onPath, SANDBOX_ENABLED_KEY, SANDBOX_ENABLED_PROPERTY } from '@ahpd/sdk';
import type { Agent, Bag, Listed, MachineNeed, Offered, Session, SessionAt, SessionMachine, Start } from '@ahpd/sdk';
import { isAbsolute } from 'node:path';
import { catalogueOf, deletes, findListed, forgetSession, forks, loadedSession, machineFor, stateFile } from './catalog.js';
import { runInstall } from './install.js';
import { acpSession } from './session.js';
import { turnsOf } from './transcript.js';
import { effortSchemaOf, modelsOf } from './models.js';
import type { Choice } from './models.js';
import { noteSignIn, readAndNote, rowProgramOf, runsOf, signInProgramOf, signInStateOf, verificationSentence, verificationWaits, verifyEnvOf, verifyProgramOf, watchSignIn } from './verification.js';
import { readAndKeepAbout, readAndKeepUsage } from './facts.js';
import { signOutOf } from './signout.js';
import { readAndKeepStats } from './stats.js';
import type { AcpMachine, AcpOptions } from './types.js';

/**
 * A machine block as the needs a machine maker resolves.
 *
 * One environment need per variable, named `<provider>.<VARIABLE>`, and one copy
 * need per entry, named `<provider>.copy.<n>`, so a profile or the computer
 * plugin's `needs` can give any of them a value of its own by that name. A
 * variable is not required: a machine made without it is the agent's to
 * refuse, in its own words.
 */
const needsOf = (provider: string, machine: AcpMachine): Record<string, MachineNeed> => ({
  ...Object.fromEntries(Object.entries(machine.env ?? {}).map(([variable, value]): [string, MachineNeed] => [
    `${provider}.${variable}`,
    { name: variable, default: value, required: false, description: `${variable} for ${provider}.` },
  ])),
  ...Object.fromEntries((machine.copy ?? []).map((one, at): [string, MachineNeed] => [
    `${provider}.copy.${String(at)}`,
    { source: one.source, target: one.target, description: `Copied in for ${provider}.` },
  ])),
  ...(machine.part === undefined ? {} : {
    [`${provider}.part`]: { part: machine.part, required: true, description: `The ${provider} CLI, built by this host at its pinned version.` },
  }),
  ...(machine.state === undefined ? {} : {
    [`${provider}.state`]: {
      state: machine.state,
      ...(machine.seed === undefined ? {} : { seed: machine.seed }),
      description: `The ${provider} configuration, kept in a volume and seeded from this host.`,
    },
  }),
});

/**
 * #41590: the model and the mode have fields of their own, so a sessionConfig naming either is a record written against
 * the wrong field, refused by name before any server is spawned. The record reader calls it on every read, so an edit
 * is held to it too.
 */
export function refuseOwnFields(sessionConfig: AcpOptions['sessionConfig']): void {
  if (sessionConfig !== undefined && Object.hasOwn(sessionConfig, 'model')) {
    throw new Error('sessionConfig.model: a record names its model in `model`, not in sessionConfig');
  }
  if (sessionConfig !== undefined && Object.hasOwn(sessionConfig, 'mode')) {
    throw new Error('sessionConfig.mode: the mode is the session\'s permissionMode setting, not a sessionConfig key');
  }
}

/**
 * The command one set of options runs, where the PATH its server is started
 * with does not have it.
 *
 * An absolute command is the file it names. A command with a folder in it that
 * is not absolute is read against a session's own folder, so nothing is said of
 * one. A machine block does not hide a missing command: a session runs in a
 * machine only when its own `computer` setting asks for one.
 */
export const missingOf = (options: Pick<AcpOptions, 'command' | 'env'>): string | undefined => {
  const { command } = options;
  if (!isAbsolute(command) && /[\\/]/.test(command)) return undefined;
  return onPath(command, options.env?.PATH ?? process.env.PATH ?? '') === undefined ? command : undefined;
};

/**
 * One AHP backend over one ACP server command.
 *
 * The provider is per registration rather than per package, so two of these
 * with two commands are two backends, which is how one package serves Copilot
 * and Codex at once. A session is answered once its server has opened.
 */
export function acpAgent(options: AcpOptions): Agent<Promise<Session>> {
  const provider = options.provider ?? 'acp';

  /*
   * The options the record says now, or the ones this agent was built with
   * when it has no record or its record cannot be read: a record that no
   * longer reads is its session's to refuse, in its own words.
   */
  const current = (): AcpOptions => {
    if (options.presetOf === undefined) return options;
    try { return options.presetOf(); }
    catch { return options; }
  };
  const displayName = options.displayName ?? 'ACP';
  refuseOwnFields(options.sessionConfig);

  /**
   * The modes this agent lists: the preset's, refreshed from the modes the
   * last session's server reported.
   *
   * The preset's list is what a client draws before any session of this agent
   * has opened, and a session that hears its server's modes hands them here,
   * so the next session a client sets up offers what the server last named.
   * Kept in memory: the preset is the answer after a restart, and the server
   * repeats its own list on every `session/new`. A record whose `modes` is
   * `preset` keeps the preset's list, as VS Code's agents keep the modes they
   * declare.
   */
  let lastModes = (options.modes ?? []).map((one) => ({ ...one }));

  /**
   * The thinking levels each model offers, as this agent's probe or sessions
   * heard them.
   *
   * A probe seeds the levels folded off a row's model reader before any
   * session opens, and a live session replaces them with what the server names
   * on `thought_level` for the model it runs on (`liveLevels` tracks models
   * already heard from a server so a later probe never overwrites them). Kept
   * in memory: a probe or session populates them again after a restart.
   */
  const levels = new Map<string, Choice[]>();
  const liveLevels = new Set<string>();

  /**
   * What a session may be told.
   *
   * No `model`: a model belongs to the turn, and ACP carries the choice as a
   * session config option the server names on `session/new`. The choices
   * reach a client through `probe` and `Session.models`, and the choice itself
   * arrives on `sendMessage`, so advertising a model here would be a second
   * answer to a question the server already owns.
   *
   * The approvals control carries the modes this agent lists, as its `enum`
   * and their names as its labels, so a harness nobody has found the modes for
   * keeps a text box. The modes each session's server offers are also that
   * session's own, reported as its read-only `availableApprovalModes`, as VS
   * Code's Copilot agent reports the approval modes its session may take.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotApprovalPolicy.ts#L159-L162
   *
   * Each chat keeps its own mode, as VS Code's Claude agent marks its mode
   * `chatMutable`: every chat of an ACP session is an ACP session of its own.
   * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/claude/claudeAgent.ts#L2283-L2305
   */
  const schema = (): Bag => ({
    type: 'object',
    properties: {
      permissionMode: {
        type: 'string',
        title: 'Approvals',
        description: 'How the agent handles tool approvals.',
        sessionMutable: true,
        chatMutable: true,
        ...(lastModes.length === 0 ? {} : {
          enum: lastModes.map((one) => one.id),
          enumLabels: lastModes.map((one) => one.name),
        }),
      },
      availableApprovalModes: {
        type: 'array',
        title: 'Available Permissions',
        readOnly: true,
        items: { type: 'string', title: 'Permission Mode' },
      },
      // VS Code's platform switch: the terminals this agent asks the host for start in the chat's sandbox while it is on.
      [SANDBOX_ENABLED_KEY]: SANDBOX_ENABLED_PROPERTY,
    },
  });

  /**
   * What a session starts at.
   *
   * Only what was configured: a default invented for a model is a session that
   * picks a model nobody named. The model is not a schema property, but it is
   * still what a session that names none should run on, so it is defaulted
   * here and reaches the turn through `sendMessage`.
   */
  const defaults = (): Record<string, unknown> => {
    // #41590: the record as it reads now, so a session made after an edit starts on the edit. A record that no longer
    // reads is refused by name at the session's next turn (`refreshOptions`); the host asks for defaults on every
    // approval too, which a throw here would break, so until then the record as it was built answers.
    let now: AcpOptions = options;
    try {
      now = options.presetOf?.() ?? options;
    }
    catch (error: unknown) {
      options.log?.(
        `${provider}: the record cannot be read (${error instanceof Error ? error.message : String(error)}), so a session starts on it as it was built; its next turn refuses it`,
        'warn',
      );
      now = options;
    }
    return {
      ...(now.model !== undefined ? { model: now.model } : {}),
      // #41590: each under the key the session's config gives that option, so the open sends it like any start value.
      ...Object.fromEntries(Object.entries(now.sessionConfig ?? {}).map(([id, value]) => [`${provider}.${id}`, value])),
    };
  };

  return {
    provider,
    promptStart: 'reported',
    displayName,
    transcriptTurnIds: 'recorded',
    // Only the terminals it asks the host for start through `Start.computers.sandboxed`; its own commands are its own.
    commandSandbox: 'hostTerminals',
    ...(options.variant === true ? { variant: true } : {}),
    ...(options.description !== undefined ? { description: options.description } : {}),
    /*
     * A fork, offered for an agent whose server advertised `session/fork`.
     *
     * The handshake is where a server says so, a listing's or a session's, so
     * the capability is read off the last one: none until a server has spoken,
     * as VS Code's agents advertise fork only where they can fork their chats.
     * Each session's `forkPoint` then says which of its turns a fork is cut at.
     */
    get chats() {
      return forks(options) ? { fork: true } : {};
    },
    schema,
    defaults,

    /**
     * What the server offers before a session exists.
     *
     * ACP advertises models and commands on `session/new` and in
     * `session/update`, never on `initialize`, so there is no pre-session
     * catalogue in the protocol. A row whose program lists its models with a
     * command of its own names it, and those are answered; any other answers
     * none, and its models are the session's to report through
     * `Session.models()`. The ACP server is spawned once, for `initialize`
     * alone, so the agent's view can say what the program is.
     */
    probe: async (): Promise<Offered> => {
      /*
       * A row that names a verification has it read here, so the record's
       * row shows it at a start, at an edit and after a sign-in, before a
       * turn meets it. The read's link is not kept.
       */
      const now = current();
      /*
       * And a row that names a model reader has its models read, beside the
       * verification, so a client shows them before any session. A row with
       * none answers no models, which the host keeps out: its models come
       * from a session, as ACP names them on `session/new`.
       */
      /*
       * And a row that names a usage read has its windows read for the
       * agent's view. The probe runs each command once: `agy usage --json`
       * is both the verification and the usage, so one run serves both.
       */
      /*
       * And a row that names a stats read has its local counts read for the
       * agent's view, beside the usage read, with the same limit.
       */
      const program = rowProgramOf(now);
      const runs = program === undefined ? undefined : runsOf(program, verifyEnvOf(now));
      const [, models] = await Promise.all([
        now.verify === undefined || runs === undefined ? Promise.resolve(undefined) : readAndNote(now, runs),
        modelsOf(now, (id, choices) => { if (!liveLevels.has(id)) levels.set(id, choices); }),
        runs === undefined ? Promise.resolve() : readAndKeepUsage(now, runs),
        runs === undefined ? Promise.resolve() : readAndKeepStats(now, runs),
        /*
         * And the program is asked what it is: spawned once with the row's
         * own arguments, asked `initialize` alone, and closed. A record that
         * runs another command than its row's spawns nothing here.
         */
        readAndKeepAbout(now),
      ]);
      const resolvedModels = models.map((one) => {
        if (!liveLevels.has(one.id)) return one;
        const live = levels.get(one.id);
        if (live === undefined || live.length === 0) return { id: one.id, name: one.name };
        return { id: one.id, name: one.name, configSchema: effortSchemaOf(one.id, live, displayName) };
      });
      return { models: resolvedModels, customizations: [], commands: [] };
    },

    /*
     * Each time the sign-in state of this agent's program moves, its
     * verification among it, from a turn of any record that runs it, a read,
     * a probe or a sign-in, so the host sends the row again and asks the probe
     * again.
     */
    probeChanged: (onChange) => watchSignIn((program) => {
      if (signInProgramOf(current()) === program) onChange();
    }),

    /*
     * The shipped row's verification, while the command is found: the
     * sentence while the program last said its account waits, and a read of
     * the page again. Never anything the record writes.
     */
    verifier: () => {
      const now = current();
      const program = verifyProgramOf(now);
      if (program === undefined) return undefined;
      return {
        pending: verificationWaits(program) ? verificationSentence(displayName) : undefined,
        read: () => readAndNote(current()),
      };
    },

    /*
     * Where the sign-in of the shipped row's login stands, while the command
     * is found: shared by every record that runs the same program, since the
     * login signs in the daemon user. The host notes what a sign-in found.
     */
    signIn: () => {
      const now = current();
      if (now.login === undefined) return undefined;
      const program = rowProgramOf(now);
      if (program === undefined) return undefined;
      return {
        state: signInStateOf(program),
        note: (state) => { noteSignIn(program, state); },
      };
    },

    /*
     * The sign-out of the daemon user's own sign-in, while the program's kept
     * `initialize` facts say it takes ACP `logout`. Nothing before a read has
     * answered, and nothing for a record that runs its own command.
     */
    signOut: () => signOutOf(current()),

    /*
     * The command, where the PATH a session's server is started with does not
     * have it. A command with a folder in it that is not absolute is read
     * against a session's own folder, so nothing is said of one here. Read
     * from the record as it is now, so an edit is checked without a restart.
     */
    missingProgram: () => missingOf(current()),

    // The line or page the record, else its shipped row, gives for its command.
    installHint: () => current().installHint,

    /*
     * The shipped row's own line, while the command is missing: never the
     * record's `install`, which its owner can edit. Run with the daemon's child
     * environment, in a host terminal where the host has one and by `run`
     * where it has none, and with the record's credential values kept out of
     * what is shown.
     */
    installer: () => {
      const now = current();
      const line = now.installLine;
      if (line === undefined || missingOf(now) === undefined) return undefined;
      const secrets = Object.entries(now.env ?? {}).filter(([name]) => looksLikeCredentialName(name)).map(([, value]) => value);
      const base = now.childEnv?.();
      return {
        line,
        ...(base === undefined ? {} : { env: base }),
        secrets,
        run: () => runInstall({ line, ...(base === undefined ? {} : { base }), secrets }),
      };
    },

    /*
     * The shipped row's own sign-in, while the command is found: the program
     * as a session would spawn it, by its absolute path, with the row's
     * arguments and never the record's. Its environment is a session's, the
     * child allowlist with the record's `env` over it, because the sign-in is
     * for the program the sessions run, as they run it.
     */
    loginer: () => {
      const now = current();
      const login = now.login;
      if (login === undefined) return undefined;
      const program = onPath(now.command, now.env?.PATH ?? process.env.PATH ?? '');
      if (program === undefined) return undefined;
      const secrets = Object.entries(now.env ?? {}).filter(([name]) => looksLikeCredentialName(name)).map(([, value]) => value);
      const env = { ...(now.childEnv?.() ?? {}), ...now.env };
      return {
        ...structuredClone(login),
        program,
        ...(Object.keys(env).length === 0 ? {} : { env }),
        secrets,
      };
    },

    /*
     * The server's own session list where it has one, and this process's record
     * where it does not. Both are read in `catalog.ts`, because the registry is
     * process-wide and outlives any one session. A listing placed in machines
     * is read in each of them, and on this host only when the host says a kept
     * session ran here.
     */
    list: (machines?: SessionMachine[], host?: boolean): Promise<Listed[]> => catalogueOf(options, provider, machines, host),

    /*
     * One session's row, by id: this process's own record for a session it
     * watched, and otherwise one listing of this server, which is the only call
     * ACP has that describes a session at all. A session the host recorded in a
     * folder the record does not run in is asked about in that folder, because
     * the listing asks about the record's own.
     *
     * A plain property rather than a getter, unlike `delete`: it does not depend
     * on the handshake, because a server that cannot list still has the watched
     * records to answer from.
     */
    find: (id: string, at?: SessionAt): Promise<Listed | undefined> => findListed(options, provider, id, at),

    /*
     * What this process watched of a session, or what the server replays of one
     * it never watched.
     *
     * `undefined` for a session neither has: the ACP server owns the
     * conversation, so a row no server can reopen is the contract's way of
     * saying the host has no such session rather than an empty one.
     */
    transcript: async (id, at) => {
      const found = await loadedSession(options, provider, id, at?.workingDirectory, machineFor(provider, id), at?.neverSpoken);
      return found === undefined ? undefined : turnsOf(found);
    },

    // The bridge writes no per-session file, so undefined is the real answer
    // rather than a path to something that does not exist.
    stateFile,

    /**
     * Whether the server can delete a session, and asking it to.
     *
     * A getter over the capability the handshake carried: absent once a
     * handshake said the server keeps its sessions, so the host takes its own
     * route and logs that the server kept its copy, and a delete that reads the
     * handshake at the delete while none has been read.
     */
    get delete() {
      return deletes(options) === false
        ? undefined
        : (id: string, _directory: string | undefined, machine?: SessionMachine) => forgetSession(options, provider, id, machine);
    },

    /*
     * What a machine needs to run this agent, from the preset's own block, so
     * each variant answers for itself. Absent when the preset wrote none.
     */
    ...(options.machine === undefined ? {} : { machine: () => needsOf(provider, options.machine as AcpMachine) }),

    create: (start) => {
      /*
       * A session on this host whose program is missing fails here, with the
       * sentence its record's row says, rather than at a spawn a first turn
       * makes. A session whose own `computer` setting places it in a machine
       * runs the program there, so this host's PATH says nothing of it.
       */
      if (machineAsked(start) === undefined) {
        const now = current();
        const program = missingOf(now);
        if (program !== undefined) return Promise.reject(new Error(notInstalled(program, now.installHint)));
      }
      /*
       * The host's servers this agent starts on its own, left out of what the
       * session is handed and of the servers it draws, so it runs one of each.
       */
      const own = (options.leavesOutServers ?? []).filter((name) => start.mcpServers?.[name] !== undefined);
      if (own.length > 0) {
        options.log?.(`${provider}: ${own.join(', ')} left out of the session's MCP servers, because this agent starts its own`);
      }
      const kept = Object.entries(start.mcpServers ?? {}).filter(([name]) => !own.includes(name));
      const { mcpServers: _handed, ...rest } = start;
      const given: Start = own.length === 0 ? start : { ...rest, ...(kept.length === 0 ? {} : { mcpServers: Object.fromEntries(kept) }) };
      return acpSession(options, given, options.modesFrom === 'preset' ? undefined : (heard) => { lastModes = heard; }, levels, liveLevels);
    },
  };
}
