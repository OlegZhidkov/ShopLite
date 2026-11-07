import { describe, expect, it } from 'vitest';
import { ConfigError, isWildcardAddress, loadConfig } from '../src/config/env.ts';

const validEnv = { SHOPLITE_HOST: '127.0.0.1', SHOPLITE_PORT: '3001' };

describe('loadConfig', () => {
  it('accepts the loopback address', () => {
    expect(loadConfig(validEnv)).toEqual({
      host: '127.0.0.1',
      port: 3001,
      nodeEnv: 'development',
    });
  });

  it('accepts an explicit host-only network address', () => {
    expect(loadConfig({ ...validEnv, SHOPLITE_HOST: '192.168.64.1' }).host).toBe('192.168.64.1');
  });

  it('accepts the IPv6 loopback address', () => {
    expect(loadConfig({ ...validEnv, SHOPLITE_HOST: '::1' }).host).toBe('::1');
  });

  it('requires SHOPLITE_HOST (no default)', () => {
    expect(() => loadConfig({ SHOPLITE_PORT: '3001' })).toThrow(ConfigError);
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
