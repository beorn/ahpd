import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(import.meta.url);
const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
const signalPath = (id) => `\0ahpd-test-${id}`;

async function runVitest(args) {
  process.argv = [process.execPath, vitest, 'run', ...args];
  await import(pathToFileURL(vitest).href);
}

async function supervisedVitest(id, args) {
  // Inhab runs this exact process. Having it signal itself avoids signaling a
  // different process if Vitest exits and its PID is reused during cleanup.
  const control = createConnection(signalPath(id));
  await once(control, 'connect');
  control.once('data', (message) => {
    const signal = message.toString() === 'I' ? 'SIGINT' : 'SIGTERM';
    // An interrupt queued during startup can arrive before Vitest registers
    // its handlers. Inhab needs the code in that case, not a raw signal exit.
    if (process.listenerCount(signal) === 0) process.exit(128 + constants.signals[signal]);
    process.kill(process.pid, signal);
  });
  control.unref();
  await runVitest(args);
}

async function runOnSharedHost(args) {
  const id = randomUUID();
  let scratch;
  let connection;
  let requested;
  const forward = () => {
    if (requested && connection && !connection.destroyed && !connection.writableEnded) connection.end(requested);
  };
  const request = (signal) => {
    requested ??= signal;
    forward();
  };
  const interrupt = () => request('I');
  const terminate = () => request('T');
  const server = createServer((socket) => {
    connection = socket;
    socket.on('error', (error) => {
      // Vitest may have already exited when cancellation reaches the socket.
      if (error.code !== 'EPIPE' && error.code !== 'ECONNRESET') console.error(error);
    });
    forward();
  });

  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'ahpd-test-run-')));
    const home = join(scratch, 'home');
    mkdirSync(home);
    server.listen(signalPath(id));
    await once(server, 'listening');
    // Inhab stays alive through interrupts so it can finish stopping adopted
    // descendants. A separate group keeps Ctrl-C directed at this launcher.
    const child = spawn('inhab', ['--restart', 'never', '--', process.execPath, here, '--inside-inhab', id, ...args], {
      detached: true,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: {
        ...process.env,
        TMPDIR: scratch,
        TMP: scratch,
        TEMP: scratch,
        HOME: home,
        XDG_CONFIG_HOME: join(home, '.config'),
        XDG_CACHE_HOME: join(home, '.cache'),
        XDG_STATE_HOME: join(scratch, 'state'),
        HAB_SUPERVISOR_STATE_ROOT: join(scratch, 'inhab'),
      },
    });
    const [code, signal] = await once(child, 'exit');
    process.exitCode = code ?? 128 + constants.signals[signal];
  } finally {
    connection?.destroy();
    server.close();
    if (scratch) rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
}

const args = process.argv.slice(2);
if (args[0] === '--inside-inhab') {
  await supervisedVitest(args[1], args.slice(2));
} else if (process.platform === 'linux' && realpathSync.native(here).startsWith('/hh/')) {
  await runOnSharedHost(args);
} else {
  console.error('test tree not owned: inhab absent, detached children may outlive the run');
  await runVitest(args);
}
