const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/**
 * Formats integer cents from the API for display only, for example
 * 2499 -> "$24.99" (Build Specification §3.6.4). The client never does
 * arithmetic on money: totals always come from the API.
 */
export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents)) {
    throw new TypeError(`Amounts must be integer cents, got ${String(cents)}`);
  }
  return usd.format(cents / 100);
}
