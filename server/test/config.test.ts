import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, isWildcardAddress, loadConfig } from '../src/config/env.ts';

const validEnv = { SHOPLITE_HOST: '127.0.0.1', SHOPLITE_PORT: '3001', SHOPLITE_DB_PATH: '/tmp/shoplite-run.db' };

describe('loadConfig', () => {
  it('accepts the loopback address', () => {
    expect(loadConfig(validEnv)).toEqual({
      host: '127.0.0.1',
      port: 3001,
      nodeEnv: 'development',
      dbPath: '/tmp/shoplite-run.db',
      cookieSecure: false,
      paymentDelayMs: 0,
      staticDir: null,
    });
  });

  it('accepts an explicit host-only network address', () => {
    expect(loadConfig({ ...validEnv, SHOPLITE_HOST: '192.168.64.1' }).host).toBe('192.168.64.1');
  });

  it('accepts the IPv6 loopback address', () => {
    expect(loadConfig({ ...validEnv, SHOPLITE_HOST: '::1' }).host).toBe('::1');
  });

  it('requires SHOPLITE_HOST (no default)', () => {
    expect(() => loadConfig({ SHOPLITE_PORT: '3001', SHOPLITE_DB_PATH: '/tmp/x.db' })).toThrow(ConfigError);
  });

  it.each(['', '   '])('rejects an empty bind address %j', (host) => {
    expect(() => loadConfig({ ...validEnv, SHOPLITE_HOST: host })).toThrow(ConfigError);
  });

  it.each(['0.0.0.0', '0.1.2.3', '::', '0:0:0:0:0:0:0:0', '::0', '::ffff:0.0.0.0'])(
    'rejects the wildcard bind address %s',
    (host) => {
      expect(() => loadConfig({ ...validEnv, SHOPLITE_HOST: host })).toThrow(/wildcard/);
    },
  );

  it.each(['localhost', 'example.com', '*'])('rejects the hostname %s', (host) => {
    expect(() => loadConfig({ ...validEnv, SHOPLITE_HOST: host })).toThrow(/explicit IP address/);
  });

  it.each(['0', '65536', 'abc', '3001.5'])('rejects the invalid port %s', (port) => {
    expect(() => loadConfig({ ...validEnv, SHOPLITE_PORT: port })).toThrow(ConfigError);
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => loadConfig({ ...validEnv, NODE_ENV: 'staging' })).toThrow(ConfigError);
  });
});

describe('isWildcardAddress', () => {
  it.each([
    ['0.0.0.0', true],
    ['::', true],
    ['127.0.0.1', false],
    ['::1', false],
    ['192.168.64.1', false],
    ['localhost', false],
  ])('%s -> %s', (host, expected) => {
    expect(isWildcardAddress(host)).toBe(expected);
  });
});

describe('loadConfig: database, cookie and payment settings', () => {
  it('requires SHOPLITE_DB_PATH (no default)', () => {
    expect(() => loadConfig({ SHOPLITE_HOST: '127.0.0.1', SHOPLITE_PORT: '3001' })).toThrow(/SHOPLITE_DB_PATH/);
    expect(() => loadConfig({ ...validEnv, SHOPLITE_DB_PATH: '  ' })).toThrow(/SHOPLITE_DB_PATH/);
  });

  it.each([
    ['true', true],
    ['false', false],
  ])('reads SHOPLITE_COOKIE_SECURE=%s', (value, expected) => {
    expect(loadConfig({ ...validEnv, SHOPLITE_COOKIE_SECURE: value }).cookieSecure).toBe(expected);
  });

  it.each(['yes', '1', 'TRUE', ''])('rejects SHOPLITE_COOKIE_SECURE=%j', (value) => {
    expect(() => loadConfig({ ...validEnv, SHOPLITE_COOKIE_SECURE: value })).toThrow(/SHOPLITE_COOKIE_SECURE/);
  });

  it.each([
    ['0', 0],
    ['1500', 1500],
    ['30000', 30000],
  ])('reads SHOPLITE_PAYMENT_DELAY_MS=%s', (value, expected) => {
    expect(loadConfig({ ...validEnv, SHOPLITE_PAYMENT_DELAY_MS: value }).paymentDelayMs).toBe(expected);
  });

  it.each(['-1', '30001', '1.5', 'abc'])('rejects SHOPLITE_PAYMENT_DELAY_MS=%s', (value) => {
    expect(() => loadConfig({ ...validEnv, SHOPLITE_PAYMENT_DELAY_MS: value })).toThrow(/SHOPLITE_PAYMENT_DELAY_MS/);
  });
});

describe('loadConfig: SHOPLITE_STATIC_DIR (§8.4)', () => {
  it('is optional: unset means API-only mode', () => {
    expect(loadConfig(validEnv).staticDir).toBeNull();
  });

  it('keeps an absolute path', () => {
    expect(loadConfig({ ...validEnv, SHOPLITE_STATIC_DIR: '/srv/shoplite/public' }).staticDir).toBe('/srv/shoplite/public');
  });

  it('resolves a relative path against the working directory and trims it', () => {
    expect(loadConfig({ ...validEnv, SHOPLITE_STATIC_DIR: '  ../client/dist ' }).staticDir).toBe(resolve('../client/dist'));
  });

  it.each(['', '   '])('rejects an empty value %j', (value) => {
    expect(() => loadConfig({ ...validEnv, SHOPLITE_STATIC_DIR: value })).toThrow(/SHOPLITE_STATIC_DIR/);
  });
});
