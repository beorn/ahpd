/*
 * What `ahpd` does at the command line, as `server-cli.test.ts` says.
 *
 * `start`, `stop` and `status`, with a daemon started in the background.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { alive, BACKEND, cli, config, daemonEnv, ENV, gone, home, INITIALIZE, knock, MAIN, MULTILINE, recordOf, REPO, rpc, SKIPS, SLOW_START, spawned, THROWS, users } from './cli.js';

describe('start, stop and status', () => {
  it('reports GitHub MCP disabled on a fresh daemon', async () => {
    const begun = await cli([
      'start', '--port', '0', '--connection-token', 'fixture-token', '--plugin', BACKEND,
      '--sessions', 'memory', '--automations', 'memory', '--no-update-check',
    ]);
    expect(begun.code, begun.stderr).toBe(0);
    const record = recordOf();
    spawned.push(record.pid);
    if (record.connectUrl === undefined) throw new Error('The fixture did not announce an authenticated URL.');
    const [, root] = await rpc(record.connectUrl, [INITIALIZE, { method: 'subscribe', params: { channel: 'ahp-root://' } }]);
    expect(root).toMatchObject({ snapshot: { state: { config: { values: { githubMcpServerEnabled: false } } } } });
  }, 40000);

  it('serves authenticated files inside the declared folder and refuses its sibling', async () => {
    const granted = join(home, 'granted');
    mkdirSync(granted);
    const allowed = join(granted, 'file.txt');
    const denied = join(home, 'sibling.txt');
    writeFileSync(allowed, 'allowed daemon fixture');
    writeFileSync(denied, 'other daemon fixture');

    const begun = await cli([
      'start', '--port', '0', '--path', granted, '--connection-token', 'fixture-token',
      '--plugin', BACKEND, '--sessions', 'memory', '--automations', 'memory', '--no-update-check',
    ]);
    expect(begun.code, begun.stderr).toBe(0);
    const record = recordOf();
    spawned.push(record.pid);
    if (record.connectUrl === undefined) throw new Error('The fixture did not announce an authenticated URL.');
    const read = (path: string) => ({
      method: 'resourceRead',
      params: { channel: 'ahp-root://', uri: pathToFileURL(path).href },
    });
    await expect(rpc(record.connectUrl, [INITIALIZE, read(allowed)]))
      .resolves.toEqual([expect.any(Object), expect.objectContaining({ data: 'allowed daemon fixture' })]);
    await expect(rpc(record.connectUrl, [INITIALIZE, read(denied)])).rejects.toThrow('@gate/ahpd-file-root: read');
  }, 40000);

  it('says none is running when none is, from stop and from status', async () => {
    for (const verb of ['stop', 'status']) {
      const said = await cli([verb]);
      expect(said.code).toBe(1);
      expect(said.stdout).toBe('');
      expect(said.stderr).toBe('ahpd: None running.\n');
    }
  });

  it('a global before start still starts the daemon the record names', async () => {
    const began = await cli([
      '--no-color', 'start', '--port', '0', '--connection-token', 'fixture-token', '--plugin', BACKEND,
      '--automations', 'memory', '--sessions', 'memory', '--no-update-check',
    ]);
    expect(began.code).toBe(0);
    const record = JSON.parse(readFileSync(join(home, 'ahpd', 'daemon.json'), 'utf8')) as { pid: number };
    spawned.push(record.pid);

    const status = await cli(['status']);
    expect(status.code).toBe(0);
    expect(status.stdout).toContain(`(pid ${String(record.pid)})`);
  }, 40000);

  it('forwards an option typed before start, token and all', async () => {
    const began = await cli([
      '--connection-token', 'abc', 'start', '--port', '0', '--plugin', BACKEND, '--no-update-check',
    ]);
    expect(began.code).toBe(0);
    const record = recordOf();
    spawned.push(record.pid);

    expect(readFileSync(join(home, 'ahpd', 'daemon.log'), 'utf8')).toContain('token: from --connection-token');
    expect(record.connectUrl).toContain('tkn=abc');
    expect(await knock(String(record.connectUrl))).toBe('open');
    // The child requires the token on the listener it opened.
    expect(await knock(record.url)).not.toBe('open');
  }, 40000);

  it('records the line the child was given, and not the parent\'s globals', async () => {
    const began = await cli([
      '--no-color', 'start', '--port', '0', '--connection-token', 'fixture-token', '--path', home, '--plugin', BACKEND, '--no-update-check',
    ]);
    expect(began.code).toBe(0);
    const record = JSON.parse(readFileSync(join(home, 'ahpd', 'daemon.json'), 'utf8')) as { pid: number; argv?: string[] };
    spawned.push(record.pid);
    expect(record.argv).toEqual(['--port', '0', '--connection-token', 'fixture-token', '--path', home, '--plugin', BACKEND, '--no-update-check']);
  }, 40000);

  it('serves a folder added with `paths add`, and the start line names it', async () => {
    const folder = join(home, 'served');
    mkdirSync(folder);
    const added = await cli(['paths', 'add', folder]);
    expect(added.code).toBe(0);
    expect(added.stdout).toBe(`Added ${folder} to "paths" in ${join(home, 'ahpd', 'config.json')}.\n`);

    // No `--path` anywhere: the folder is served because the file names it.
    const began = await cli([
      'start', '--port', '0', '--connection-token', 'fixture-token', '--plugin', BACKEND, '--sessions', 'memory', '--automations', 'memory', '--no-update-check',
    ]);
    expect(began.code).toBe(0);
    spawned.push(recordOf().pid);
    expect(readFileSync(join(home, 'ahpd', 'daemon.log'), 'utf8')).toContain(`sessions in ${folder}`);
  }, 40000);

  it('says a host with no users file admits everyone, in its start and its status, and a host with one does not', async () => {
    const line = 'no access policy declared: every local connection has admin reach';
    const began = await cli([
      'start', '--port', '0', '--plugin', BACKEND, '--sessions', 'memory', '--automations', 'memory', '--no-update-check', '--without-connection-token',
    ]);
    expect(began.code).toBe(0);
    spawned.push(recordOf().pid);
    expect(readFileSync(join(home, 'ahpd', 'daemon.log'), 'utf8')).toContain(line);
    expect((await cli(['status'])).stdout).toContain(line);
    expect((await cli(['stop'])).code).toBe(0);

    // A users file says who may connect in its sign-in line, so the start says nothing of this.
    expect((await cli(['user', 'add', 'ada', '--users', users, '--role', 'admin'])).code).toBe(0);
    const signed = await cli([
      'start', '--port', '0', '--plugin', BACKEND, '--sessions', 'memory', '--automations', 'memory', '--no-update-check', '--users', users,
    ]);
    expect(signed.code).toBe(0);
    spawned.push(recordOf().pid);
    const log = readFileSync(join(home, 'ahpd', 'daemon.log'), 'utf8');
    const last = log.slice(log.lastIndexOf('ahpd on ws://'));
    expect(last).toContain('sign-in ');
    expect(last).not.toContain(line);
    expect((await cli(['status'])).stdout).not.toContain(line);
  }, 80000);

  it('records the start folder of a daemon that names none, and the first `paths add` keeps it', async () => {
    const began = await cli([
      'start', '--port', '0', '--connection-token', 'fixture-token', '--plugin', BACKEND, '--sessions', 'memory', '--automations', 'memory', '--no-update-check',
    ]);
    expect(began.code).toBe(0);
    const record = JSON.parse(readFileSync(join(home, 'ahpd', 'daemon.json'), 'utf8')) as { pid: number; paths: string[]; startFolder?: string };
    spawned.push(record.pid);
    // The case's processes run in the repository, so that is the start folder.
    expect(record.startFolder).toBe(REPO);
    expect(record.paths).toEqual([REPO]);

    const extra = join(home, 'extra');
    mkdirSync(extra);
    const file = join(home, 'ahpd', 'config.json');
    const added = await cli(['paths', 'add', extra]);
    expect(added.code).toBe(0);
    expect(added.stdout).toBe(`Added ${REPO}, the folder the daemon was started in, and ${extra} to "paths" in ${file}.\n`
      + 'Restart the daemon to apply the change: ahpd restart.\n');
    expect((JSON.parse(readFileSync(file, 'utf8')) as { paths: unknown }).paths).toEqual([REPO, extra]);
  }, 40000);

  it('forwards --plugin-option to the child, which loads with it', async () => {
    // The schema fixture requires `command`, so it loads only when the flag reached the child.
    const schema = join(import.meta.dirname, 'fixtures', 'plugin-schema', 'index.ts');
    const began = await cli([
      'start', '--port', '0', '--connection-token', 'fixture-token', '--plugin', BACKEND, '--plugin', schema,
      '--plugin-option', `${schema}.command=run`, '--no-update-check',
    ]);
    expect(began.code).toBe(0);
    const record = JSON.parse(readFileSync(join(home, 'ahpd', 'daemon.json'), 'utf8')) as { pid: number; argv?: string[] };
    spawned.push(record.pid);
    expect(record.argv).toContain(`${schema}.command=run`);
    const log = readFileSync(join(home, 'ahpd', 'daemon.log'), 'utf8');
    expect(log).toContain('plugins echo-plugin, schema');
    expect(log).not.toContain('skipped');
  }, 40000);

  it('logs each stage of a start before it begins, and all of them before the announcement', async () => {
    const began = await cli([
      'start', '--port', '0', '--connection-token', 'fixture-token', '--plugin', BACKEND, '--sessions', 'memory', '--automations', 'memory', '--no-update-check',
    ]);
    expect(began.code).toBe(0);
    spawned.push(recordOf().pid);

    // Each line is stamped, so the time and the level are in front of it and
    // the stage is what is left. `daemon.ts` waits `READY_TIMEOUT_MS` for the
    // announcement, and a start that never reaches it is read from these: the
    // last stage in the log is the one that did not finish.
    const log = readFileSync(join(home, 'ahpd', 'daemon.log'), 'utf8');
    const stages = log.split('\n')
      .map((one) => one.replace(/^\S+ \S+ \[\w+\] /u, ''))
      .filter((one) => one.startsWith('start: '));
    expect(stages).toEqual(['start: terminals', 'start: plugins', 'start: listen', 'start: listening', 'start: checks']);
    // And before it, since a stage line after the announcement would be about
    // a start that had already finished.
    expect(log.indexOf('start: checks')).toBeLessThan(log.indexOf('ahpd on ws://'));
  }, 40000);

  it('prints what a plugin failed on, and what a plugin skipped, before it says it started', async () => {
    // Both cost one item and not the daemon: the throwing plugin and the one
    // that dropped a preset are both told about, and the echo backend is still
    // served, so the start exits 0 either way.
    const began = await cli([
      'start', '--port', '0', '--connection-token', 'fixture-token', '--plugin', BACKEND, '--plugin', THROWS, '--plugin', SKIPS,
      '--sessions', 'memory', '--automations', 'memory', '--no-update-check',
    ]);
    expect(began.code).toBe(0);
    const record = JSON.parse(readFileSync(join(home, 'ahpd', 'daemon.json'), 'utf8')) as { pid: number; skipped?: string[] };
    spawned.push(record.pid);

    const lines = began.stdout.split('\n');
    const up = lines.findIndex((line) => line.startsWith('ahpd on ws://'));
    expect(up).toBeGreaterThan(0);
    expect(lines.slice(0, up)).toEqual([
      expect.stringMatching(/^skipped: plugin throws failed in \d+ ms: the throws fixture threw on purpose$/u),
      'skipped: presets.router reads OPENROUTER_API_KEY, which the daemon\'s environment does not have',
    ]);
    // The record carries them too, which is how the same lines reach a restart.
    expect(record.skipped).toHaveLength(2);
  }, 40000);

  it('prints a problem that is two lines as one line, and keeps the whole of it', async () => {
    const began = await cli([
      'start', '--port', '0', '--connection-token', 'fixture-token', '--plugin', BACKEND, '--plugin', MULTILINE,
      '--sessions', 'memory', '--automations', 'memory', '--no-update-check',
    ]);
    expect(began.code).toBe(0);
    const record = JSON.parse(readFileSync(join(home, 'ahpd', 'daemon.json'), 'utf8')) as { pid: number; skipped?: string[] };
    spawned.push(record.pid);

    // One line, both halves of it: a reader takes the `skipped: ` lines off the
    // announcement by line, and the second half of a thrown stack would be the
    // one line nothing knows what to do with.
    expect(record.skipped).toHaveLength(1);
    expect(began.stdout).toContain('skipped: plugin multiline failed in');
    expect(began.stdout).toContain('the multiline fixture threw: and this is the second line\n');
  }, 40000);

  it('takes AHPD_DETACHED out of a started daemon\'s environment, so a session\'s shell never has it', async () => {
    const began = await cli(['start', '--port', '0', '--connection-token', 'fixture-token', '--plugin', BACKEND, '--plugin', ENV, '--sessions', 'memory', '--automations', 'memory', '--no-update-check']);
    expect(began.code).toBe(0);
    spawned.push(recordOf().pid);
    const log = readFileSync(join(home, 'ahpd', 'daemon.log'), 'utf8');
    expect(log).toContain('AHPD_DETACHED unset');
  }, 40000);

  it('forwards a value typed before start, port and all', async () => {
    const began = await cli(['--port', '0', 'start', '--connection-token', 'fixture-token', '--plugin', BACKEND, '--no-update-check']);
    expect(began.code).toBe(0);
    const record = recordOf();
    spawned.push(record.pid);

    expect(record.url.startsWith('ws://127.0.0.1:')).toBe(true);
    expect(record.url).not.toBe('ws://127.0.0.1:9187');
  }, 40000);

  it('takes the start that is the word, not one that is a value', async () => {
    const began = await cli([
      '--connection-token', 'start', 'start', '--port', '0', '--plugin', BACKEND, '--no-update-check',
    ]);
    expect(began.code).toBe(0);
    const record = recordOf();
    spawned.push(record.pid);

    // A daemon announces itself once, so one line is one daemon.
    const log = readFileSync(join(home, 'ahpd', 'daemon.log'), 'utf8');
    expect(log.match(/ahpd on ws:\/\//gu)).toHaveLength(1);

    const status = await cli(['status']);
    expect(status.code).toBe(0);
    expect(status.stdout).toContain(`(pid ${String(record.pid)})`);
  }, 40000);

  it('reports a live record without the token it holds', async () => {
    writeFileSync(join(home, 'ahpd', 'daemon.json'), JSON.stringify({
      pid: process.pid,
      url: 'ws://127.0.0.1:9187',
      connectUrl: 'ws://127.0.0.1:9187/?tkn=secret',
      paths: ['/x'],
      automations: 'in /c, schedules fire',
      startedAt: '2026-09-18T12:00:00.000Z',
    }));
    const said = await cli(['status', '--no-update-check']);
    expect(said.code).toBe(0);
    expect(said.stdout).toBe(
      `ahpd on ws://127.0.0.1:9187 (pid ${String(process.pid)}), started 2026-09-18T12:00:00.000Z\n`
      + 'sessions in /x\n'
      + 'automations in /c, schedules fire\n',
    );
    expect(said.stdout).not.toContain('secret');
  });

  it('turns the update check off from the flag and from the configuration', async () => {
    writeFileSync(join(home, 'ahpd', 'daemon.json'), JSON.stringify({
      pid: process.pid, url: 'ws://127.0.0.1:9187', paths: [], startedAt: '2026-09-18T12:00:00.000Z',
    }));
    writeFileSync(join(home, 'ahpd', 'update.json'), JSON.stringify({ name: '@ahpd/server', latest: '9.9.9', checkedAt: '2026-09-18T12:00:00Z' }));
    const unset = ['CI', 'NO_UPDATE_NOTIFIER'];
    const on = await cli(['status'], { unset });
    expect(on.stdout.split('\n')).toHaveLength(3);
    expect(on.stdout).toContain('update:');
    const without = await cli(['status', '--no-update-check'], { unset });
    expect(without.stdout.split('\n')).toHaveLength(2);
    expect(without.stdout).not.toContain('update:');
    writeFileSync(join(home, 'ahpd', 'config.json'), '{ "updateCheck": false }\n');
    const fromFile = await cli(['status'], { unset });
    expect(fromFile.stdout.split('\n')).toHaveLength(2);
    expect(fromFile.stdout).not.toContain('update:');
  });

  it('starts the daemon under the node flags the parent was given', async () => {
    // The dev runner puts its loader on node's own argv rather than in
    // `NODE_OPTIONS`, so `cli()` cannot reproduce it: its child inherits the
    // environment whatever `start` passes on. This spawns the runner's shape.
    const child = spawn(
      process.execPath,
      ['--conditions', 'development', '--import', './scripts/dev.mjs', MAIN, 'start', '--port', '0', '--connection-token', 'fixture-token', '--plugin', BACKEND, '--no-update-check'],
      { cwd: REPO, env: daemonEnv({}, ['NODE_OPTIONS']), stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let err = '';
    child.stderr.on('data', (chunk: Buffer) => { err += String(chunk); });
    child.stdout.on('data', () => { /* drained, so a full pipe cannot block it */ });
    child.stdin.end();
    const code = await new Promise<number | null>((done) => { child.on('exit', (one) => done(one)); });
    expect({ code, err }).toEqual({ code: 0, err: '' });

    const record = recordOf();
    spawned.push(record.pid);
    const status = await cli(['status']);
    expect(status.code).toBe(0);
    expect(status.stdout).toContain(record.url);
  }, 40000);

  it('stops the daemon a start made when the start is ended before the daemon says where it is', async () => {
    const starting = join(home, 'starting.pid');
    const child = spawn(
      process.execPath,
      [MAIN, 'start', '--port', '0', '--connection-token', 'fixture-token', '--plugin', BACKEND, '--plugin', SLOW_START, '--sessions', 'memory', '--automations', 'memory', '--no-update-check'],
      { cwd: REPO, env: daemonEnv({ AHPD_STARTING: starting, AHPD_RELEASE: join(home, 'release') }), stdio: 'ignore' },
    );
    const ended = new Promise<NodeJS.Signals | null>((done) => { child.on('exit', (_code, signal) => done(signal)); });
    // The daemon writes its pid as its plugins apply, and then waits on a
    // release that never comes, so `start` is still waiting for it.
    const until = Date.now() + 30000;
    while (!existsSync(starting) && Date.now() < until) await new Promise((wait) => setTimeout(wait, 50));
    const daemon = Number(readFileSync(starting, 'utf8'));
    spawned.push(daemon);
    expect(alive(daemon)).toBe(true);

    child.kill('SIGTERM');
    expect(await ended).toBe('SIGTERM');
    await gone(daemon);
    expect(alive(daemon)).toBe(false);
  }, 40000);

  /*
   * #39713 acceptance row 7, from the @cto-signed design (ADR-0037): a host that declares no policy keeps today's
   * trust-everyone behaviour but says so once in its announcement. Silently keeping it is the failure the row names,
   * and a host that does declare a policy must not gain the line.
   */
  it('says once, loudly, that a host with no declared policy trusts every local connection', async () => {
    const began = await cli([
      'start', '--port', '0', '--connection-token', 'trust-fixture', '--plugin', BACKEND,
      '--sessions', 'memory', '--automations', 'memory', '--no-update-check',
    ]);
    expect(began.code, began.stderr).toBe(0);
    spawned.push(recordOf().pid);

    // The announcement is the daemon's own, which `start` leaves in its log.
    const line = 'no access policy declared: every local connection has admin reach';
    const log = readFileSync(join(home, 'ahpd', 'daemon.log'), 'utf8');
    expect(log.split(line).length - 1, log).toBe(1);
  }, 40000);

  it('does not say it on a host whose users file declares a policy', async () => {
    const usersFile = join(home, 'users.json');
    writeFileSync(usersFile, JSON.stringify({
      roles: { keeper: ['config:write'] },
      users: [{ id: 'ada', roles: ['keeper'] }],
    }));
    const began = await cli([
      'start', '--port', '0', `--users=${usersFile}`, '--plugin', BACKEND,
      '--sessions', 'memory', '--automations', 'memory', '--no-update-check',
    ]);
    expect(began.code, began.stderr).toBe(0);
    spawned.push(recordOf().pid);

    const log = readFileSync(join(home, 'ahpd', 'daemon.log'), 'utf8');
    expect(log).not.toContain('no access policy declared');
    expect(log).toContain('sign-in ');
  }, 40000);

  /*
   * #39713, ruled by @cto: a role whose rule does not resolve keeps every file
   * action refused by name, and the start announces the rule once so the
   * problem is heard at start rather than as a refusal on first use.
   */
  it('names a role whose rule does not resolve, once, in the start announcement', async () => {
    const usersFile = join(home, 'users.json');
    const gone = join(home, 'gone');
    writeFileSync(usersFile, JSON.stringify({
      roles: { keeper: ['file:get', `folder:${gone}`] },
      users: [{ id: 'ada', roles: ['keeper'] }],
    }));
    const began = await cli([
      'start', '--port', '0', `--users=${usersFile}`, '--plugin', BACKEND,
      '--sessions', 'memory', '--automations', 'memory', '--no-update-check',
    ]);
    expect(began.code, began.stderr).toBe(0);
    spawned.push(recordOf().pid);

    const log = readFileSync(join(home, 'ahpd', 'daemon.log'), 'utf8');
    const line = `role keeper: rule folder:${gone} does not resolve`;
    expect(log.split(line).length - 1, log).toBe(1);
    expect(log).toContain('its file actions are refused');
  }, 40000);
});
