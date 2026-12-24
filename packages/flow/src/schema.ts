/**
 * The JSON Schema a client draws a flow's form from.
 *
 * A flow is a map of nodes, and a node's fields depend on its `type`, so the node schema lists
 * `type` and `tags` and adds each type's own fields under `allOf` with `if`/`then`. A form that
 * resolves conditions (scena's `SchemaForm` does, on every object it draws) shows an `ask` node
 * with its question, options and attempts, and a `tool` node with its tool and params. Matchers do
 * the same on their own `type`. The structure is the one `examples/README.md` describes.
 *
 * A node id a field points at (`next`, `on_error`, an option's `next`) is plain text: the ids are
 * the flow's own and are not known to a static schema.
 */

type Schema = Record<string, unknown>;

const text = (title: string, description?: string, extra: Schema = {}): Schema => ({
  type: 'string',
  title,
  ...(description === undefined ? {} : { description }),
  ...extra,
});

const message = (title: string, description?: string): Schema => text(title, description, { format: 'textarea' });

const nextNode = (title = 'Next node', description = 'The node to go to. Empty ends the run.'): Schema => text(title, description);

const varName = (title: string, description: string): Schema => text(title, description);

/** Any JSON value: drawn as JSON text. */
const anyJson = (title: string, description: string): Schema => ({ title, description });

/** `then` for one or more `type` values. */
const when = (types: string[], properties: Schema, required: string[] = []): Schema => ({
  if: { properties: { type: types.length === 1 ? { const: types[0] } : { enum: types } }, required: ['type'] },
  then: { properties, ...(required.length === 0 ? {} : { required }) },
});

const MATCHER_TYPES = ['any', 'exact', 'contains', 'prefix', 'regex', 'br_document', 'date', 'email', 'phone', 'key'];
const MATCHER_LABELS = [
  'Anything (free text)',
  'Exactly one of the values',
  'Contains one of the values',
  'Starts with one of the values',
  'Regular expression',
  'CPF or CNPJ (kept as digits)',
  'Date (kept as YYYY-MM-DD)',
  'E-mail (kept in lower case)',
  'Phone (kept as digits)',
  'Tapped option key',
];

export const matcherSchema: Schema = {
  type: 'object',
  title: 'Matcher',
  properties: {
    type: { type: 'string', title: 'Matches', enum: MATCHER_TYPES, enumLabels: MATCHER_LABELS, default: 'contains' },
  },
  required: ['type'],
  allOf: [
    when(['exact', 'contains', 'prefix', 'key'], {
      values: { type: 'array', title: 'Values', description: 'Any one of these is a match; case does not matter.', items: { type: 'string' } },
    }, ['values']),
    when(['regex'], {
      pattern: text('Pattern', 'A regular expression, at most 200 characters, matched without case.'),
    }, ['pattern']),
  ],
};

export const optionSchema: Schema = {
  type: 'object',
  title: 'Option',
  properties: {
    key: text('Key', 'Sent as the button or list row id. Defaults to the option\'s position.'),
    label: text('Label', 'Shown on the button or list row. With no label the option is never shown: it only matches typed answers.'),
    description: text('Description', 'A second line under the label, in a list only.'),
    match: {
      type: 'array',
      title: 'Match typed answers',
      description: 'The option matches when any one of these hits. A tap, its number or its label always match.',
      items: matcherSchema,
    },
    var: varName('Keep the answer in', 'A var such as contact.document or run.choice. A validator keeps the normalized form.'),
    when: text('Only when', 'An expression; the option is shown and matched only while it is true, such as run.invoices.count > 0.'),
    next: nextNode(),
  },
};

const branchSchema: Schema = {
  type: 'object',
  title: 'Branch',
  properties: {
    when: text('When', 'An expression such as contact.crm.clientId exists or run.lookup.found == true.'),
    else: { type: 'boolean', title: 'Otherwise', description: 'Taken when no branch before it was.' },
    next: nextNode('Go to', 'The node this branch goes to.'),
  },
  required: ['next'],
};

const setEntrySchema: Schema = {
  type: 'object',
  title: 'Variable',
  properties: {
    var: varName('Variable', 'contact.* is kept on the contact, conversation.* for the conversation, run.* (or no prefix) for this run.'),
    value: text('Value', 'A template such as {{run.lookup.client.id}}. Empty clears the variable.'),
  },
  required: ['var'],
};

const NODE_TYPES = ['say', 'ask', 'router', 'set', 'tool', 'flow', 'handoff', 'wait', 'end', 'agent'];
const NODE_LABELS = [
  'Say - send a message',
  'Ask - question with options',
  'Router - branch on variables',
  'Set - set variables',
  'Tool - run a tool',
  'Flow - go to another flow',
  'Handoff - hand over to a team, person or bot',
  'Wait - pause',
  'End - end the run',
  'Agent - hand over to a bot',
];

export const nodeSchema: Schema = {
  type: 'object',
  title: 'Node',
  properties: {
    type: {
      type: 'string',
      title: 'Type',
      enum: NODE_TYPES,
      enumLabels: NODE_LABELS,
      // `text` and `call` are the earlier names of `say` and `tool`.
      enumDynamic: true,
    },
    tags: {
      type: 'array',
      title: 'Tags',
      description: 'Added to the contact when the run reaches this node; -label removes one.',
      items: { type: 'string' },
    },
  },
  required: ['type'],
  allOf: [
    when(['say', 'text'], {
      text: message('Message', 'Templates such as {{contact.name}} are filled in.'),
      media: {
        type: 'object',
        title: 'Media',
        properties: {
          kind: { type: 'string', title: 'Kind', enum: ['image', 'audio', 'video', 'document'] },
          uri: text('URI'),
          caption: text('Caption'),
          filename: text('File name'),
        },
      },
      template: {
        type: 'object',
        title: 'Template',
        description: 'An approved WhatsApp template, for a conversation outside its 24-hour window.',
        properties: {
          name: text('Name'),
          language: text('Language', 'Such as pt_BR.'),
          values: anyJson('Values', 'The template\'s parameters, as a list or a map.'),
        },
      },
      next: nextNode(),
    }),
    when(['ask'], {
      text: message('Question', 'Write {{OPTIONS}} where a numbered list of the options should go.'),
      menu: {
        type: 'string',
        title: 'Show options as',
        enum: ['auto', 'buttons', 'list', 'none'],
        enumLabels: ['Automatic (buttons up to 3, list up to 10)', 'Buttons (up to 3)', 'List (up to 10)', 'Text only'],
        default: 'auto',
      },
      button: text('List button', 'The text on the button that opens a list, at most 20 characters.', { maxLength: 20 }),
      options: { type: 'array', title: 'Options', items: optionSchema },
      var: varName('Keep any answer in', 'Keeps the raw answer whichever option matched.'),
      attempts: { type: 'integer', title: 'Attempts', description: 'How many times it is asked before On max. Default 3.', minimum: 1 },
      on_invalid: {
        type: 'object',
        title: 'On an answer that matches nothing',
        properties: {
          text: message('Re-ask with', 'Sent with the options again. Empty sends the question again.'),
          next: nextNode('Or go to', 'Go to this node instead of asking again.'),
        },
      },
      on_max: {
        type: 'object',
        title: 'On max',
        properties: {
          text: message('Say'),
          next: nextNode('Then go to'),
        },
      },
      timeout: {
        type: 'object',
        title: 'If nobody answers',
        properties: {
          after: text('After', 'Such as 30m or 2h.'),
          next: nextNode('Go to'),
        },
      },
      next: nextNode('Next node', 'For a question with no options: where any answer goes.'),
    }, ['text']),
    when(['router'], {
      branches: { type: 'array', title: 'Branches', description: 'The first one that holds is taken.', items: branchSchema },
    }, ['branches']),
    when(['set'], {
      vars: { type: 'array', title: 'Variables', items: setEntrySchema },
      next: nextNode(),
    }, ['vars']),
    when(['tool', 'call'], {
      tool: text('Tool', 'A host, MCP or connector tool, by name.'),
      params: anyJson('Params', 'The tool\'s input. Values are templates such as {{contact.phone}}.'),
      as: varName('Keep the answer in', 'The tool\'s JSON answer, such as run.lookup.'),
      timeout: text('Timeout', 'Such as 10s. Default 30s.'),
      on_error: nextNode('On error', 'Where a failed or missing tool goes; {{run.lastError}} says why.'),
      next: nextNode(),
    }, ['tool']),
    when(['flow'], {
      flow: text('Flow', 'The flow to go to.'),
      node: text('At node', 'Start there rather than at the flow\'s entry.'),
      return: { type: 'boolean', title: 'Come back', description: 'Return to Next node when that flow ends.' },
      next: nextNode('Next node', 'Where to come back to.'),
    }, ['flow']),
    when(['handoff'], {
      team: text('Team', 'Such as team:support.'),
      person: text('Person', 'Such as user:maria.'),
      bot: text('Bot', 'Such as bot://exo.'),
      text: message('Message', 'Sent before handing over.'),
      note: message('Note', 'For whoever picks the conversation up.'),
    }),
    when(['wait'], {
      after: text('Wait for', 'Such as 30s, 5m or 1h.'),
      next: nextNode(),
    }, ['after', 'next']),
    when(['end'], {
      result: anyJson('Result', 'What the run answers, for a flow run by a tool or an automation.'),
    }),
    when(['agent'], {
      bot: text('Bot', 'Such as bot://exo.'),
      note: message('Note'),
    }),
  ],
};

/** The schema of one flow: what the Flows list's create and edit forms draw. */
export const flowSchema: Schema = {
  type: 'object',
  properties: {
    id: text('Flow ID', 'A slug: letters, digits, - and _.'),
    title: text('Title'),
    description: message('Description'),
    owner: text('Owner', 'Whom the flow\'s tools run as when the conversation\'s connector names nobody, such as user:maria.'),
    locale: text('Language', 'The language of the messages the plugin sends for this flow, such as a failure notice: pt-BR. The plugin\'s locale when empty.'),
    entry: text('Entry node', 'The node a new run starts at.'),
    nodes: {
      type: 'object',
      title: 'Nodes',
      description: 'Each node by its id.',
      additionalProperties: nodeSchema,
    },
  },
  required: ['id', 'entry', 'nodes'],
};
