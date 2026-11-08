import { describe, expect, it } from 'vitest';
import { formatCents } from '../../src/lib/money.ts';

describe('formatCents', () => {
  it.each([
    [0, '$0.00'],
    [5, '$0.05'],
    [99, '$0.99'],
    [2499, '$24.99'],
    [100000, '$1,000.00'],
    [123456789, '$1,234,567.89'],
  ])('%i cents displays as %s', (cents, expected) => {
    expect(formatCents(cents)).toBe(expected);
  });

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])('rejects %d: amounts are integer cents', (value) => {
    expect(() => formatCents(value)).toThrow(TypeError);
  });
});
