# @ahpd/flow

[![npm](https://img.shields.io/npm/v/%40ahpd%2Fflow)](https://www.npmjs.com/package/@ahpd/flow)
[![CI](https://github.com/ahpio/ahpd/actions/workflows/ci.yml/badge.svg)](https://github.com/ahpio/ahpd/actions/workflows/ci.yml)
![license MIT](https://img.shields.io/badge/license-MIT-blue)
![node >=22](https://img.shields.io/badge/node-%3E%3D22-5fa04e)
![Agent Host Protocol 1.1.0](https://img.shields.io/badge/AHP-1.1.0-0b7285)

[ahpio.com](https://ahpio.com) · [Docs](https://ahpio.github.io/ahpd/)

Flows for the [`@ahpd/server`](https://www.npmjs.com/package/@ahpd/server) daemon. A flow is a graph of nodes that answers a conversation with no model: menus, questions, tool calls and handoffs. The same flow runs a WhatsApp conversation through [`@ahpd/messaging`](https://www.npmjs.com/package/@ahpd/messaging), a `flow:<id>` participant in a host conversation, a `flow` session, or the `flow_run` tool.

Part of [ahpd](https://github.com/ahpio/ahpd). The source is in [`packages/flow`](https://github.com/ahpio/ahpd/tree/main/packages/flow).

## Install

```bash
ahpd plugin install @ahpd/flow
ahpd restart
```

Update, remove and one-run flags such as `--plugin` are in [Plugins](https://github.com/ahpio/ahpd/blob/main/docs/server/PLUGINS.md).

## Options

In the configuration file, with every option set:

```json
{
  "plugins": [{
    "name": "@ahpd/flow",
    "options": {
      "onEnd": "close",
      "onError": { "to": "waiting", "team": "team:support", "text": "Desculpe, algo deu errado." },
      "locale": "pt-BR",
      "maxSteps": 32,
      "defaultCallTimeoutMs": 30000
    }
  }]
}
```

| Option | Default | What it does |
| --- | --- | --- |
| `onEnd` | `close` | Where a messaging conversation goes when its flow ends with no handoff. `close` closes it, and the contact's next message opens it again. `waiting` puts it in the waiting queue. `stay` leaves it with the flow, and the contact's next message starts the flow again |
| `onError.to` | `waiting` | Where a messaging conversation goes when its flow fails: `waiting`, `close` or `stay` |
| `onError.team` | | The team queue for `waiting`, such as `team:support`. The general queue when unset |
| `onError.text` | the default message | The message the contact gets when the flow fails, in every language. `""` sends no message |
| `locale` | English | The language of the default messages, for a flow that sets no `locale`. The plugin ships `pt` and `es` |
| `maxSteps` | `32` | The most nodes a run walks for one message before it fails |
| `defaultCallTimeoutMs` | `30000` | How long a `tool` node waits for its tool when the node sets no `timeout`, in milliseconds |

A flow fails when a node cannot run: a `tool` node fails with no `on_error`, a `flow` node goes to a flow that does not exist, or a run walks more than `maxSteps` nodes. The contact gets the message, the run starts over, and the conversation goes where `onError.to` says. The default message is "Sorry, something went wrong." with a line for each destination, in the flow's `locale`, else the plugin's `locale`.

## A flow

Each flow is a file in `<configDir>/flows/<id>.yaml` (or `.json`), and a row of the Flows list on `x-ahpd-flows://`. The list's create and edit forms show each node the fields of its type.

```yaml
id: welcome
title: Welcome
locale: pt-BR
entry: menu
nodes:
  menu:
    type: ask
    text: "Oi {{contact.name}}! Como podemos ajudar?"
    options:
      - { key: invoice, label: Segunda via, next: invoice }
      - { key: human, label: Falar com alguém, next: human, match: [{ type: contains, values: [atendente, humano] }] }
    timeout: { after: 30m, next: bye }
  invoice:
    type: tool
    tool: crm_invoices_open
    params: { clientId: "{{contact.crm.clientId}}" }
    as: run.invoices
    on_error: human
    next: sent
  sent:
    type: say
    text: "Sua fatura vence em {{run.invoices.oldest.due}}."
  human:
    type: handoff
    team: team:support
    text: Um atendente vai continuar por aqui.
  bye:
    type: say
    text: Até mais!
```

| Field | What it is |
| --- | --- |
| `id` | A slug: letters, digits, `-` and `_` |
| `entry` | The node a new run starts at |
| `nodes` | Each node by its id |
| `owner` | Whom the flow's tools run as when the conversation's connector names nobody, such as `user:maria` |
| `locale` | The language of the messages the plugin sends for this flow, such as `pt-BR` |

[examples/](https://github.com/ahpio/ahpd/tree/main/packages/flow/examples) has four flows that call each other: one identifies the contact, one serves clients, one serves visitors, and one opens a support ticket.

## Nodes

| Type | Fields | What it does |
| --- | --- | --- |
| `say` | `text`, or `media`, or `template`, and `next` | Sends a message, then goes on |
| `ask` | `text`, `options`, `menu`, `button`, `var`, `attempts`, `on_invalid`, `on_max`, `timeout`, `next` | Sends a question and waits for the answer |
| `router` | `branches` of `when` or `else`, and `next` | Picks a branch on the vars. Sends nothing |
| `set` | `vars` of `{ var, value }`, and `next` | Sets vars. A `value` is a template, and an empty one clears the var |
| `tool` | `tool`, `params`, `as`, `timeout`, `on_error`, `next` | Runs a tool and keeps its answer in `as` |
| `flow` | `flow`, `node`, `return`, `next` | Goes to another flow, at its `entry` or at `node`. With `return: true`, comes back to `next` when that flow ends |
| `handoff` | `team`, or `person`, or `bot`, and `text`, `note` | Hands the conversation over, and ends the run |
| `agent` | `bot`, `note` | Hands the conversation to a bot, and ends the run |
| `wait` | `after`, `next` | Waits, such as `30s`, `5m` or `1h` |
| `end` | `result` | Ends the run, or goes back to the flow that called this one |

A node with no `next` ends the run. Any node can have `tags`, labels added to the contact when the run gets to the node. A tag written `-label` removes `label`.

## Questions

An `ask` node shows its `options` and waits. An answer picks an option in this order: the button or list row the contact tapped, the number or label they typed, then the first option whose `when` holds and whose `match` hits.

```yaml
- key: finance             # the button or row id
  label: Financeiro        # shown; an option with no label only matches typed text
  description: Boletos     # list rows only
  match:                   # typed text: any one matcher that hits
    - { type: contains, values: [financeiro, boleto] }
  var: run.choice          # keep the answer here
  when: run.invoices.count > 0   # shown and matched only when this holds
  next: invoice
```

| Matcher `type` | Matches |
| --- | --- |
| `any` | Any answer |
| `exact`, `contains`, `prefix` | One of `values`, with no regard to case |
| `regex` | `pattern`, with no regard to case |
| `key` | A tapped button or row whose key is one of `values` |
| `br_document` | A valid CPF or CNPJ, kept as digits and letters only |
| `date` | A date, kept as `YYYY-MM-DD` |
| `email` | An email address, kept in lower case |
| `phone` | A phone number, kept as digits |

`menu` says how a channel draws the options:

| `menu` | Draws |
| --- | --- |
| `auto` (default) | Up to 3 as buttons, up to 10 as a list, more as numbered text |
| `buttons` | Buttons. More than 3 options is an error |
| `list` | A list of up to 10 rows, opened with the `button` text (at most 20 characters) |
| `none` | Text only. The options go where the text says `{{OPTIONS}}` |

`attempts` (default 3) counts each time the question is sent. An answer that matches nothing sends `on_invalid.text` (else the question) again, or goes to `on_invalid.next`. One more than `attempts` sends `on_max.text` and goes to `on_max.next`, and with no `next` the run ends. A menu pick starts the count again, and an option with `var` does not.

`timeout` goes to `timeout.next` when no answer comes in `timeout.after`. The plugin keeps the time it is due, so a restart fires a timeout that passed and sets the timer again for one that did not. A `wait` node is the same.

## Variables

| Prefix | Kept on | For |
| --- | --- | --- |
| `contact.*` | The messaging contact | Every flow and bot that talks to the contact |
| `conversation.*` | The run | This conversation |
| `run.*` (or no prefix) | The run | This run |
| `input` | | The answer to the question at hand |

`{{path}}` puts a var in a text. A `when` is a safe expression with `==`, `!=`, `<`, `>`, `<=`, `>=`, `contains`, `startsWith`, `exists`, `and`, `or`, `not` and parentheses, and no JavaScript. A run starts with `contact.name`, `contact.phone` and each var the contact has, such as `contact.crm.clientId`.

## Tools

A `tool` node runs a host tool by its name: a plugin tool, an MCP server's tool or a connector action. In a messaging conversation, these are the tools `/mcp` offers the owner of the conversation's connector, else the flow's `owner`. A connector the host owns runs the tools as the plugin. A conversation whose owner is a team gets no tools on a host with a users file, and a `tool` node goes to its `on_error`.

The answer is JSON, kept whole in `as`. A `set` node then keeps the fields the flow needs, on the contact if they are `contact.*`. So the tool needs to know nothing about flows, and any MCP tool works.

## Links between flows

A `flow` node names a flow and, optionally, a node of it. The plugin checks these links when it starts, and when a flow is saved or removed, and reports one that does not hold as a problem. A flow can be saved before the flow it goes to. The Validate operation fails on a link that does not hold, and a run that gets to it fails.

## Documentation

| | |
| --- | --- |
| [@ahpd/messaging](https://github.com/ahpio/ahpd/blob/main/packages/messaging/README.md) | Contacts, conversations, responders and the inbox |
| [examples/](https://github.com/ahpio/ahpd/tree/main/packages/flow/examples) | Four flows that identify a contact and serve it |

## License

MIT © Softov
