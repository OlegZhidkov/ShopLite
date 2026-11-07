/** Source of the current time. Injected everywhere so tests can control time. */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

/** A clock for tests: starts at a fixed instant and only moves when told to. */
export interface ControllableClock extends Clock {
  set(iso: string): void;
  advanceMs(ms: number): void;
}

export function fixedClock(iso: string): ControllableClock {
  let current = parseIsoTimestamp(iso);
  return {
    now: () => new Date(current.getTime()),
    set: (next) => {
      current = parseIsoTimestamp(next);
    },
    advanceMs: (ms) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

/** Stored timestamp format: ISO-8601 UTC with milliseconds, e.g. 2026-01-01T00:00:00.000Z. */
export function toIsoTimestamp(date: Date): string {
  return date.toISOString();
}

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function parseIsoTimestamp(iso: string): Date {
  const date = new Date(iso);
  if (!ISO_TIMESTAMP.test(iso) || Number.isNaN(date.getTime()) || date.toISOString() !== iso) {
    throw new RangeError(`Invalid ISO-8601 UTC timestamp: ${iso}`);
  }
  return date;
}
