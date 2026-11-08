/** Wording shared by the cart and checkout pages. */

export const UNAVAILABLE_NOTICE = 'Some items are no longer available. Remove them to continue to checkout.';

/** "1 item" or "N items", for a count the API computed (`Cart.itemCount`). */
export function itemsLabel(count: number): string {
  return count === 1 ? '1 item' : `${String(count)} items`;
}
