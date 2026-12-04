# Accounts

`@hallohuman/hightea-accounts` moves a host-owned Codex ACP agent to the account Ag selects after a confirmed provider limit.
It retains the native conversation and retries the same failed turn before queued messages run.
Ag owns the choice and quota policy; the host owns pause, revision checks and native-session handover.

Load this package as an ahpd plugin and grant it `agent:list`, `agent:put`, `agent:host`, `session:state`, `chat:turns` and `chat:send`.
It adds no AHP method, channel, timer or account store.

The agent record must use the `acp` engine and run `ag acp codex`.
Its arguments must name the current account explicitly with `--account NAME`.
Its `config.env.CODEX_HOME` must match the existing profile root returned by `ag profile codex roots NAME --json`.
The plugin checks that match before changing the record.
The selected account replaces both values together; other record fields stay intact.
An initial `--account auto` does not identify the running account, so automatic handover reports that ambiguity without changing it.

The installed Ag must provide `route handover --json` and the ACP launch path that transfers native conversation state before resume.
The ACP backend must preserve `ag.acpError` and implement turn resume.
Plain error text, HTTP 429 wording and temporary overloads do not trigger a move.
The first supported scope is host-owned agents and host-owned sessions.
User-owned records and sessions remain subject to their existing access rules.

A failed choice, stale revision or refused native resume leaves the failed turn held and raises an alert with the cause.
An account already limited on that turn is never selected again by the caller.
Correct the reported cause and retry the held turn through the existing chat controls.
No account, credential or production configuration changes when this package is installed alone.
