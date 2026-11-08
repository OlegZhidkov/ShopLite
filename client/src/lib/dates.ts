const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * Formats an API timestamp for display, in UTC with an explicit label, for
 * example "January 2, 2026, 10:00 UTC". Built from the UTC fields rather than
 * Intl, so the text is the same in every browser, locale and time zone.
 * A value that is not a valid date is shown as received.
 */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  const month = MONTHS[date.getUTCMonth()];
  if (Number.isNaN(date.getTime()) || month === undefined) {
    return iso;
  }
  return `${month} ${String(date.getUTCDate())}, ${String(date.getUTCFullYear())}, ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
}
