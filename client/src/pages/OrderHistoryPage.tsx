import { Link } from 'react-router';
import { useApi } from '../api/ApiContext.tsx';
import { errorMessage, isUnauthenticated } from '../api/client.ts';
import type { OrderSummary } from '../api/types.ts';
import { itemsLabel } from '../cart/cart-text.ts';
import { formatDateTime } from '../lib/dates.ts';
import { useDocumentTitle } from '../lib/document-title.ts';
import { formatCents } from '../lib/money.ts';
import { useApiResource } from '../lib/use-api-resource.ts';
import { statusLabel } from '../orders/order-status.ts';

/**
 * Order history (Build Specification §3.5, §3.6.1), from GET /orders. Rows are
 * shown in exactly the order the API returns (newest first); the client never
 * sorts, counts or totals anything.
 */

function OrdersTable({ orders }: { readonly orders: readonly OrderSummary[] }) {
  return (
    <table className="cart-table">
      <caption>Your orders</caption>
      <thead>
        <tr>
          <th scope="col">Order number</th>
          <th scope="col">Date</th>
          <th scope="col">Status</th>
          <th scope="col">Items</th>
          <th scope="col">Total</th>
        </tr>
      </thead>
      <tbody>
        {orders.map((order) => (
          <tr key={order.id}>
            <th scope="row">
              <Link to={`/orders/${String(order.id)}`}>{order.orderNumber}</Link>
            </th>
            <td>
              <time dateTime={order.createdAt}>{formatDateTime(order.createdAt)}</time>
            </td>
            <td>{statusLabel(order.status)}</td>
            <td>{itemsLabel(order.itemCount)}</td>
            <td>{formatCents(order.totalCents)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function OrderHistoryPage() {
  useDocumentTitle('Order history');
  const api = useApi();
  const orders = useApiResource('orders', (signal) => api.listOrders(signal));

  let content;
  if (orders.status === 'loading') {
    content = <p role="status">Loading your orders…</p>;
  } else if (orders.status === 'error') {
    content = isUnauthenticated(orders.error) ? null : (
      <div role="alert">
        <p>{errorMessage(orders.error)}</p>
        <button type="button" onClick={orders.reload}>
          Retry
        </button>
      </div>
    );
  } else if (orders.data.length === 0) {
    content = (
      <p>
        You haven’t placed any orders yet. <Link to="/">Continue shopping</Link>
      </p>
    );
  } else {
    content = <OrdersTable orders={orders.data} />;
  }

  return (
    <section>
      <h1>Order history</h1>
      {content}
    </section>
  );
}
