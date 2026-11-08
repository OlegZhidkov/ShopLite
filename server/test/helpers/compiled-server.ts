import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

/**
 * Runs the compiled production server (`node <build>/dist/server.js`) as a
 * real child process, for the production smoke test.
 *
 * - stdout and stderr are captured, never printed: callers inspect them.
 * - Every start, stop and wait has a deadline. On a timeout the process is
 *   killed (SIGKILL) and the caller gets an error, so nothing is left running.
 * - Port: the server requires an explicit SHOPLITE_PORT from 1 to 65535 and
 *   logs the configured port, so it cannot bind port 0 and report the real one
 *   without an application change. Instead a free port is found by binding
 *   port 0 briefly. Another process could take it before the server binds it;
 *   the server then exits with EADDRINUSE, and start() retries with a new port.
 */

export interface ExitResult {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

export interface CompiledServer {
  readonly port: number;
  readonly baseUrl: string;
  /** How many ports were tried (more than 1 only if a port was taken in between). */
  readonly attempts: number;
  stdout(): string;
  stderr(): string;
  /** True once the process has exited. */
  hasExited(): boolean;
  /** Sends SIGTERM and waits for the exit. On timeout: SIGKILL, then throws. */
  stopGracefully(timeoutMs: number): Promise<ExitResult>;
  /** Kills the process if it is still running and waits for it to exit. Never throws. */
  kill(): Promise<void>;
}

export interface StartOptions {
  readonly entry: string;
  readonly env: Readonly<Record<string, string>>;
  readonly startTimeoutMs: number;
  readonly maxAttempts: number;
}

const delay = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close(() => {
        resolve(port);
      });
    });
  });
}

/** Resolves when the process exits; with a deadline, resolves to null instead. */
function waitForExit(exited: Promise<ExitResult>, timeoutMs: number): Promise<ExitResult | null> {
  return Promise.race([exited, delay(timeoutMs).then(() => null)]);
}

async function isHealthy(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/api/v1/health`, { signal: AbortSignal.timeout(1000) });
    await res.arrayBuffer();
    return res.status === 200;
  } catch {
    return false;
  }
}

interface Spawned {
  readonly child: ChildProcess;
  readonly exited: Promise<ExitResult>;
  readonly out: { stdout: string; stderr: string };
  exitResult: ExitResult | null;
}

function spawnServer(entry: string, env: Readonly<Record<string, string>>): Spawned {
  // Only the variables given: nothing from the developer's environment or .env file.
  const child = spawn(process.execPath, [entry], { env: { ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = { stdout: '', stderr: '' };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    out.stdout += chunk;
  });
  child.stderr.on('data', (chunk: string) => {
    out.stderr += chunk;
  });
  const spawned: Spawned = {
    child,
    out,
    exitResult: null,
    exited: new Promise<ExitResult>((resolve) => {
      child.once('exit', (code, signal) => {
        spawned.exitResult = { code, signal };
        resolve({ code, signal });
      });
    }),
  };
  // If the test runner itself exits, never leave the server behind.
  const onRunnerExit = () => {
    if (spawned.exitResult === null) {
      child.kill('SIGKILL');
    }
  };
  process.once('exit', onRunnerExit);
  void spawned.exited.then(() => {
    process.removeListener('exit', onRunnerExit);
  });
  return spawned;
}

async function forceKill(spawned: Spawned): Promise<void> {
  if (spawned.exitResult === null) {
    spawned.child.kill('SIGKILL');
    await waitForExit(spawned.exited, 5000);
  }
}

export async function startCompiledServer(options: StartOptions): Promise<CompiledServer> {
  for (let attempt = 1; attempt <= options.maxAttempts; attempt += 1) {
    const port = await freePort();
    const baseUrl = `http://127.0.0.1:${String(port)}`;
    const spawned = spawnServer(options.entry, { ...options.env, SHOPLITE_PORT: String(port) });

    const deadline = Date.now() + options.startTimeoutMs;
    let healthy = false;
    while (!healthy && spawned.exitResult === null && Date.now() < deadline) {
      healthy = await isHealthy(baseUrl);
      if (!healthy) {
        await delay(100);
      }
    }

    if (healthy) {
      return {
        port,
        baseUrl,
        attempts: attempt,
        stdout: () => spawned.out.stdout,
        stderr: () => spawned.out.stderr,
        hasExited: () => spawned.exitResult !== null,
        async stopGracefully(timeoutMs) {
          if (spawned.exitResult !== null) {
            return spawned.exitResult;
          }
          spawned.child.kill('SIGTERM');
          const result = await waitForExit(spawned.exited, timeoutMs);
          if (result === null) {
            await forceKill(spawned);
            throw new Error(`The server did not exit within ${String(timeoutMs)} ms of SIGTERM; it was killed`);
          }
          return result;
        },
        kill: () => forceKill(spawned),
      };
    }

    await forceKill(spawned);
    const output = `${spawned.out.stdout}${spawned.out.stderr}`;
    if (spawned.exitResult !== null && output.includes('EADDRINUSE') && attempt < options.maxAttempts) {
      continue; // The port was taken between the probe and the bind: try another.
    }
    const reason = spawned.exitResult === null ? 'did not become healthy in time and was killed' : 'exited during startup';
    // Startup output holds no secrets (no requests have been made yet).
    throw new Error(`The compiled server ${reason}.\n${output}`);
  }
  throw new Error('The compiled server could not get a free port');
}
