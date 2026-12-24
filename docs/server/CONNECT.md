# Connect a client

A client needs the host's address and its token.

```bash
ahpd status                              # the address
cat ~/.config/ahpd/connection-token      # the token
```

| Client | What it is |
| --- | --- |
| [ahpw](https://github.com/ahpio/ahpw) | A web UI, as a plugin of the host or on its own |
| VS Code | The Chat view, through its remote agent hosts |
| [ahpc](https://github.com/ahpio/ahpc) | A terminal UI and CLI |

::: code-group

```bash [ahpw in the host]
ahpd plugin install @ahpd/web
ahpd restart
# open http://127.0.0.1:9187/plugins/web/ and sign in with the token
```

```bash [ahpw on its own]
npx @ahpd/web serve --connect ws://127.0.0.1:9187 --token-file ~/.config/ahpd/connection-token
# open http://127.0.0.1:5190/
```

```json [VS Code settings.json]
"chat.remoteAgentHostsEnabled": true,
"chat.remoteAgentHosts": [
  { "name": "ahpd", "address": "ws://127.0.0.1:9187", "connectionToken": "<token>" }
]
```

```bash [ahpc]
npm i -g @softov/ahpc
ahpc --host ws://127.0.0.1:9187 --token <token>
```

:::

In VS Code, `address` may be `127.0.0.1:9187` or a full `ws://` or `wss://` URL. A client passes its `connectionToken` on every bind, loopback included, unless the host was started with `--without-connection-token`.

## The origin rule

A web page may open the socket only from an origin this host serves. The host admits:

- the loopback names at its port over `http`,
- the `resource` origin, when one is set,
- a tunnel's URL, when `tunnelHosts` is on, as for the API,
- the windows of its own clients: VS Code's `vscode-file://vscode-app`, ahp-desk's ahpw windows at `ahpw://localhost` and `http://ahpw.localhost`, and ahp-desk's host list at `ahpio://localhost` and `http://ahpio.localhost`.

ahp-desk run with `tauri dev` loads its host list from its dev server at `http://127.0.0.1:5175`: start the host with `--origin http://127.0.0.1:5175` for it.

A client outside a browser, such as ahpc, sends no `Origin`, and goes on to the token check.

A page from any other origin is refused before the token is read:

```
@gate/ws-foreign-origin: this host does not answer a web page at http://evil.example
```

Name another origin with `--origin <origin>` to admit it: ahpw served on its own, such as the dev server at `http://127.0.0.1:5190`, or ahpapp reaching a `0.0.0.0` host by its address.

## How the token is sent

| Form | Example |
| --- | --- |
| On the URL | `ws://127.0.0.1:9187/?tkn=<token>` |
| As a header | `Authorization: Bearer <token>` |

A browser cannot set headers on a WebSocket, so it uses the URL form.

## Give someone their own access

With a [user directory](USERS.md), each person gets their own token:

```bash
ahpd user add ana --role member
ahpd user token ana --url
```

The URL is shown once. Send it to them; they paste it as the address.
