import { createServer } from 'node:http';
import { createApp } from './app.ts';
import { ConfigError, loadConfig } from './config/env.ts';

const SHUTDOWN_TIMEOUT_MS = 10_000;

function formatAddress(host: string, port: number): string {
  return host.includes(':') ? `http://[${host}]:${String(port)}` : `http://${host}:${String(port)}`;
}

function main(): void {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exitCode = 1;
      return;
    }
    throw err;
  }

  const server = createServer(createApp());

  server.on('error', (err) => {
    console.error('[startup] Server failed to start:', err.message);
    process.exitCode = 1;
  });

  server.listen(config.port, config.host, () => {
    console.log(
      `[startup] ShopLite listening on ${formatAddress(config.host, config.port)} (${config.nodeEnv})`,
    );
  });

  const shutdown = (signal: NodeJS.Signals): void => {
    console.log(`[shutdown] ${signal} received, closing server`);
    const forceExit = setTimeout(() => {
      console.error('[shutdown] Timed out waiting for connections to close');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceExit.unref();
    server.close(() => {
      console.log('[shutdown] Server closed');
    });
    server.closeIdleConnections();
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main();
