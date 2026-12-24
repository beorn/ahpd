# Example flows

Four flows that call each other. The node types, options, matchers and vars are in the [package README](../README.md).

| Flow | What it does |
|---|---|
| [identify.yaml](identify.yaml) | Entry flow. Knows the contact already, finds them by phone, or asks for a CPF/CNPJ. Sends them to `clients` or `visitors`. |
| [visitors.yaml](visitors.yaml) | Not a client: sign up, sales, finance, AI, or back. |
| [clients.yaml](clients.yaml) | An identified client: invoice, finance, support ticket, AI, a person. |
| [support.yaml](support.yaml) | A sub-flow `clients` calls and returns from: opens a ticket. |

## Tools

These examples assume a CRM connector that offers these tools.
The names are examples: give a `tool` node the name of a tool your host has.

| Tool | Params | Answer |
|---|---|---|
| `crm_client_find` | `phone` or `document` | `{ "found": true, "client": { "id": "123", "name": "Maria", "document": "52998224725" } }` or `{ "found": false }` |
| `crm_invoices_open` | `clientId` | `{ "count": 2, "oldest": { "due": "10/12/2026", "amount": "99,90", "pix": "000201...", "barcode": "2379..." } }` |
| `crm_ticket_open` | `clientId`, `text` | `{ "protocol": "2026122100042" }` |
| `crm_lead_create` | `name`, `phone`, `email`, `document` | `{ "id": "L-981" }` |

A flow keeps the whole answer with `as`, and a `set` node then keeps the fields it needs on the contact, such as `contact.crm.clientId`.
The next run reads them back, so `identify` does not ask again.
