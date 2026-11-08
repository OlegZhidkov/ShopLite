import { Link } from 'react-router';
import { useDocumentTitle } from '../lib/document-title.ts';

/**
 * Shown for any 404 on an order. A missing order and another customer's order
 * look identical (§3.5); the API's message is never shown.
 */
export function OrderNotFound() {
  useDocumentTitle('Order not found');
  return (
    <section>
      <h1>Order not found</h1>
      <p>We couldn’t find this order.</p>
      <p>
        <Link to="/orders">View your orders</Link>
      </p>
    </section>
  );
}
