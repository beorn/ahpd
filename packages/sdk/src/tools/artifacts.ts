import { required } from '../utils/toolinput.js';
import type { HostTool } from '../types/host.js';
import type { Bag } from '../types/common.js';

/**
 * The tools an agent gets for recording what its session produced or found,
 * under VS Code's names.
 *
 * `artifactServerTools.ts` in the reference host names three, and its
 * `sessionArtifactCollection.ts` says what an entry is and what each answer
 * says. Both are copied rather than redesigned: an entry is `{ id, type,
 * label, isArtifact, link?, uri?, commitHash?, isGitHub? }`, the list lives
 * on the session's `_meta` under `agentHost/sessionArtifacts`, and the window
 * draws it beside the input as pills. The refusals are its refusals, word for
 * word, since the model reads them to fix the call.
 */

/** The key the reference client reads the list from. */
export const ARTIFACTS_META = 'agentHost/sessionArtifacts';

const TYPES = ['pullRequest', 'issue', 'commit', 'website', 'file', 'resource'] as const;
type ArtifactType = typeof TYPES[number];
const LINKED: ReadonlySet<ArtifactType> = new Set(['pullRequest', 'issue', 'website', 'commit']);
const ADDRESSED: ReadonlySet<ArtifactType> = new Set(['file', 'resource']);
const GITHUB: ReadonlySet<ArtifactType> = new Set(['pullRequest', 'issue']);

const ADD = 'add_artifact_or_reference';
const REMOVE = 'remove_artifact_or_reference';
const LIST = 'list_artifacts_and_references';

/**
 * The three names together, for the hosts that gate the set as one: the
 * reference host offers artifact tools on its root config's word alone, so a
 * host that mirrors it needs the set as one list, as `session.ts' names of
 * the session tools and `shell.ts' names of the shell tools are.
 */
export const ARTIFACT_TOOL_NAMES: readonly string[] = [ADD, REMOVE, LIST];

/**
 * The root config key the reference host answers for this set, `false` unless
 * the installation asks for the tools: what the mirror in
 * `vscoderootconfig.ts` declares on this host's behalf.
 */
export const ENABLE_ARTIFACT_TOOLS = 'artifactTools';

/** The root key that lets an agent choose how the chat shows what it records, VS Code's `chatResources`. */
export const ENABLE_CHAT_RESOURCES = 'chatResources';

/** How the chat shows a recorded entry: a pill of its own, or that and above the chat input. */
export const ARTIFACT_MODES = ['pinned', 'aboveInput'] as const;
export type ArtifactMode = typeof ARTIFACT_MODES[number];
const isArtifactMode = (value: unknown): value is ArtifactMode => (ARTIFACT_MODES as readonly unknown[]).includes(value);

/** One entry, as the tool takes it and as it is kept. */
export interface Artifact {
  id: string;
  type: ArtifactType;
  label: string;
  isArtifact: boolean;
  link?: string;
  uri?: string;
  commitHash?: string;
  isGitHub?: boolean;
  /** How the agent asked the chat to show it. */
  mode?: ArtifactMode;
  /** Counts the changes of `mode` after the first, so a client can tell a new request from one it applied. */
  modeRevision?: number;
  /**
   * The chat, and the turn, that recorded it, so an integration reads as that chat.
   * https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/artifactIntegrations/common/artifactIntegration.ts#L19-L22
   */
  origin?: { chat: string; turnId?: string };
}

/**
 * A link opens outside, in whatever the desktop hands the scheme to, so only
 * the web is allowed: a `file:` link on an agent-labelled pill would launch a
 * local target.
 */
const requireWebLink = (value: unknown, field: string, tool: string): string => {
  const link = required(value, field, tool).trim();
  let scheme: string;
  try { scheme = new URL(link).protocol; }
  catch { throw new Error(`Invalid ${tool} input: ${field} must be an absolute http(s) URL.`); }
  if (scheme !== 'http:' && scheme !== 'https:')
    throw new Error(`Invalid ${tool} input: ${field} must be an http(s) URL, but was '${scheme}'.`);
  return link;
};

/**
 * A URI the client can parse: with a scheme, and not a Windows drive letter
 * pretending to be one, which parses and then draws nothing.
 */
const requireUri = (value: unknown, field: string, tool: string): string => {
  const uri = required(value, field, tool).trim();
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(uri)?.[1];
  if (scheme === undefined || scheme.length === 1)
    throw new Error(`Invalid ${tool} input: ${field} must be an absolute URI including its scheme, such as 'file:///path/to/file' \u2014 not a plain file system path.`);
  return uri;
};

/** Whether a pull request or issue link is GitHub's, which the window draws with its mark. */
export const isGitHubLink = (link: string): boolean => {
  try {
    const { hostname } = new URL(link);
    return hostname === 'github.com' || hostname === 'www.github.com' || hostname.endsWith('.github.com') || hostname.startsWith('github.');
  }
  catch { return false; }
};

/** One entry of `add_artifact_or_reference`, checked the way the reference host checks it. */
/**
 * One entry of the tool's input. `acceptsMode` says whether `mode` is read;
 * otherwise it is ignored like any unknown field, even an invalid one, as
 * VS Code's host ignores it without chat resources.
 * https://github.com/microsoft/vscode/blob/ddbdd50a9ed1/src/vs/platform/agentHost/common/sessionArtifactCollection.ts#L94-L115
 */
export const parseArtifact = (raw: unknown, tool: string, prefix?: string, acceptsMode = false): Omit<Artifact, 'id'> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error(`Invalid ${tool} input: ${prefix ? `${prefix} must be an object.` : 'expected an object.'}`);
  const args = raw as Record<string, unknown>;
  const field = (name: string): string => (prefix ? `${prefix}.${name}` : name);
  const type = args.type;
  if (typeof type !== 'string' || !(TYPES as readonly string[]).includes(type))
    throw new Error(`Invalid ${tool} input: ${field('type')} must be one of ${TYPES.join(', ')}.`);
  if (typeof args.isArtifact !== 'boolean')
    throw new Error(`Invalid ${tool} input: ${field('isArtifact')} must be a boolean \u2014 true for an artifact, false for a reference.`);
  const kind = type as ArtifactType;
  const mode = acceptsMode ? args.mode : undefined;
  if (mode !== undefined && !isArtifactMode(mode))
    throw new Error(`Invalid ${tool} input: ${field('mode')} must be one of ${ARTIFACT_MODES.join(', ')}.`);
  const out: Omit<Artifact, 'id'> = { type: kind, label: required(args.label, field('label'), tool).trim(), isArtifact: args.isArtifact };
  if (mode !== undefined) out.mode = mode;
  if (LINKED.has(kind)) out.link = requireWebLink(args.link, field('link'), tool);
  if (ADDRESSED.has(kind)) out.uri = requireUri(args.uri, field('uri'), tool);
  if (kind === 'commit') out.commitHash = required(args.commitHash, field('commitHash'), tool).trim();
  if (out.link !== undefined && GITHUB.has(kind)) out.isGitHub = isGitHubLink(out.link);
  return out;
};

/** The batch, or the older single-entry shape, which is still taken. */
export const parseArtifacts = (raw: unknown, tool: string, acceptsMode = false): Omit<Artifact, 'id'>[] => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Invalid ${tool} input: expected an object.`);
  const items = (raw as Record<string, unknown>).items;
  if (items === undefined) return [parseArtifact(raw, tool, undefined, acceptsMode)];
  if (!Array.isArray(items) || items.length === 0) throw new Error(`Invalid ${tool} input: items must be a non-empty array.`);
  return items.map((item, index) => parseArtifact(item, tool, `items[${index}]`, acceptsMode));
};

/** What makes two entries the same one: the thing they point at. */
const valueOf = (one: Omit<Artifact, 'id'>): string => one.link ?? one.uri ?? one.commitHash ?? '';

const noun = (isArtifact: boolean): string => (isArtifact ? 'artifact' : 'reference');

const describe = (one: Artifact): string => {
  const value = valueOf(one);
  return `${one.id} (${one.type}, ${noun(one.isArtifact)}) ${one.label}${value ? ` \u2014 ${value}` : ''}`;
};

/** One `add` outcome: the list as it now stands, the entry it is about, and how it was answered. */
export interface Recorded {
  held: Artifact[];
  artifact: Artifact;
  status: string;
}

/*
 * The reference's `addOrPromoteArtifact`, copied rather than redesigned.
 *
 * A value the session already holds as a reference is promoted to an artifact
 * in place and keeps the id it had; a new value is added under a minted id;
 * anything else is already recorded. An artifact arriving as a reference is
 * never downgraded, which is the half a duplicate answer has to protect.
 */
export const recordArtifact = (held: Artifact[], one: Omit<Artifact, 'id'>, mintId: () => string): Recorded => {
  const same = held.find((other) => valueOf(other) === valueOf(one));
  if (same === undefined) {
    const made: Artifact = { id: mintId(), ...one };
    return { held: [...held, made], artifact: made, status: `Added ${noun(one.isArtifact)}` };
  }
  /*
   * Recorded again with another mode asks again: the entry takes the mode, and
   * `modeRevision` moves where it had one before, so a client can tell a new
   * request from one it applied.
   * https://github.com/microsoft/vscode/blob/ddbdd50a9ed1/src/vs/platform/agentHost/common/sessionArtifactCollection.ts#L170-L178
   */
  if (one.mode !== undefined && same.mode !== one.mode && !(same.isArtifact === false && one.isArtifact === true)) {
    const updated: Artifact = { ...same, mode: one.mode, ...(same.mode !== undefined ? { modeRevision: (same.modeRevision ?? 0) + 1 } : {}) };
    return { held: held.map((other) => (other === same ? updated : other)), artifact: updated, status: `Updated how the chat shows the ${noun(same.isArtifact)}` };
  }
  if (same.isArtifact === false && one.isArtifact === true) {
    // The reference's request for how to show it stays unless the input replaces it.
    const mode = one.mode ?? same.mode;
    // The origin it was recorded with stays, as its id does.
    const origin = same.origin ?? one.origin;
    const artifact: Artifact = {
      id: same.id,
      ...one,
      ...(origin === undefined ? {} : { origin }),
      ...(mode === undefined ? {} : { mode }),
      ...(same.modeRevision === undefined ? {} : { modeRevision: same.modeRevision }),
    };
    return {
      held: held.map((other) => (other === same ? artifact : other)),
      artifact,
      status: 'Promoted artifact',
    };
  }
  return { held, artifact: same, status: 'Already recorded' };
};

/** The recorded list, as a store holds it; a malformed entry is left out rather than drawn wrong. */
export const artifactsIn = (held: Bag[] | undefined): Artifact[] => (held ?? []).flatMap((raw) => {
  if (typeof raw.id !== 'string' || typeof raw.label !== 'string' || typeof raw.type !== 'string' || !(TYPES as readonly string[]).includes(raw.type)) return [];
  if (raw.isArtifact !== undefined && typeof raw.isArtifact !== 'boolean') return [];
  const one: Artifact = { id: raw.id, type: raw.type as ArtifactType, label: raw.label, isArtifact: raw.isArtifact ?? true };
  if (typeof raw.link === 'string') one.link = raw.link;
  if (typeof raw.uri === 'string') one.uri = raw.uri;
  if (typeof raw.commitHash === 'string') one.commitHash = raw.commitHash;
  if (typeof raw.isGitHub === 'boolean') one.isGitHub = raw.isGitHub;
  if (isArtifactMode(raw.mode)) one.mode = raw.mode;
  if (typeof raw.modeRevision === 'number' && Number.isSafeInteger(raw.modeRevision) && raw.modeRevision > 0) one.modeRevision = raw.modeRevision;
  const origin = raw.origin as Bag | undefined;
  if (typeof origin === 'object' && origin !== null && typeof origin.chat === 'string' && origin.chat !== '') {
    one.origin = { chat: origin.chat, ...(typeof origin.turnId === 'string' && origin.turnId !== '' ? { turnId: origin.turnId } : {}) };
  }
  return [one];
});

const CLASSIFICATION = 'An issue or pull request you create or attempt to fix, change, or unblock is an artifact; inspection or review alone makes it a reference.';

const entrySchema = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: [...TYPES], description: 'The kind of artifact or reference. Use `resource` only when no other kind applies.' },
    label: { type: 'string', description: 'Short label shown to the user.' },
    isArtifact: { type: 'boolean', description: `Required. \`true\` for an artifact, \`false\` for a reference. ${CLASSIFICATION} Other artifacts are deliverables the user requested or standalone results they are clearly likely to reopen, download, or reuse, such as a report the user asked for. References are existing resources the user should look at because of this task.` },
    link: { type: 'string', description: 'URL of the pull request, issue, commit or website. Required for those kinds.' },
    uri: { type: 'string', description: 'Absolute URI including its scheme. For a local file, pass a file URI such as `file:///C:/path/to/file`, not a plain file system path such as `C:\\path\\to\\file`. Required for the `file` and `resource` kinds.' },
    commitHash: { type: 'string', description: 'The commit hash. Required for the `commit` kind.' },
  },
  required: ['type', 'label', 'isArtifact'],
};

/** Offered only while chat resources are on: how the chat shows a recorded file, VS Code's description. */
const modeProperty = {
  type: 'string',
  enum: [...ARTIFACT_MODES],
  description: 'Optional, for files. How the chat shows the file; omit it to list the file with the others. `pinned` gives it a pill of its own. `aboveInput` also shows it above the chat input, for example a status or plan Markdown file you keep updating. The user can change it afterwards. Recording the file again with another mode asks again.',
};
const entrySchemaWithMode = { ...entrySchema, properties: { ...entrySchema.properties, mode: modeProperty } };

export const artifactTools = (): HostTool[] => [
  {
    definition: {
      name: ADD,
      title: 'Add Artifact or Reference',
      description: `Record one or more artifacts or references so they are surfaced next to the chat input. Use \`items\` and batch related entries in one call when practical. Registration is optional, not an inventory of everything saved; default to no registration. ${CLASSIFICATION} Other artifacts are deliverables the user requested or standalone results they are clearly likely to reopen, download, or reuse, such as a report or plan the user asked for. References are noteworthy existing resources the user will likely want to view. Do not record routine files, scratch files, caches, logs, intermediate results, or configuration snapshots unless the user asked for them as deliverables; persistence or location outside the workspace is not an eligibility signal. Do not record incidental resources, commits you create unless the user asks, or sessions and chats created with session-management tools. Never create, copy, or relocate a file solely to have an artifact to register.`,
      inputSchema: {
        type: 'object',
        properties: {
          items: { type: 'array', minItems: 1, description: 'Artifacts and references to record in this call. Batch related entries when practical.', items: entrySchema },
        },
        required: ['items'],
      },
      annotations: { readOnlyHint: false },
    },
    /*
     * The reference's rule: the add tool is never deferred, so the model reads
     * its description, which says when to record one, from the first turn;
     * remove and list are, since the model reaches them by tool search once it
     * has something recorded. The reference says nothing else about the set:
     * its first-turn instruction is the integrations' list of kinds, which
     * this host does not have.
     * https://github.com/microsoft/vscode/blob/1564f100807a/src/vs/platform/agentHost/node/shared/artifactServerTools.ts#L74-L93
     */
    deferLoading: false,
    /*
     * With chat resources on, each entry takes `mode` too, as VS Code's host
     * swaps in its input schema with the mode property.
     * https://github.com/microsoft/vscode/blob/ddbdd50a9ed1/src/vs/platform/agentHost/node/shared/artifactServerTools.ts#L188-L192
     */
    forSession: (session) => (session.rootConfig?.[ENABLE_CHAT_RESOURCES] !== true ? undefined : {
      definition: {
        inputSchema: {
          type: 'object',
          properties: {
            items: { type: 'array', minItems: 1, description: 'Artifacts and references to record in this call. Batch related entries when practical.', items: entrySchemaWithMode },
          },
          required: ['items'],
        },
      },
    }),
    run: (input, at) => {
      const wanted = parseArtifacts(input, ADD, at.rootConfig()[ENABLE_CHAT_RESOURCES] === true);
      for (const one of wanted) {
        if (one.uri !== undefined && /^agent-host-session:/i.test(one.uri))
          throw new Error(`Invalid ${ADD} input: sessions and chats created with session-management tools must not be recorded as artifacts or references.`);
      }
      const said: string[] = [];
      let held = artifactsIn(at.artifacts());
      // The chat and the turn that recorded it, as the reference's tool writes them.
      // https://github.com/microsoft/vscode/blob/9f04a0193e28/src/vs/platform/agentHost/node/shared/artifactServerTools.ts#L257
      const turnId = at.turn();
      const origin = { chat: at.chat, ...(turnId === undefined ? {} : { turnId }) };
      for (const one of wanted) {
        const recorded = recordArtifact(held, { ...one, origin }, () => crypto.randomUUID());
        held = recorded.held;
        said.push(`${recorded.status}: ${recorded.artifact.id}`);
      }
      at.setArtifacts(held as unknown as Bag[]);
      return said.join('\n');
    },
  },
  {
    definition: {
      name: REMOVE,
      title: 'Remove Artifact or Reference',
      description: 'Remove an artifact or reference from this session by id.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', description: `The id returned by \`${ADD}\` or \`${LIST}\`.` } },
        required: ['id'],
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    deferLoading: true,
    run: (input, at) => {
      const id = input.id;
      if (typeof id !== 'string' || id.length === 0) throw new Error(`Invalid ${REMOVE} input: id must be a non-empty string.`);
      const held = artifactsIn(at.artifacts());
      const gone = held.find((one) => one.id === id);
      if (gone === undefined) return `No artifact or reference with id ${id}.`;
      at.setArtifacts(held.filter((one) => one !== gone) as unknown as Bag[]);
      return `${gone.isArtifact ? 'Removed artifact' : 'Removed reference'}: ${gone.id}`;
    },
  },
  {
    definition: {
      name: LIST,
      title: 'List Artifacts and References',
      description: 'List the artifacts and references recorded on this session, with their ids.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
    },
    deferLoading: true,
    run: (_input, at) => {
      const held = artifactsIn(at.artifacts());
      return held.length === 0 ? 'No artifacts or references recorded for this session.' : held.map(describe).join('\n');
    },
  },
];
