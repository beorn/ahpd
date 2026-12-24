---
title: The flow form picks nodes and shows them
created: 2026-12-21
refs:
  - git://1a91d8d12 - the commit on feat/messaging-whatsapp-flow where these facts were checked
  - "[code://packages/flow/src/schema.ts#L25](../../packages/flow/src/schema.ts#L25) - `nextNode`, a plain text field for every field that names a node"
  - "[code://packages/sdk/src/plugins/plugins.ts#L1063-L1076](../../packages/sdk/src/plugins/plugins.ts#L1063-L1076) - `enumDynamic`, which asks the server for choices, and only for session config"
  - https://github.com/ahpio/ahpw/blob/feat/plugin-explorers-inbox/src/resources/lists/Page.tsx#L68-L78 - ahpw's list detail page, which shows an object field as JSON
---

# The flow form picks nodes and shows them

A person who edits a flow types each node id by hand: `next`, `on_error`, `on_max.next`, `timeout.next`, an option's `next` and a branch's `next`.
A typo is found only on save.
The detail page shows `nodes` as one JSON block, so a person cannot read a flow there.
Softov asked for a proposal on 2026-12-21.

## What others do

n8n and Activepieces draw a flow as a graph, and a link is an edge that a person drags, so there is no id to type.
JSON Schema has no keyword for "one of the keys of another part of this document": each form library adds its own.

## What ahpd has today

Every field that names a node is a string with no choices ([`nextNode`](../../packages/flow/src/schema.ts#L25)).
`enumDynamic` asks the server for choices, and only session config answers it ([plugins.ts](../../packages/sdk/src/plugins/plugins.ts#L1063-L1076)).
The form's own data, which holds the node ids, never reaches the server while a person types.
ahpw's list detail page shows each object field as JSON.

## Who writes

`packages/flow/src/schema.ts` on this branch, and scena's `SchemaForm` and ahpw's `lists/Page.tsx`, which other ahpw branches also change.

## The change

Two parts, each of use to any plugin kind, not only flows.

1. A schema keyword for choices taken from the form's own value.
   A string field with `"x-ahpd-keysOf": "/nodes"` takes the keys of the object at that JSON pointer in the form's value as its choices.
   `SchemaForm` draws it as a combobox: the choices are listed, and a typed value is still accepted, so a node can be named before it exists.
   `@ahpd/flow` puts it on every field that names a node.
   A flow node's `flow` field gets `"x-ahpd-rowsOf": "x-ahpd-flows://"`, whose choices are the rows of that list.
   The SDK's `schemaGaps` check accepts both keywords.
2. The detail page shows a map field as cards.
   An object field whose schema has `additionalProperties` as an object schema shows one card for each entry, titled with the key.
   A card shows the entry's fields as `SchemaForm` shows them read only, so the `if`/`then` per node type applies, and a card is folded by default.
   `"x-ahpd-summary": ["type", "text"]` on the entry schema names the fields a folded card shows.

A graph view of a flow is a later step, and these two keywords stay of use in it.

## Open points

- The `node` field of a `flow` node names a node of another flow, so its choices depend on the `flow` field. It stays plain text in this change.
- Whether the keywords go to scena as general features, or stay ahpw's.
