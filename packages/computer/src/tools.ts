import { randomUUID } from 'node:crypto';
import type { Grant, HostTool, Owner, SessionlessToolCall } from '@ahpd/sdk';
import { allowedImages, isFlag } from './manifest.js';
import { allowedBy } from './reference.js';
import type { ComputerProvider } from './provider.js';
import type { ComputerRuntime } from './runtime.js';
import { queue, roomFor } from './runtime.js';

/**
 * Making a machine, using one, and throwing it away.
 *
 * Tools rather than resource writes, because a write carries a URI and a mode
 * and can say neither what image nor what limits. Each declares its `effects` so a backend
 * with a policy has something to ask a person on, and carries a title and the
 * annotations VS Code's server tools carry: `readOnlyHint`, and
 * `destructiveHint` on a tool that can destroy what it acts on.
 * https://github.com/microsoft/vscode/blob/6b68d3fe7dd7db9a3aaa052efc1f3a1fd4432eb2/src/vs/platform/agentHost/node/shared/agentFeedbackServerTools.ts#L122-L171
 */

/** What the tools were configured with. */
export interface ToolOptions {
  /** The image a machine is made from when the call names none. */
  image: string;
  cpus?: string;
  memory?: string;
  /** The label every machine this provider makes carries. */
  label: string;
  /** How many will exist at once. */
  max: number;
  /** The start of a generated name. */
  prefix: string;
  /**
   * The images a machine may be made from, as patterns. Absent allows any.
   *
   * Held here as well as in the manifest because this path never sees one: a
   * tool builds a machine straight from what it was asked for, which is how
   * the flag check came to be missing from it.
   */
  images?: string[];
  /**
   * The sessions running inside one machine, by id.
   *
   * The plugin's own book of who entered which machine, so a read tool says
   * what a machine is in use for. Absent answers none.
   */
  sessionsOf?: (id: string) => string[];
}

const object = (value: unknown): Record<string, unknown> =>
  (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {});

const said = (value: unknown): string | undefined =>
  (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);

/**
 * What every machine tool asks of the turn's person, as a write to
 * `computer://` does: making, using and removing a machine are each a change
 * to one.
 */
const WRITE: Grant = 'computer:write';

/** What the reading tools ask, as a read of `computer://` does. */
const GET: Grant = 'computer:get';
/** What make, start, stop and run ask, as the methods that make and start one do. */
const PUT: Grant = 'computer:put';
/** What remove asks, as the method that removes one does. */
const DELETE: Grant = 'computer:delete';

/**
 * What the tools that change a machine go through, as `computerMethods` does.
 *
 * The provider is what a write to `computer://` is, so a machine made here is
 * refused with the sentences a manifest is refused with; `refresh` sends the
 * catalogue's change so a client sees it.
 */
export interface Manage {
  provider: ComputerProvider;
  refresh: () => Promise<void>;
}

export function computerTools(runtime: ComputerRuntime, options: ToolOptions, manage?: Manage): HostTool[] {
  /**
   * Whether the turn's person may use one machine: their own, the host's, or
   * one charged to a team they are on, as a machine is owned by whoever made
   * it and the host's serve everyone it serves. The host, and a turn nobody is
   * behind, use any. The call carries its person's teams.
   */
  const usable = async (id: string, at: SessionlessToolCall): Promise<boolean> => {
    const person = at.person();
    if (person === undefined || person === 'host' || person.startsWith('root:')) return true;
    const held = await runtime.owner(id);
    if (held === undefined) return false;
    return held.owner === undefined || held.owner === person || held.owner.startsWith('root:')
      || (held.team !== undefined && at.teams().includes(held.team));
  };

  /** The machine a call names among those its person may use, or a sentence saying there is none. */
  const find = async (id: string, at: SessionlessToolCall): Promise<{ said: string } | { machine: string }> => {
    const found = (await runtime.list()).find((one) => one.id === id);
    return found === undefined || !await usable(found.id, at) ? { said: `There is no computer called ${id}.` } : { machine: found.id };
  };

  return [
    {
      definition: {
        name: 'list_computers',
        title: 'List Computers',
        description: 'List the computers this host runs that you may use: your own, your team\'s and the host\'s. Each row has the name from its computer:// URI, its image, its status and its owner.',
        inputSchema: { type: 'object', properties: {} },
        annotations: { title: 'List Computers', readOnlyHint: true, openWorldHint: false },
      },
      effects: { reads: true },
      sessionless: true,
      grant: GET,
      deferLoading: true,
      run: async (_input, at) => {
        if (!at.may(GET)) return at.refusal(GET);
        const rows: Record<string, unknown>[] = [];
        for (const one of await runtime.list()) {
          if (!await usable(one.id, at)) continue;
          const held = await runtime.owner(one.id);
          rows.push({
            id: one.id,
            uri: `computer://${one.id}`,
            image: one.image,
            status: one.status,
            created: one.created,
            ...(held?.owner === undefined ? {} : { owner: held.owner }),
            ...(held?.team === undefined ? {} : { team: held.team }),
          });
        }
        return JSON.stringify({ computers: rows });
      },
    },
    {
      definition: {
        name: 'get_computer',
        title: 'Get Computer',
        description: 'Read one computer: what it is doing now (running, stopped or suspended), what it was made from, and the sessions running inside it.',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string', description: 'The name from its computer:// URI.' } },
          required: ['id'],
        },
        annotations: { title: 'Get Computer', readOnlyHint: true, openWorldHint: false },
      },
      effects: { reads: true },
      sessionless: true,
      grant: GET,
      deferLoading: true,
      run: async (input, at) => {
        if (!at.may(GET)) return at.refusal(GET);
        const id = said(object(input).id);
        if (id === undefined) return 'Which computer? Give the name from its computer:// URI.';
        const held = await find(id, at);
        if ('said' in held) return held.said;
        const one = (await runtime.list()).find((machine) => machine.id === held.machine);
        const owned = await runtime.owner(held.machine);
        return JSON.stringify({
          id: held.machine,
          uri: `computer://${held.machine}`,
          ...(one === undefined ? {} : { image: one.image, status: one.status, created: one.created }),
          state: await runtime.state(held.machine) ?? 'gone',
          ...(owned?.owner === undefined ? {} : { owner: owned.owner }),
          ...(owned?.team === undefined ? {} : { team: owned.team }),
          sessions: options.sessionsOf?.(held.machine) ?? [],
        });
      },
    },
    {
      definition: {
        name: 'request_disposable_computer',
        title: 'Request Disposable Computer',
        description: 'Start a disposable computer and answer its computer:// URI. It runs until it is released.',
        annotations: { readOnlyHint: false },
        inputSchema: {
          type: 'object',
          properties: {
            image: { type: 'string', description: `What to make it from. Default ${options.image}.` },
            cpus: { type: 'string', description: 'CPU limit, for example 2. Default is this host\'s.' },
            memory: { type: 'string', description: 'Memory limit, for example 2g. Default is this host\'s.' },
            name: { type: 'string', description: 'A name for it. One is generated when this is left out.' },
          },
        },
      },
      // It writes to the machine and reaches the network to make it, and it is
      // not destructive: nothing that existed stopped existing.
      effects: { writes: true, network: true },
      instruction: 'Use request_disposable_computer only when a task needs an isolated machine of its own (for example, to install software, test destructive changes, or run work that should not affect this host), and not for routine work in the current workspace. When the work is done, remove the machine with release_computer unless the user asks to keep it.',
      run: async (input, at) => queue(runtime, async () => {
        if (!at.may(WRITE)) return at.refusal(WRITE);
        const asked = object(input);
        const name = said(asked.name) ?? `${options.prefix}-${randomUUID().slice(0, 8)}`;
        // One listing for both questions, in the same queued operation as the
        // create: a create in flight is a machine this host holds by the time
        // the next call counts.
        const held = await runtime.list();
        const full = roomFor(held, options.max);
        if (full !== undefined) {
          return `There are already ${full.length} computers, which is the most this host will have. Release one first: ${full.map((one) => `computer://${one.id}`).join(', ')}`;
        }
        if (held.some((one) => one.id === name)) {
          return `There is already a computer called ${name}.`;
        }
        const cpus = said(asked.cpus) ?? options.cpus;
        const memory = said(asked.memory) ?? options.memory;
        const image = said(asked.image) ?? options.image;
        // The same refusal a manifest gets: this path does not go through one,
        // and an image is the one field the runtime reads as more than a value.
        if (isFlag(image)) {
          return `${image} is a flag rather than an image. Name an image, such as ${options.image}.`;
        }
        const allowed = allowedImages(options);
        if (allowed !== undefined && !allowedBy(allowed.scopes, image)) {
          return `This host does not run ${image}. It runs ${allowed.names.join(', ')}.`;
        }
        // Owned by the turn's person, as a machine is by whoever made it; the
        // host's own turn makes one of the host's.
        const person = at.person();
        const owner = person === undefined || person === 'host' ? undefined : person as Owner;
        const made = await runtime.run({
          name,
          image,
          label: options.label,
          ...(cpus === undefined ? {} : { cpus }),
          ...(memory === undefined ? {} : { memory }),
          ...(owner === undefined ? {} : { owner }),
        });
        return `computer://${made.id} is running on ${made.image}. Read computer://${made.id}/status for what it is, or run something in it with run_in_computer.`;
      }),
    },
    {
      definition: {
        name: 'release_computer',
        title: 'Release Computer',
        description: 'Remove a disposable computer. Nothing on it survives.',
        annotations: { readOnlyHint: false, destructiveHint: true },
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string', description: 'The name from its computer:// URI.' } },
          required: ['id'],
        },
      },
      effects: { destructive: true },
      run: async (input, at) => {
        if (!at.may(WRITE)) return at.refusal(WRITE);
        const id = said(object(input).id);
        if (id === undefined) return 'Which computer? Give the name from its computer:// URI.';
        const held = await find(id, at);
        if ('said' in held) return held.said;
        /*
         * A machine whose work cannot be brought out is kept rather than
         * removed, and the sentence saying so is the answer here: an agent
         * told it was gone would have nothing left to act on.
         */
        try {
          await runtime.remove(held.machine);
        }
        catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
        return `${held.machine} is gone.`;
      },
    },
    {
      definition: {
        name: 'run_in_computer',
        title: 'Run in Computer',
        description: 'Run a shell command inside a disposable computer and answer what it printed and what it exited with.',
        annotations: { readOnlyHint: false, destructiveHint: true },
        inputSchema: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'The name from its computer:// URI.' },
            command: { type: 'string', description: 'The command line to run, through `sh -lc` inside the machine.' },
          },
          required: ['id', 'command'],
        },
      },
      effects: { writes: true, network: true, destructive: true },
      sessionless: true,
      grant: PUT,
      run: async (input, at) => {
        if (!at.may(PUT)) return at.refusal(PUT);
        const asked = object(input);
        const id = said(asked.id);
        const command = said(asked.command);
        if (id === undefined) return 'Which computer? Give the name from its computer:// URI.';
        if (command === undefined) return 'What command? Give a command line to run inside it.';
        const held = await find(id, at);
        if ('said' in held) return held.said;
        // The calling session's agent, so the command gets only that agent's
        // vault-read variables.
        const ran = await runtime.exec(held.machine, ['sh', '-lc', command], undefined, at.provider);
        // A command that failed is the tool working: the exit code is the
        // answer, and it is said rather than thrown.
        return ran.output === '' ? `exit ${ran.code}` : `${ran.output}\n\nexit ${ran.code}`;
      },
    },
    ...(manage === undefined ? [] : manageTools(runtime, manage, usable)),
  ];
}

/** A name a URI could hold, as `computerMethods` asks, or the sentence saying it is not. */
const nameOf = (input: unknown): { said: string } | { name: string } => {
  const name = said(object(input).name);
  if (name === undefined || /[/?]/.test(name)) return { said: 'Which computer? Give its name, with no / or ?.' };
  return { name };
};

/** The tools that make, start, stop and remove a computer, over what a client's methods call. */
export function manageTools(runtime: ComputerRuntime, manage: Manage, mine: (id: string, at: SessionlessToolCall) => Promise<boolean>): HostTool[] {
  /** The owner a change is made as: the turn's person, and nobody for the host's own turn. */
  const ownerOf = (at: SessionlessToolCall): Owner | undefined => {
    const person = at.person();
    return person === undefined || person === 'host' ? undefined : person as Owner;
  };
  /** A machine this caller may use, by the name a call gave, or the sentence saying there is none. */
  const reach = async (input: unknown, at: SessionlessToolCall): Promise<{ said: string } | { name: string }> => {
    const asked = nameOf(input);
    if ('said' in asked) return asked;
    const found = (await runtime.list()).find((one) => one.id === asked.name);
    return found === undefined || !await mine(found.id, at) ? { said: `There is no computer called ${asked.name}.` } : { name: found.id };
  };
  /** What a refused change says: the provider's own sentence, as the answer rather than a throw. */
  const tried = async (work: () => Promise<string>): Promise<string> => {
    try { return await work(); }
    catch (error) { return error instanceof Error ? error.message : String(error); }
  };
  const nameInput = (what: string) => ({
    type: 'object' as const,
    properties: { name: { type: 'string', description: `The name of the computer to ${what}, as in its computer:// URI.` } },
    required: ['name'],
  });
  const state = (verb: 'start' | 'stop', put: string, title: string, description: string): HostTool => ({
    definition: {
      name: `${verb}_computer`,
      title,
      description,
      inputSchema: nameInput(verb),
      annotations: { title, readOnlyHint: false, openWorldHint: false },
    },
    effects: { writes: true },
    sessionless: true,
    grant: PUT,
    run: async (input, at) => {
      if (!at.may(PUT)) return at.refusal(PUT);
      const held = await reach(input, at);
      if ('said' in held) return held.said;
      return tried(async () => {
        await manage.provider.setState(held.name, put);
        await manage.refresh();
        return `computer://${held.name} is ${put}.`;
      });
    },
  });
  return [
    {
      definition: {
        name: 'create_computer',
        title: 'Create Computer',
        description: 'Make a computer from a manifest, as a person does by writing computer://<name>. It runs until it is removed. Read computer://<name>/capabilities for what this host accepts.',
        inputSchema: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'The name of the computer, with no / or ?.' },
            manifest: { type: 'object', description: 'The manifest: image, cpus, memory, profile and the other fields this host accepts. Leave it out for this host\'s defaults.' },
          },
          required: ['name'],
        },
        annotations: { title: 'Create Computer', readOnlyHint: false, openWorldHint: false },
      },
      effects: { writes: true, network: true },
      sessionless: true,
      grant: PUT,
      run: async (input, at) => {
        if (!at.may(PUT)) return at.refusal(PUT);
        const asked = nameOf(input);
        if ('said' in asked) return asked.said;
        const manifest = object(input).manifest;
        const owner = ownerOf(at);
        return tried(async () => {
          await manage.provider.create(
            asked.name,
            { data: manifest === undefined ? '' : JSON.stringify(manifest), encoding: 'utf-8' },
            owner,
          );
          await manage.refresh();
          return `computer://${asked.name} is running. Read it with get_computer, or run something in it with run_in_computer.`;
        });
      },
    },
    state('start', 'running', 'Start Computer', 'Start a computer that is stopped, or let a suspended one go on.'),
    state('stop', 'stopped', 'Stop Computer', 'Stop a running computer. It keeps its disk and can be started again.'),
    {
      definition: {
        name: 'remove_computer',
        title: 'Remove Computer',
        description: 'Remove a computer. Nothing on it survives.',
        inputSchema: nameInput('remove'),
        annotations: { title: 'Remove Computer', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      },
      effects: { destructive: true },
      sessionless: true,
      grant: DELETE,
      run: async (input, at) => {
        if (!at.may(DELETE)) return at.refusal(DELETE);
        const held = await reach(input, at);
        if ('said' in held) return held.said;
        return tried(async () => {
          await manage.provider.destroy(held.name, ownerOf(at));
          await manage.refresh();
          return `${held.name} is gone.`;
        });
      },
    },
  ];
}
