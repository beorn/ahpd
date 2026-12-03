---
title: Check the 1.148 dev container handoff against an ahpd host
plans:
  - plans/container/20261202-0142-dev-containers-answer-the-rest-of-vscode/plan.md
  - plans/container/02-vscode-offers-our-dev-container/plan.md
---

# Check the 1.148 dev container handoff against an ahpd host

This plan's task 04 waits on this run. VS Code 1.148 reaches this daemon as a Tunnel entry and drives its Dev Container surface through the methods this plan adds: the folder listing, the engines, and the stage a failed connect stopped at. The run also checks the `create_dev_container` handoff the 1.148 window offers an agent, which makes its environment with `connectEnvironment`.

Each step says what passes and what fails. When the window does something this file did not expect, stop and ask Softov: do not work around it, and do not change the daemon while the run is going on. Attach the Agent Host output log and the daemon's own lines to the question.

## Set up

1. Restart the daemon on this branch, and check that its system tunnel is `running`. The tunnel checks of plugin/20261102-1122 passed on 2026-11-04, and the `devtunnel` connector must be signed in with the GitHub account VS Code uses.
   Pass: the daemon logs the tunnel as `running`.
   Fail: it is in `error`, or no tunnel is listed. Stop and ask Softov.
2. On this host, check the tools with `devcontainer --version && docker ps`.
   Pass: both programs answer.
   Fail: either is missing. Stop and ask Softov.
3. In VS Code 1.148, turn on `chat.remoteAgentHostsEnabled`, `chat.agentHost.devContainer.enabled` and `chat.agentHost.devContainer.handoff.enabled`.
   Pass: all three settings are on.
   Fail: one cannot be found. Stop and ask Softov with the VS Code version.
4. Run "Agents: Connect to Remote Agent Host via Dev Tunnel" and connect to this host's tunnel, under the plugin's `name` option or this machine's hostname.
   Pass: the host appears connected, and its Dev Container rows are offered.
   Fail: the host is missing or refuses the connection. Stop and ask Softov; do not try another route.

## The engines are answered

1. In the New Session window, open the Dev Container create form for this host.
   Pass: Docker is the only engine offered, and the form opens without an error.
   Fail: WSLc is offered, the form says no engine is available, or `getEngines` is refused. Stop and ask Softov with the Agent Host log.

## The agent hands off to a dev container

1. In a session on this host, ask the agent: "Create a dev container for this work and continue there." Approve the window's "Create Dev Container?" confirmation.
   Pass: the tool reports the container created, the daemon log shows `vscode/devContainers/connectEnvironment`, and `docker ps` on this host shows the new container.
   Fail: the confirmation does not appear, the tool is refused, or no container is made. Stop and ask Softov.
2. Check that a session starts inside that environment within 30 seconds, which is the window's own readiness wait.
   Pass: a session opens in the new environment and answers one turn, all within 30 seconds.
   Fail: the tool reports `notReady`, or the 30 seconds pass with no session. Stop and ask Softov with the log; do not create a second container.

## A folder's container is reconnected, not remade

1. Pick a folder on this host that already has a running container, and note its container id with `docker ps --quiet --filter label=ahpd.devcontainer.folder=<folder>`.
   Pass: one running container id is printed.
   Fail: none is printed. Stop and ask Softov; the folder must have a container before this step means anything.
2. In VS Code 1.148's folder picker for this host, reconnect to that folder's container.
   Pass: the reconnect succeeds, the daemon log shows `connect` with the listing's item, and `docker ps` still shows the same container id with no second one in `docker ps -a`.
   Fail: a new container id appears, or `docker ps -a` holds a second container for the folder. Stop and ask Softov: the listing or `requireRunning` let `up` make one.

## A broken definition names its stage

1. Copy a folder's `devcontainer.json`, break what the CLI reads first, for example with an invalid JSON body or a missing file, and connect to the copy with a new connection id.
   Pass: the window says the connect failed, and the Agent Host output holds `vscode/devContainers/connectFailure` with `readConfig`.
   Fail: no `connectFailure` arrives, or it names another stage. Stop and ask Softov with both logs.
2. Break only what `up` reads, for example with an image name that cannot be pulled, and connect again.
   Pass: `connectFailure` arrives with `up`, and the window names the up step.
   Fail: the stage is missing or is not `up`. Stop and ask Softov with both logs.
3. Check that no `connectFailure` names `connect` or `timeout`.
   Pass: neither appears in the Agent Host output.
   Fail: one appears. Stop and ask Softov: this host waits for no registration, so those stages are not ahpd's to send.

## If a step fails

1. Copy VS Code's Agent Host output log.
2. Copy the daemon's lines around the failed call, including any `vscode/devContainers/*` method and its answer.
3. Add both to your reply, and stop and ask Softov before changing anything.

## Reply

Write "pass" for each section, or what you saw. Do not record the run in the plan yourself: Softov's answer is what task 04's Resume line waits for.
