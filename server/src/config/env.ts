import { BlockList, isIP } from 'node:net';
import { z } from 'zod';

/**
 * Addresses that would bind the server to every interface (or that are
 * otherwise unspecified). ShopLite must always bind to one explicit address.
 */
const wildcardAddresses = new BlockList();
wildcardAddresses.addSubnet('0.0.0.0', 8, 'ipv4');
wildcardAddresses.addAddress('::', 'ipv6');
wildcardAddresses.addAddress('::ffff:0.0.0.0', 'ipv6');

/** Returns true when the host is a wildcard or unspecified IP address. */
export function isWildcardAddress(host: string): boolean {
  const family = isIP(host);
  if (family === 4) {
    return wildcardAddresses.check(host, 'ipv4');
  }
  if (family === 6) {
    return wildcardAddresses.check(host, 'ipv6');
  }
  return false;
}

const hostSchema = z
  .string({ error: 'SHOPLITE_HOST is required' })
  .trim()
  .min(1, { error: 'SHOPLITE_HOST must not be empty' })
  .refine((host) => isIP(host) !== 0, {
    error: 'SHOPLITE_HOST must be an explicit IP address, not a hostname',
  })
  .refine((host) => !isWildcardAddress(host), {
    error: 'SHOPLITE_HOST must not be a wildcard address (0.0.0.0, ::)',
  });

const envSchema = z.object({
  SHOPLITE_HOST: hostSchema,
  SHOPLITE_PORT: z.coerce
    .number({ error: 'SHOPLITE_PORT must be a number' })
    .int()
    .min(1)
    .max(65535),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

export interface AppConfig {
  readonly host: string;
  readonly port: number;
  readonly nodeEnv: 'development' | 'test' | 'production';
}

export class ConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/** Parses and validates configuration from environment variables. */
export function loadConfig(env: Readonly<Record<string, string | undefined>>): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    );
  }
  return {
    host: result.data.SHOPLITE_HOST,
    port: result.data.SHOPLITE_PORT,
    nodeEnv: result.data.NODE_ENV,
  };
}
