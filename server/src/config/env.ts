import { BlockList, isIP } from 'node:net';
import { resolve } from 'node:path';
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

/** Upper bound for the evaluator-configured simulated payment delay. */
export const MAX_PAYMENT_DELAY_MS = 30_000;

const envSchema = z.object({
  SHOPLITE_HOST: hostSchema,
  SHOPLITE_PORT: z.coerce
    .number({ error: 'SHOPLITE_PORT must be a number' })
    .int()
    .min(1)
    .max(65535),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SHOPLITE_DB_PATH: z
    .string({ error: 'SHOPLITE_DB_PATH is required' })
    .trim()
    .min(1, { error: 'SHOPLITE_DB_PATH must not be empty' }),
  SHOPLITE_COOKIE_SECURE: z
    .enum(['true', 'false'], { error: 'SHOPLITE_COOKIE_SECURE must be "true" or "false"' })
    .default('false'),
  SHOPLITE_PAYMENT_DELAY_MS: z
    .string()
    .regex(/^\d+$/, { error: 'SHOPLITE_PAYMENT_DELAY_MS must be a whole number of milliseconds' })
    .transform(Number)
    .pipe(z.number().max(MAX_PAYMENT_DELAY_MS, { error: `SHOPLITE_PAYMENT_DELAY_MS must be at most ${String(MAX_PAYMENT_DELAY_MS)}` }))
    .default(0),
  SHOPLITE_STATIC_DIR: z
    .string()
    .trim()
    .min(1, { error: 'SHOPLITE_STATIC_DIR must not be empty (unset it for API-only mode)' })
    .transform((dir) => resolve(dir))
    .optional(),
});

export interface AppConfig {
  readonly host: string;
  readonly port: number;
  readonly nodeEnv: 'development' | 'test' | 'production';
  /** Existing database file; the server never creates, migrates or seeds it. */
  readonly dbPath: string;
  /** `Secure` attribute of the session cookie (enable only behind HTTPS). */
  readonly cookieSecure: boolean;
  /** Simulated payment processing delay, set by the evaluator at startup. */
  readonly paymentDelayMs: number;
  /**
   * Absolute path of the production frontend build, or null for API-only
   * mode (§8.4). Its contents are checked at startup, not here.
   */
  readonly staticDir: string | null;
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
    dbPath: result.data.SHOPLITE_DB_PATH,
    cookieSecure: result.data.SHOPLITE_COOKIE_SECURE === 'true',
    paymentDelayMs: result.data.SHOPLITE_PAYMENT_DELAY_MS,
    staticDir: result.data.SHOPLITE_STATIC_DIR ?? null,
  };
}
