/**
 * pi as an AHP backend.
 *
 * pi brings its own agent runtime - the loop, the conversation and its tree on
 * disk, the workspace, the tools, the skills and extensions - and the way to
 * talk to it is a new one: it is a JavaScript library that constructs an
 * `AgentSession` in this process, not a protocol and not a model behind an
 * adapter. That is what makes it a package of its own rather than a
 * configuration of an existing backend - decision
 * `agent-package-only-when-it-brings-a-runtime`.
 *
 * This file holds the backend's identity: the provider, the schema a client
 * fills in and the defaults. The session that runs a turn is `session.ts`, the
 * embedded runtime is `backend.ts`, the event translation is `mapping.ts`, and
 * the catalogue is `catalog.ts`.
 */

import { randomUUID } from 'node:crypto';
import { ensureWorkspacelessScratchDir, idFor, SANDBOX_ENABLED_KEY, SANDBOX_ENABLED_PROPERTY } from '@ahpd/sdk';
import type { Agent, Bag, Listed, Offered, Session } from '@ahpd/sdk';
import { endpointOf, runtimeModels } from './backend.js';
import type { RuntimeModels } from './backend.js';
import { catalogue, deleteSession, findSession, stateFile, watchedSession } from './catalog.js';
import { listed } from './models.js';
import { replayed } from './replay.js';
import { piMachine } from './machine.js';
import { piSession } from './session.js';
import { turnsOf, writeImportedHistory } from './transcript.js';
import type { PiOptions } from './types.js';
import { permissionModeProperty } from './types.js';

/** The ids pi's own session store takes for a session's file. */
const PI_SESSION_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

/**
 * One AHP backend over one embedded pi.
 *
 * `directories` is where this backend will work, which is the host's answer to
 * "may this client read that file" - so it is the daemon's own list and not
 * pi's, which has no notion of being served from somewhere.
 *
 * `models` is how pi's runtime models are read for the probe; the default
 * reads pi's own agent directory.
 */
export function piAgent(
  options: PiOptions,
  directories: readonly string[],
  models: RuntimeModels = runtimeModels,
): Agent {
  const provider = options.provider ?? 'pi';
  const displayName = options.displayName ?? 'pi';
  const paths = [...directories];

  /**
   * The record as it stands right now, in a copy of its own.
   *
   * Each session receives its own copy so edits read on one session never
   * overwrite another's options. A read that fails falls back to the opening
   * snapshot so `create` still opens a session and its first turn reports the
   * unreadable record cleanly.
   */
  const currentOptions = (): PiOptions => {
    if (options.recordOf === undefined) return { ...options };
    try { return { ...options, ...options.recordOf(), recordOf: options.recordOf }; }
    catch { return { ...options }; }
  };

  /**
   * The sessions a client imported, by the uri it imports them under.
   *
   * The host creates the session straight after the import, and pi starts a
   * session from an id only through `resume`; the file's id is therefore kept
   * here, for the start that follows.
   */
  const imported = new Map<string, string>();

  /**
   * What a session may be told.
   *
   * One property, and no `model`: a model belongs to the turn. pi carries the
   * choice per message, the list reaches a client through `Session.models`,
   * and the choice itself arrives on `begin`, so a `model` key here would be a
   * second answer to a question the turn owns.
   *
   * The thinking level is not here either, for the same reason and one more:
   * it is a property of the model that was picked, so it travels in that
   * model's own `configSchema` where a client can draw it beside the model.
   */
  const schema = (): Bag => ({
    type: 'object',
    properties: {
      projectTrust: {
        type: 'string',
        title: 'Project resources',
        description: "Whether this project's own pi extensions, skills and prompts are loaded.",
        enum: ['trust', 'deny'],
        enumLabels: ['Load them', 'Leave them'],
        default: currentOptions().projectTrust ?? 'trust',
        // The resources are read when pi opens, so a value taken after that
        // would say something the running session is not doing.
        sessionMutable: false,
      },
      /*
       * The same six modes Claude and cofold advertise, because the labels are
       * what a person reads and the harness owns the meanings. `default` asks before a call
       * that writes, reaches the network or destroys.
       */
      permissionMode: permissionModeProperty(),
      // VS Code's platform switch, since pi's shell runs each command in the chat's sandbox while it is on.
      [SANDBOX_ENABLED_KEY]: SANDBOX_ENABLED_PROPERTY,
    },
  });

  const defaults = (): Record<string, unknown> => ({
    projectTrust: currentOptions().projectTrust ?? 'trust',
    permissionMode: 'default',
  });

  return {
    provider,
    displayName,
    description: options.description ?? 'The pi coding agent, embedded in this host',
    schema,
    defaults,

    /*
     * One directory per session.
     *
     * pi's `AgentSession` is built around a single `cwd` - its tools, its
     * project resources and its session store all hang off it - so saying a
     * session can work in several would be advertising something that is not
     * there.
     */
    multipleDirectories: false,

    // pi's own shell starts each command through `Start.computers.sandboxed`.
    commandSandbox: 'host',

    /*
     * A chat can be forked from one of its turns.
     *
     * A fork copies the conversation through a turn into a pi session of its
     * own - `SessionManager.createBranchedSession` - and leaves the source
     * whole, which is what AHP's `source.kind: 'fork'` asks for. There is no
     * side chat: that is a fresh conversation told what a turn said, and pi
     * has no way to hand a model context that is not in a session.
     */
    chats: { fork: true },

    /**
     * What pi offers before a session exists: the models of pi's own runtime,
     * and the models of the record's endpoint when it names one.
     *
     * Listed as a session lists them. A provider only a project's extension
     * registers is not here, and arrives with that session's own list. A
     * runtime that cannot be built, for a credentials or models file pi cannot
     * read, answers no models rather than failing the probe.
     *
     * The record is read on each probe, so an edit of its `baseUrl` lists the
     * new endpoint's models, as an edit of any other field applies at the next
     * turn.
     */
    probe: async (): Promise<Offered> => {
      let found: Offered['models'] = [];
      try {
        const now = options.recordOf?.() ?? options;
        const endpoint = endpointOf({
          provider: now.provider ?? provider,
          ...(now.baseUrl === undefined ? {} : { baseUrl: now.baseUrl }),
          ...(now.apiKey === undefined ? {} : { apiKey: now.apiKey }),
        });
        found = (await models(endpoint)).map(({ model, levels, startsOn }) => listed(model, levels, startsOn));
      }
      catch { found = []; }
      return { models: found, customizations: [], commands: [] };
    },

    directories: () => [...paths],

    list: (): Promise<Listed[]> => catalogue(options, provider),

    /*
     * One session's row, read from its own file rather than by listing the
     * folder it is in: what a client opening a row the host does not hold
     * costs, which `list` pays by reading every transcript pi's store holds.
     * The session's recorded folder is asked before the configured paths.
     */
    find: (id, at): Promise<Listed | undefined> => findSession(options, provider, id, paths, at),

    /*
     * What this process watched of the session, or else the session rebuilt
     * from pi's own file, looked for in the session's recorded folder before
     * the configured paths; nothing for an id neither has.
     */
    transcript: async (id, at) => {
      const found = watchedSession(provider, id);
      if (found !== undefined) return turnsOf(found);
      const rebuilt = await replayed(options, id, paths, at);
      return rebuilt === undefined ? undefined : turnsOf(rebuilt);
    },

    /*
     * pi writes one file per conversation, so this is a real path rather than
     * the nothing a backend without a record has to answer.
     */
    stateFile: (id, directory) => stateFile(options, id, directory),

    /*
     * pi has no delete of its own, so the file `stateFile` names goes - and
     * this process's record of the session with it, or the next listing
     * offers the row again.
     */
    delete: (id, directory) => deleteSession(options, provider, id, directory),

    /*
     * The machine half. pi is a library in this process, so no command can
     * run it in a machine: a session on one runs in an `ahpd` started inside
     * it, which loads this plugin, and the session is the SDK's proxy to it.
     */
    runsNested: true,

    /*
     * What that machine needs: the `ahpd` part the nested host runs from, pi's
     * agent directory, and the provider keys a profile names.
     */
    machine: () => piMachine(provider),

    /*
     * A conversation a client brought, written as a pi session before the
     * session that continues it starts.
     *
     * The turns become pi's own entries, in the file pi's lookup reads, under
     * the session's id: the session resumes them, and a turn sent to it reads
     * the conversation as pi wrote it.
     */
    importConversation: async (conversation) => {
      const folder = conversation.workingDirectory ?? ensureWorkspacelessScratchDir(conversation.uri);
      // pi names a session by an id its store accepts; one it does not is
      // given a fresh id rather than refused, as the conversation is still
      // one a client asked to keep.
      const named = idFor(conversation.uri);
      const id = PI_SESSION_ID.test(named) ? named : randomUUID();
      await writeImportedHistory(conversation.turns, {
        sessionId: id,
        folder,
        ...(options.sessionDir === undefined ? {} : { sessionDir: options.sessionDir }),
        ...(conversation.model === undefined ? {} : { model: conversation.model.id }),
      });
      imported.set(conversation.uri, id);
    },

    /*
     * A resumed session's earlier turns are read from pi's file before the
     * session is built, so a file pi cannot read fails the session's start, as
     * VS Code's Copilot agent raises a failure to read a chat whose session it
     * knows; the session is handed what was read.
     *
     * A session a client imported is resumed the same way, from the file the
     * import wrote. A peer chat has a conversation of its own and does not
     * continue the session's.
     * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/copilot/copilotAgent.ts#L7933-L7939
     */
    create: (start) => {
      const current = currentOptions();
      const resume = start.resume ?? (start.chatId === undefined ? imported.get(start.uri) : undefined);
      if (resume === undefined) return piSession(current, start, options.open);
      return (async (): Promise<Session> => {
        const earlier = await replayed(current, resume, [start.workingDirectory ?? ensureWorkspacelessScratchDir(start.uri)]);
        return piSession(current, { ...start, resume }, options.open, async () => earlier);
      })();
    },
  };
}
