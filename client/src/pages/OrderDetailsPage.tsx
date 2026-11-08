import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { useApi } from '../api/ApiContext.tsx';
import { ApiError, errorMessage, isUnauthenticated } from '../api/client.ts';
import type { Order } from '../api/types.ts';
import { useDocumentTitle } from '../lib/document-title.ts';
import { useApiResource } from '../lib/use-api-resource.ts';
import { OrderDetails } from '../orders/OrderDetails.tsx';
import { OrderNotFound } from '../orders/OrderNotFound.tsx';

/**
 * Order details (Build Specification §3.5, §3.6.1), loaded from GET /orders/:id.
 * Switching to another order shows loading at once, and a late response for
 * the previous one is ignored (useApiResource).
 */

function OrderView({ order }: { readonly order: Order }) {
  useDocumentTitle(`Order ${order.orderNumber}`);
  return (
    <section className="order-view">
      <h1>Order {order.orderNumber}</h1>
      <OrderDetails order={order} />
      <p className="next-steps">
        <Link to="/orders">Back to your orders</Link>
      </p>
    </section>
  );
}

function Pending({ children }: { readonly children: ReactNode }) {
  useDocumentTitle('Order details');
  return (
    <section>
      <h1>Order details</h1>
      {children}
    </section>
  );
}

export function OrderDetailsPage() {
  const api = useApi();
  const { id = '' } = useParams();
  const order = useApiResource(`order:${id}`, (signal) => api.getOrder(id, signal));

  if (order.status === 'loading') {
    return (
      <Pending>
        <p role="status">Loading your order…</p>
      </Pending>
    );
  }
  if (order.status === 'error') {
    if (order.error instanceof ApiError && order.error.status === 404) {
      return <OrderNotFound />;
    }
    return (
      <Pending>
        {isUnauthenticated(order.error) ? null : (
          <div role="alert">
            <p>{errorMessage(order.error)}</p>
            <button type="button" onClick={order.reload}>
              Retry
            </button>
          </div>
        )}
      </Pending>
    );
  }
  return <OrderView order={order.data} />;
}
