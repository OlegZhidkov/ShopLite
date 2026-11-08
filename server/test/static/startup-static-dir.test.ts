import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Startup with an invalid SHOPLITE_STATIC_DIR (Build Specification §8.4): the
 * real server entry point exits with code 1 and a clear message, before it
 * opens the database or binds a port.
 */

const SERVER_ENTRY = resolve(import.meta.dirname, '../../src/server.ts');

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), 'shoplite-startup-static-'));
  mkdirSync(join(workDir, 'empty-build'));
});

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function startServer(staticDir: string): { status: number | null; output: string } {
  const result = spawnSync(process.execPath, [SERVER_ENTRY], {
    env: {
      PATH: process.env.PATH,
      SHOPLITE_HOST: '127.0.0.1',
      SHOPLITE_PORT: '3999',
      // Never created: startup must fail on the static directory first.
      SHOPLITE_DB_PATH: join(workDir, 'never-opened.db'),
      SHOPLITE_STATIC_DIR: staticDir,
    },
    encoding: 'utf8',
    timeout: 15_000,
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe('server startup with SHOPLITE_STATIC_DIR', () => {
  it('fails clearly when the directory has no index.html', () => {
    const { status, output } = startServer(join(workDir, 'empty-build'));

    expect(status).toBe(1);
    expect(output).toContain('SHOPLITE_STATIC_DIR has no index.html');
    expect(output).not.toContain('listening');
  });

  it('fails clearly when the directory does not exist', () => {
    const { status, output } = startServer(join(workDir, 'missing'));

    expect(status).toBe(1);
    expect(output).toContain('SHOPLITE_STATIC_DIR is not a directory');
    expect(output).not.toContain('listening');
  });

  it('fails clearly when the value is empty', () => {
    const { status, output } = startServer('  ');

    expect(status).toBe(1);
    expect(output).toContain('SHOPLITE_STATIC_DIR');
    expect(output).not.toContain('listening');
  });
});
