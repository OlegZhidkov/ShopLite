import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatDateTime } from '../../src/lib/dates.ts';

/** Order dates: shown in UTC with an explicit label, independent of the machine's time zone. */

describe('formatDateTime', () => {
  // Run in a zone far from UTC (UTC+14), so local-time formatting would show different dates and times.
  const originalTz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'Pacific/Kiritimati';
  });
  afterAll(() => {
    if (originalTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTz;
    }
  });

  it('the zone really is not UTC', () => {
    expect(new Date('2026-01-02T10:00:00.000Z').getHours()).toBe(0);
  });

  it.each([
    ['2026-01-02T10:00:00.000Z', 'January 2, 2026, 10:00 UTC'],
    ['2026-03-04T17:05:00.000Z', 'March 4, 2026, 17:05 UTC'],
    ['2026-12-31T23:59:59.999Z', 'December 31, 2026, 23:59 UTC'],
    ['2026-07-01T00:00:00.000Z', 'July 1, 2026, 00:00 UTC'],
  ])('%s is %s', (iso, text) => {
    expect(formatDateTime(iso)).toBe(text);
  });

  it('uses UTC whatever the local time zone', () => {
    // 23:30 UTC is already the next day in most time zones east of UTC.
    expect(formatDateTime('2026-05-09T23:30:00.000Z')).toBe('May 9, 2026, 23:30 UTC');
  });

  it('shows a value it cannot read as received', () => {
    expect(formatDateTime('not a date')).toBe('not a date');
  });
});
