import { useId } from 'react';
import type { Order } from '../api/types.ts';
import { countryName } from '../lib/countries.ts';
import { formatDateTime } from '../lib/dates.ts';
import { formatCents } from '../lib/money.ts';
import { statusLabel } from './order-status.ts';

/**
 * An order as the API returned it (Build Specification §3.5, §4.2), shared by
 * the confirmation and order details pages. Every value comes from the order:
 * item names and prices are the purchase-time snapshot, so they are plain
 * text, never links to the current product. Nothing is computed.
 */
export function OrderDetails({ order }: { readonly order: Order }) {
  const detailsId = useId();
  const shippingId = useId();
  const { shipping } = order;

  return (
    <>
      <section aria-labelledby={detailsId}>
        <h2 id={detailsId}>Order details</h2>
        <dl className="order-facts">
          <dt>Order number</dt>
          <dd>{order.orderNumber}</dd>
          <dt>Status</dt>
          <dd>{statusLabel(order.status)}</dd>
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
    </>
  );
}
