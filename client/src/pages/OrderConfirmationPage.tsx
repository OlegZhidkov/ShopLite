import { Link, useParams } from 'react-router';
import { useApi } from '../api/ApiContext.tsx';
import { ApiError, errorMessage, isUnauthenticated } from '../api/client.ts';
import type { Order } from '../api/types.ts';
import { useDocumentTitle } from '../lib/document-title.ts';
import { useApiResource } from '../lib/use-api-resource.ts';
import { OrderDetails } from '../orders/OrderDetails.tsx';
import { OrderNotFound } from '../orders/OrderNotFound.tsx';

/**
 * Order confirmation (Build Specification §3.5, §3.6.1). Loaded from
 * GET /orders/:id, so it also works after a reload. Every value shown comes
 * from the order the API returns; nothing is computed or remembered.
 */

function OrderConfirmation({ order }: { readonly order: Order }) {
  return (
    <section className="order-view">
      <h1>Thank you for your order</h1>
      <OrderDetails order={order} />
      <p className="next-steps">
        <Link to="/orders">View your orders</Link> <Link to="/">Continue shopping</Link>
      </p>
    </section>
  );
}

function ConfirmationTitle() {
  useDocumentTitle('Order confirmation');
  return null;
}

export function OrderConfirmationPage() {
  const api = useApi();
  const { id = '' } = useParams();
  const order = useApiResource(`order:${id}`, (signal) => api.getOrder(id, signal));

  if (order.status === 'error' && order.error instanceof ApiError && order.error.status === 404) {
    return <OrderNotFound />;
  }

  let content;
  if (order.status === 'loading') {
    content = <p role="status">Loading your order…</p>;
  } else if (order.status === 'error') {
    content = isUnauthenticated(order.error) ? null : (
      <section>
        <h1>Order confirmation</h1>
        <div role="alert">
          <p>{errorMessage(order.error)}</p>
          <button type="button" onClick={order.reload}>
            Retry
          </button>
        </div>
      </section>
    );
  } else {
    content = <OrderConfirmation order={order.data} />;
  }

  return (
    <>
      <ConfirmationTitle />
      {content}
    </>
  );
}
