---
title: The ahpd part of a release
---

# The ahpd part of a release

Plan [container/20261125-0130](../plans/container/20261125-0130-the-ahpd-part-is-the-releases-own/plan.md) needs one rc to show that npm serves the bytes the release run staged.
Run it after the next rc tag, once every package of it is approved. Replace `0.16.0-rc.1` with that rc.

1. Compare what npm serves with the lock that `@ahpd/computer` carries:

   ```bash
   cd "$(mktemp -d)" && npm pack --silent @ahpd/computer@0.16.0-rc.1 && tar -xzf ahpd-computer-*.tgz
   node -e "
   const { execSync } = require('child_process');
   for (const f of ['parts/ahpd', 'parts/ahpd/plugins']) {
     const held = require('./package/images/' + f + '/package-lock.json').packages;
     for (const at of Object.keys(held).filter((one) => one.startsWith('node_modules/@ahpd/'))) {
       const name = at.slice('node_modules/'.length) + '@' + held[at].version;
       const served = execSync('npm view ' + name + ' dist.integrity').toString().trim();
       console.log(served === held[at].integrity ? 'PASS' : 'FAIL', name);
     }
   }"
   ```

   Pass: five lines, each `PASS` and each at the rc's version (`@ahpd/sdk` is in both locks). Fail: a `FAIL` line, or another version.

2. On a host that runs the rc, start a cofold session on an ssh box. Pass: the log says `ahpd 0.16.0-rc.1 was installed on <box>`. Fail: another version, or a refusal.
3. On the same host, start a cofold session in a container machine. Run `docker image ls 'ahpd-part/ahpd'`. Pass: a tag that starts with `0.16.0-rc.1-`. Fail: no such tag.

## Results

- Step 1 passed on 2026-11-27 for `0.16.0-rc.1`: five `PASS` lines, for `@ahpd/sdk`, `@ahpd/server`, `@ahpd/agent-cofold`, `@ahpd/agent-pi` and `@ahpd/sdk` again.
- Step 2 passed on 2026-11-27: `computer: ahpd 0.16.0-rc.1 was installed on dev02 at /home/softov/.local/share/ahpd/server/0.16.0-rc.1-59e6a63c9977/bin/ahpd`. The session then failed, as [a box whose own ahpd has httpApi](../plans/daemon/20261127-0707-a-stdio-host-leaves-out-its-listeners/plan.md) says.
- Step 3 passed on 2026-11-27: the tag `0.16.0-rc.1-298e35213dcb-a034c743b014`, and `cofold runs in computer://rc1box as cofold through @ahpd/agent-cofold`. The first create made no machine, as [a machine's first create](../plans/container/20261127-0707-a-create-answers-only-with-its-machine/plan.md) says.
- The host was `@ahpd/server@0.16.0-rc.1` from npm, with its plugins put in by `ahpd plugin install`. A plugin named by a file path is told to the host in a machine by that path, which is not there.
- Step 1 passed on 2026-11-29 for `0.16.0-rc.2`: five `PASS` lines, for `@ahpd/sdk`, `@ahpd/server`, `@ahpd/agent-cofold`, `@ahpd/agent-pi` and `@ahpd/sdk` again.
- Step 2 passed on 2026-11-29: `computer: ahpd 0.16.0-rc.2 was installed on dev02 at /home/softov/.local/share/ahpd/server/0.16.0-rc.2-64fd4df333c4/bin/ahpd`, then `cofold runs in computer://ssh.dev02 as cofold through @ahpd/agent-cofold`. The session that failed on rc.1 starts.
- Step 3 passed on 2026-11-29: the tag `0.16.0-rc.2-815943fc979c-abc7f595c0c4`, and `cofold runs in computer://rc2box as cofold through @ahpd/agent-cofold`. The first create made its machine.
- The rc.2 host was `@ahpd/server@0.16.0-rc.2` from npm, with `@ahpd/computer` and `@ahpd/agent-cofold` put in by `ahpd plugin install`, which printed computer's `callerGrants`.
- Step 1 passed on 2026-11-29 for `0.16.0-rc.3`: five `PASS` lines, for `@ahpd/sdk`, `@ahpd/server`, `@ahpd/agent-cofold`, `@ahpd/agent-pi` and `@ahpd/sdk` again.
- Step 2 passed on 2026-11-29: `computer: ahpd 0.16.0-rc.3 was installed on dev02 at /home/softov/.local/share/ahpd/server/0.16.0-rc.3-1c531c6e44c9/bin/ahpd`, then `cofold runs in computer://ssh.dev02 as cofold through @ahpd/agent-cofold`.
- Step 3 passed on 2026-11-29: the tag `0.16.0-rc.3-de032020d9d3-2668fcf0a42b`, and `cofold runs in computer://rc3box as cofold through @ahpd/agent-cofold`.
- The rc.3 host was `@ahpd/server@0.16.0-rc.3` from npm, with `@ahpd/computer` and `@ahpd/agent-cofold` put in by `ahpd plugin install`.
- Step 1 passed on 2026-11-30 for `0.16.0-rc.4`: five `PASS` lines, for `@ahpd/sdk`, `@ahpd/server`, `@ahpd/agent-cofold`, `@ahpd/agent-pi` and `@ahpd/sdk` again.
- Step 2 passed on 2026-11-30: `computer: ahpd 0.16.0-rc.4 was installed on dev02 at /home/softov/.local/share/ahpd/server/0.16.0-rc.4-220c91eb18d3/bin/ahpd`, then `cofold runs in computer://ssh.dev02 as cofold through @ahpd/agent-cofold`.
- Step 3 passed on 2026-11-30: the tag `0.16.0-rc.4-9babe3caee2b-4998a650bc13`, and `cofold runs in computer://rc4box as cofold through @ahpd/agent-cofold`.
- The rc.4 host was `@ahpd/server@0.16.0-rc.4` from npm, with `@ahpd/computer` and `@ahpd/agent-cofold` put in by `ahpd plugin install`. Its dev02 login was a new ssh connector with `auth: agent`, and its cofold record had no key. Its first start stopped after 2 s with no reason in the log, and the second start stayed up.
- Step 1 passed on 2026-12-01 for `0.16.0`: five `PASS` lines, for `@ahpd/sdk`, `@ahpd/server`, `@ahpd/agent-cofold`, `@ahpd/agent-pi` and `@ahpd/sdk` again.
- Step 2 passed on 2026-12-01: `computer: ahpd 0.16.0 was installed on dev02 at /home/softov/.local/share/ahpd/server/0.16.0-e8bce038dafb/bin/ahpd`, then `cofold runs in computer://ssh.dev02 as cofold through @ahpd/agent-cofold`.
- Step 3 passed on 2026-12-01: the tag `0.16.0-2bd0dcb3cc75-a68f378e2acf`, and `cofold runs in computer://finalbox as cofold through @ahpd/agent-cofold`. The machine was made with `resourceWrite` from the `cofold` profile, because that profile is not disposable. Another host on this machine built the image at 18:05 UTC, and the check's host used it, as its content was the same.
- The 0.16.0 host was `@ahpd/server@0.16.0` from npm, with `@ahpd/computer` and `@ahpd/agent-cofold` put in by `ahpd plugin install --grant`. It said that no manifest asks its entry for a grant.
- Step 1 passed on 2026-12-16 for `0.17.0-rc.3`: five `PASS` lines, for `@ahpd/sdk`, `@ahpd/server`, `@ahpd/agent-cofold`, `@ahpd/agent-pi` and `@ahpd/sdk` again. The plugins lock holds `@earendil-works/pi-coding-agent` and `pi-ai` at 1.10.0, where CI ran 1.9.1, as [the-ahpd-part-runs-dependencies-ci-did-not-test.md](../problems/the-ahpd-part-runs-dependencies-ci-did-not-test.md) says. Steps 2 and 3 were not run for a 0.17 rc.
