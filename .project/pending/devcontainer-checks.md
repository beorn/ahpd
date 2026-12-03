---
title: Check the dev container route in VS Code on Windows
plans:
  - plans/container/02-vscode-offers-our-dev-container/plan.md
  - plans/container/20261202-0142-a-dev-containers-user-state-is-layout-2/plan.md
---

# Check the dev container route in VS Code on Windows

container/02 waits on this run. VS Code on Windows connects to your daemon through a Dev Tunnel, and makes a dev container on this Linux host. The last try, on 2026-09-26, stopped because the tunnel did not show in VS Code. Since 184ca4c8 the tunnel runs on the Dev Tunnels SDK and signs in with a `devtunnel` connector, not the `devtunnel` CLI.

## Set up

1. The tunnel checks of plugin/20261102-1122 passed on 2026-11-04. The `devtunnel` connector must be signed in with the GitHub account that VS Code on Windows uses.
   Restart your daemon on main, and check that the system tunnel is `running`. If it is in `error`, disable and enable it: see the problem `a-system-tunnel-that-fails-at-start-is-not-retried`.
2. On this host, check the tools. `devcontainer` and `docker` are installed here:

```bash
devcontainer --version && docker ps
```

3. In VS Code on Windows, turn on `chat.remoteAgentHostsEnabled` and `chat.agentHost.devContainer.enabled`.

## The tunnel shows in VS Code

1. Run "Agents: Connect to Remote Agent Host via Dev Tunnel".
2. Check that this host's tunnel is in the list, under the plugin's `name` option or this machine's hostname, and connect to it.

## The folder offers "Use Dev Container"

1. In New, pick `/github/ahpapp/.scratch/devc-work` on the Linux host. It has a `devcontainer.json`.
2. Check that the workspace picker shows "Use Dev Container".

## The first send makes the container

1. Pick "Use Dev Container", type a prompt, and send it. If VS Code asks whether you trust the folder, trust it.
2. Check that VS Code shows "Starting Dev Container...", and then a running session.
3. On the Linux host, check that `docker ps` shows the container.

## The session survives a reload

1. Reload the VS Code window.
2. Check that the session is still there, and that it answers one more turn.

## Stop and remove act on the Linux host

1. Stop the idle dev container from VS Code, and check on the Linux host that `docker ps` no longer shows it. If VS Code asks whether you trust the folder, trust it.
2. Remove it from VS Code, and check that `docker ps -a` no longer shows it.

## A volume a 1.148 window made links on this host

1. With VS Code 1.148, open a dev container with user state, so its state volume is in layout 1. Close the window, but keep the volume: do not remove the container's volumes.
2. On this host, connect to the same folder from ahpd with user state on. Do not remove the volume first.
3. In the container, check that the volume moved to layout 2. `docker exec <container> sh -c 'cat /vscode-state/.layout; stat -c "%u %g %a" /vscode-state /vscode-state/$(id -u); readlink ~/.claude'` reads `2`, `0 <gid> 711` for `/vscode-state`, `0 <gid> 750` for the user's folder, and a link to `/vscode-state/<uid>/.claude`.
4. Check that the files the 1.148 window left in `~/.claude` are in `/vscode-state/<uid>/.claude`, and that a send still answers.

## If a step fails

1. Copy VS Code's Agent Host output log.
2. Copy the lines with `vscode/devContainers/isDockerAvailable` and `vscode/requestWorkspaceTrust` from the daemon's terminal.
3. Add both to your reply.

## Reply

Write "pass" for each section, or what you saw.
