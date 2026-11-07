/**
 * Server log output. Injected so tests can capture and inspect it.
 * Callers must never pass passwords, session tokens or card numbers.
 */
export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, err?: unknown): void;
}

export const consoleLogger: Logger = {
  info: (message) => {
    console.log(message);
  },
  warn: (message) => {
    console.warn(message);
  },
  error: (message, err) => {
    if (err === undefined) {
      console.error(message);
    } else {
      console.error(message, err);
    }
  },
};
