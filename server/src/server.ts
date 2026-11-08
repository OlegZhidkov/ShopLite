import { createServer } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { createApp } from './app.ts';
import { ConfigError, loadConfig, type AppConfig } from './config/env.ts';
import { DatabaseOpenError, openDatabase } from './db/connection.ts';
import { checkStaticDir, StaticDirError } from './http/static-site.ts';
import { systemClock } from './lib/clock.ts';
import { consoleLogger as logger } from './lib/logger.ts';
import { SimulatedPaymentProvider } from './services/payment-provider.ts';
import { runStartupRecovery } from './startup.ts';

const SHUTDOWN_TIMEOUT_MS = 10_000;

function formatAddress(host: string, port: number): string {
  return host.includes(':') ? `http://[${host}]:${String(port)}` : `http://${host}:${String(port)}`;
}

function loadConfigOrExit(): AppConfig | undefined {
  try {
    return loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      logger.error(err.message);
      process.exitCode = 1;
      return undefined;
    }
    throw err;
  }
}

function openDatabaseOrExit(path: string): DatabaseSync | undefined {
  try {
    return openDatabase(path);
  } catch (err) {
    if (err instanceof DatabaseOpenError) {
      logger.error(`[startup] ${err.message}`);
      process.exitCode = 1;
      return undefined;
    }
    throw err;
  }
}

/** Checks the frontend build directory before anything else is opened (§8.4). */
function checkStaticDirOrExit(staticDir: string | null): boolean {
  if (staticDir === null) {
    logger.info('[startup] SHOPLITE_STATIC_DIR not set: API-only mode, no frontend is served');
    return true;
  }
  try {
    checkStaticDir(staticDir);
  } catch (err) {
    if (err instanceof StaticDirError) {
      logger.error(`[startup] ${err.message}`);
      process.exitCode = 1;
      return false;
    }
    throw err;
  }
  logger.info(`[startup] Serving the frontend from ${staticDir}`);
  return true;
}

function main(): void {
  const config = loadConfigOrExit();
  if (config === undefined) {
    return;
  }
  if (!checkStaticDirOrExit(config.staticDir)) {
    return;
  }

  // One connection for the whole process (Build Specification §7).
  const db = openDatabaseOrExit(config.dbPath);
  if (db === undefined) {
    return;
  }

  // Before listening: no checkout can be in progress yet (§3.4.3).
  runStartupRecovery(db, systemClock, logger);

  const app = createApp({
    db,
    clock: systemClock,
    logger,
    cookieSecure: config.cookieSecure,
    paymentProvider: new SimulatedPaymentProvider(config.paymentDelayMs),
    staticDir: config.staticDir,
  });
  const server = createServer(app);

  server.on('error', (err) => {
    logger.error(`[startup] Server failed to start: ${err.message}`);
    db.close();
    process.exitCode = 1;
  });

  server.listen(config.port, config.host, () => {
    logger.info(`[startup] ShopLite listening on ${formatAddress(config.host, config.port)} (${config.nodeEnv})`);
  });

  const shutdown = (signal: NodeJS.Signals): void => {
    logger.info(`[shutdown] ${signal} received, closing server`);
    const forceExit = setTimeout(() => {
      logger.error('[shutdown] Timed out waiting for connections to close');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();
    server.close(() => {
      db.close();
      logger.info('[shutdown] Server closed');
    });
    server.closeIdleConnections();
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main();
