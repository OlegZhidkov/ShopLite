import { useId } from 'react';
import { Link, useParams } from 'react-router';
import { useApi } from '../api/ApiContext.tsx';
import { ApiError, errorMessage, isUnauthenticated } from '../api/client.ts';
import type { Order } from '../api/types.ts';
import { countryName } from '../lib/countries.ts';
import { formatDateTime } from '../lib/dates.ts';
import { useDocumentTitle } from '../lib/document-title.ts';
import { formatCents } from '../lib/money.ts';
import { useApiResource } from '../lib/use-api-resource.ts';

/**
 * Order confirmation (Build Specification §3.5, §3.6.1). Loaded from
 * GET /orders/:id, so it also works after a reload. Every value shown comes
 * from the order the API returns; nothing is computed or remembered.
 */

/** An unexpected status is shown as received. */
const STATUS_LABELS: Readonly<Partial<Record<string, string>>> = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  CANCELLED: 'Cancelled',
};

function OrderConfirmation({ order }: { readonly order: Order }) {
  const detailsId = useId();
  const shippingId = useId();
  const { shipping } = order;

  return (
    <section className="order-confirmation">
      <h1>Thank you for your order</h1>
      <section aria-labelledby={detailsId}>
        <h2 id={detailsId}>Order details</h2>
        <dl className="order-facts">
          <dt>Order number</dt>
          <dd>{order.orderNumber}</dd>
          <dt>Status</dt>
          <dd>{STATUS_LABELS[order.status] ?? order.status}</dd>
          <dt>Placed on</dt>
          <dd>
            <time dateTime={order.createdAt}>{formatDateTime(order.createdAt)}</time>
          </dd>
          <dt>Payment</dt>
          <dd>Card ending in {order.cardLast4}</dd>
        </dl>
        <table className="cart-table">
          <caption>Items in this order</caption>
          <thead>
            <tr>
              <th scope="col">Product</th>
              <th scope="col">Unit price</th>
              <th scope="col">Quantity</th>
              <th scope="col">Line total</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((item) => (
              <tr key={item.id}>
                <th scope="row">{item.productName}</th>
                <td>{formatCents(item.unitPriceCents)}</td>
                <td>{item.quantity}</td>
                <td>{formatCents(item.lineTotalCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="price">Total: {formatCents(order.totalCents)}</p>
      </section>
      <section aria-labelledby={shippingId}>
        <h2 id={shippingId}>Shipping address</h2>
        <address>
          <span>{shipping.fullName}</span>
          <span>{shipping.address}</span>
          <span>
            {shipping.city} {shipping.postalCode}
          </span>
          <span>{countryName(shipping.country)}</span>
        </address>
      </section>
      <p className="next-steps">
        <Link to="/orders">View your orders</Link> <Link to="/">Continue shopping</Link>
      </p>
    </section>
  );
}

function OrderNotFound() {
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
