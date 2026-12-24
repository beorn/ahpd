# @ahpd/whatsapp

[![npm](https://img.shields.io/npm/v/%40ahpd%2Fwhatsapp)](https://www.npmjs.com/package/@ahpd/whatsapp)
[![CI](https://github.com/ahpio/ahpd/actions/workflows/ci.yml/badge.svg)](https://github.com/ahpio/ahpd/actions/workflows/ci.yml)
![license MIT](https://img.shields.io/badge/license-MIT-blue)
![node >=22](https://img.shields.io/badge/node-%3E%3D22-5fa04e)
![Agent Host Protocol 1.1.0](https://img.shields.io/badge/AHP-1.1.0-0b7285)

[ahpio.com](https://ahpio.com) · [Docs](https://ahpio.github.io/ahpd/)

WhatsApp for the [`@ahpd/server`](https://www.npmjs.com/package/@ahpd/server) daemon, through the WhatsApp Business Cloud API. Each phone number is a `whatsapp` connector. Its messages go to [`@ahpd/messaging`](https://www.npmjs.com/package/@ahpd/messaging), and its actions are tools any agent can call.

Part of [ahpd](https://github.com/ahpio/ahpd). The source is in [`packages/whatsapp`](https://github.com/ahpio/ahpd/tree/main/packages/whatsapp).

## Install

```bash
ahpd plugin install @ahpd/whatsapp
ahpd restart
```

Update, remove and one-run flags such as `--plugin` are in [Plugins](https://github.com/ahpio/ahpd/blob/main/docs/server/PLUGINS.md).

## Options

| Option | Default | What it does |
| --- | --- | --- |
| `graphVersion` | `v25.0` | The Graph API version, for a connector that sets none |

## A connector

```json
{
  "id": "support-br",
  "adapter": "whatsapp",
  "owner": "team:support",
  "config": {
    "phoneNumberId": "1001001",
    "wabaId": "9009009",
    "token": "the system user token",
    "appSecret": "the app secret",
    "verifyToken": "a word you choose",
    "responder": "flow://welcome"
  }
}
```

| Field | What it is |
| --- | --- |
| `phoneNumberId` | The phone number's id in Meta's WhatsApp Manager |
| `wabaId` | The WhatsApp Business Account id, for the template actions |
| `token` | A system user access token. |
| `appSecret` | The Meta app's secret, which signs each webhook call. |
| `verifyToken` | The word Meta sends to verify the webhook URL. |
| `responder` | Who answers a new conversation: `flow://<id>` or `bot://<slug>`. With none, it waits in the queue |
| `graphVersion` | The Graph API version for this number |
| `allowPersons` | Whether host persons can link their phone on this number. Default `true` |
| `simulate` | Send nothing to Meta, and keep what would be sent. To try flows and the inbox with no Meta account |

The connector's owner sees its conversations, and its flows run tools as that owner.

## The webhook

In the Meta app, set the webhook URL to `https://<host>/plugins/whatsapp`, the verify token to the connector's `verifyToken`, and subscribe to `messages`. One URL serves every number: a call goes to the connector whose `phoneNumberId` it names. A call that no connector's `appSecret` signed is refused. The connector's Webhook activity view shows the last calls and the ones refused.

## Messages

Text, media, locations, contacts, reactions, button and list replies, and delivery receipts come in. A flow's question goes out as reply buttons (up to 3) or a list (up to 10), as its `menu` says. Media is downloaded and kept with the message.

## Actions

The connector's actions are tools: send a message, a file, a template, buttons, a list, a link button, a location, a contact or a reaction; mark a message read; read stored messages; upload, find and download media; list, create, edit and delete templates; read phone numbers and the business profile, and update it; create a group and get its invite link. `simulate_inbound` puts a message in as if a contact sent it.

## License

MIT © Softov
