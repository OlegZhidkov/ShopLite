const STATUS_LABELS: Readonly<Partial<Record<string, string>>> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  CANCELLED: 'Cancelled',
};

/** The label for an order status (§3.5). A status the client does not know is shown as received. */
export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}
