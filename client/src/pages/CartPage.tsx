import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useApi } from '../api/ApiContext.tsx';
import { ApiError, errorMessage, isUnauthenticated } from '../api/client.ts';
import type { Cart, CartItem } from '../api/types.ts';
import { useCartCount } from '../cart/CartCountProvider.tsx';
import { useDocumentTitle } from '../lib/document-title.ts';
import { formErrorFrom } from '../lib/form-errors.ts';
import { formatCents } from '../lib/money.ts';
import { useApiResource } from '../lib/use-api-resource.ts';

/**
 * Shopping cart (Build Specification §3.3, §3.6.4, §4.2).
 *
 * - The API's cart is the only state: every change response replaces it whole.
 * - One change at a time: while a PATCH/DELETE is pending, every change
 *   control is disabled, so an older response can never overwrite a newer cart.
 * - Every cart received also updates the header through capture(): after the
 *   page is left (same session) the header still follows the server; after a
 *   logout or new login it does not.
 */

const MISSING = 'This item is no longer in your cart.';
const NOT_REFRESHED = 'The cart could not be refreshed; the items shown may be out of date.';
const UNAVAILABLE_NOTICE = 'Some items are no longer available. Remove them to continue to checkout.';

interface PageError {
  readonly message: string;
  /** Shown when the cart on screen could not be reconciled with the server. */
  readonly refreshFailed: boolean;
}

function itemsLabel(count: number): string {
  return count === 1 ? '1 item' : `${String(count)} items`;
}

function stockMessage(item: CartItem): string | null {
  if (!item.available) {
    return null;
  }
  if (item.stock === 0) {
    return 'Out of stock';
  }
  return item.quantity > item.stock ? `Only ${String(item.stock)} in stock` : null;
}

function CartRow({
  item,
  busy,
  fieldError,
  onUpdate,
  onRemove,
}: {
  readonly item: CartItem;
  readonly busy: boolean;
  readonly fieldError: string | null;
  readonly onUpdate: (item: CartItem, value: string) => void;
  readonly onRemove: (item: CartItem) => void;
}) {
  const errorId = useId();
  const [draft, setDraft] = useState(String(item.quantity));
  const [shownQuantity, setShownQuantity] = useState(item.quantity);
  // A new quantity from the API resets the field; a failed update keeps what was typed.
  if (shownQuantity !== item.quantity) {
    setShownQuantity(item.quantity);
    setDraft(String(item.quantity));
  }

  const stock = stockMessage(item);
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    onUpdate(item, draft);
  };

  return (
    <tr>
      <th scope="row">
        {item.available ? <Link to={`/products/${String(item.productId)}`}>{item.productName}</Link> : item.productName}
        {!item.available && <p className="stock-out">No longer available</p>}
        {stock !== null && <p className="muted">{stock}</p>}
      </th>
      <td>{formatCents(item.unitPriceCents)}</td>
      <td>
        <form className="quantity-form" noValidate onSubmit={submit}>
          <input
            type="number"
            inputMode="numeric"
            aria-label={`Quantity for ${item.productName}`}
            value={draft}
            disabled={busy || !item.available}
            aria-invalid={fieldError !== null ? true : undefined}
            aria-describedby={fieldError !== null ? errorId : undefined}
            onChange={(event) => {
              setDraft(event.target.value);
            }}
          />
          <button
            type="submit"
            aria-label={`Update quantity for ${item.productName}`}
            disabled={busy || !item.available}
          >
            Update
          </button>
        </form>
        {fieldError !== null && (
          <p id={errorId} role="alert" className="error">
            {fieldError}
          </p>
        )}
      </td>
      <td>{formatCents(item.lineTotalCents)}</td>
      <td>
        <button
          type="button"
          aria-label={`Remove ${item.productName}`}
          disabled={busy}
          onClick={() => {
            onRemove(item);
          }}
        >
          Remove
        </button>
      </td>
    </tr>
  );
}

function CartView({ initial }: { readonly initial: Cart }) {
  const api = useApi();
  const cartCount = useCartCount();
  const navigate = useNavigate();
  const noticeId = useId();
  const [cart, setCart] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [pageError, setPageError] = useState<PageError | null>(null);
  const [fieldError, setFieldError] = useState<{ readonly itemId: number; readonly message: string } | null>(null);
  const [focusRequests, setFocusRequests] = useState(0);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const busyRef = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (focusRequests > 0) {
      statusRef.current?.focus();
    }
  }, [focusRequests]);

  /** Reloads the cart from the API. On failure the last known cart stays, marked as possibly out of date. */
  const refresh = async (message: string | null): Promise<void> => {
    const apply = cartCount.capture();
    try {
      const fresh = await api.getCart();
      apply(fresh);
      if (mounted.current) {
        setCart(fresh);
        setPageError(message === null ? null : { message, refreshFailed: false });
      }
    } catch (err) {
      if (mounted.current && !isUnauthenticated(err)) {
        setPageError({ message: `${message ?? ''} ${NOT_REFRESHED}`.trim(), refreshFailed: true });
      }
    }
  };

  const change = async (item: CartItem, request: () => Promise<Cart>, done: string, focus: boolean): Promise<void> => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setStatus('');
    setPageError(null);
    setFieldError(null);
    const apply = cartCount.capture();
    try {
      const next = await request();
      apply(next);
      if (mounted.current) {
        setCart(next);
        setStatus(done);
        if (focus) {
          setFocusRequests((n) => n + 1);
        }
      }
    } catch (err) {
      if (!mounted.current || isUnauthenticated(err)) {
        // A 401 redirects to login globally.
      } else if (err instanceof ApiError && err.status === 404) {
        await refresh(MISSING);
      } else {
        const formError = formErrorFrom(err, ['quantity'] as const);
        if (formError.field === 'quantity') {
          setFieldError({ itemId: item.id, message: formError.message });
        } else {
          setPageError({ message: formError.message, refreshFailed: false });
        }
      }
    } finally {
      busyRef.current = false;
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  const onUpdate = (item: CartItem, value: string): void => {
    // Sent as typed for the server to judge: empty is null.
    const quantity = value === '' ? null : Number(value);
    void change(item, () => api.updateCartItem(item.id, quantity), 'Quantity updated.', false);
  };

  const onRemove = (item: CartItem): void => {
    void change(item, () => api.removeCartItem(item.id), `Removed ${item.productName} from your cart.`, true);
  };

  const hasUnavailable = cart.items.some((item) => !item.available);

  return (
    <>
      <p ref={statusRef} role="status" tabIndex={-1} className="status">
        {status}
      </p>
      {pageError !== null && (
        <div role="alert" className="error">
          <p>{pageError.message}</p>
          {pageError.refreshFailed && (
            <button type="button" onClick={() => void refresh(null)}>
              Retry
            </button>
          )}
        </div>
      )}
      {cart.items.length === 0 ? (
        <p>
          Your cart is empty. <Link to="/">Continue shopping</Link>
        </p>
      ) : (
        <>
          {hasUnavailable && (
            <p id={noticeId} className="error">
              {UNAVAILABLE_NOTICE}
            </p>
          )}
          <table className="cart-table">
            <caption>Items in your cart</caption>
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col">Unit price</th>
                <th scope="col">Quantity</th>
                <th scope="col">Line total</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {cart.items.map((item) => (
                <CartRow
                  key={item.id}
                  item={item}
                  busy={busy}
                  fieldError={fieldError?.itemId === item.id ? fieldError.message : null}
                  onUpdate={onUpdate}
                  onRemove={onRemove}
                />
              ))}
            </tbody>
          </table>
          <div className="cart-summary">
            <p>{itemsLabel(cart.itemCount)}</p>
            <p className="price">Total: {formatCents(cart.totalCents)}</p>
            {hasUnavailable && <p className="muted">The total includes items that are no longer available.</p>}
            <button
              type="button"
              disabled={busy || hasUnavailable}
              aria-describedby={hasUnavailable ? noticeId : undefined}
              onClick={() => void navigate('/checkout')}
            >
              Proceed to checkout
            </button>
          </div>
        </>
      )}
    </>
  );
}

export function CartPage() {
  useDocumentTitle('Shopping cart');
  const api = useApi();
  const cartCount = useCartCount();
  const loaded = useApiResource('cart', async (signal) => {
    const apply = cartCount.capture();
    const cart = await api.getCart(signal);
    apply(cart);
    return cart;
  });

  let content;
  if (loaded.status === 'loading') {
    content = <p role="status">Loading your cart…</p>;
  } else if (loaded.status === 'error') {
    content = isUnauthenticated(loaded.error) ? null : (
      <div role="alert">
        <p>{errorMessage(loaded.error)}</p>
        <button type="button" onClick={loaded.reload}>
          Retry
        </button>
      </div>
    );
  } else {
    content = <CartView initial={loaded.data} />;
  }

  return (
    <section>
      <h1>Shopping cart</h1>
      {content}
    </section>
  );
}
