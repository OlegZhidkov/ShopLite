import { useEffect, useId, useRef, useState, type RefObject, type SubmitEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useApi } from '../api/ApiContext.tsx';
import { ApiError, errorMessage, isUnauthenticated } from '../api/client.ts';
import type { Cart, CheckoutInput } from '../api/types.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import { useCartCount } from '../cart/CartCountProvider.tsx';
import { itemsLabel, UNAVAILABLE_NOTICE } from '../cart/cart-text.ts';
import { TextField } from '../forms/TextField.tsx';
import { COUNTRIES } from '../lib/countries.ts';
import { useDocumentTitle } from '../lib/document-title.ts';
import { formErrorFrom } from '../lib/form-errors.ts';
import { formatCents } from '../lib/money.ts';
import { useApiResource } from '../lib/use-api-resource.ts';

/**
 * Checkout (Build Specification §3.4, §3.6.4).
 *
 * - The form sends exactly what was typed; the server is the only validator.
 * - One submission at a time. Preventing duplicate orders is the server's job;
 *   the client only avoids sending a second request by accident.
 * - The card number lives only in this component's state: it is never
 *   stored, logged or put in a URL, and is cleared after a declined payment.
 * - A response for a session that has ended (logout, new login) changes
 *   nothing: no navigation, and no cart request for the new session.
 */

const DECLINED = 'Your payment was declined. Check the card details or use a different card.';
const IN_PROGRESS = 'A checkout for this cart is already in progress. Check your orders before trying again.';
const UNCONFIRMED = 'We couldn’t confirm whether your order was placed. Check your orders before trying again.';
const SIMULATED = 'Payment is simulated. No real card is charged.';

/** 409s about the cart's contents: the customer fixes them on the cart page. */
const CART_CONFLICTS: ReadonlySet<string> = new Set(['CART_EMPTY', 'PRODUCT_UNAVAILABLE', 'INSUFFICIENT_STOCK']);

const FIELDS = ['fullName', 'address', 'city', 'postalCode', 'country', 'cardNumber'] as const;
type Field = (typeof FIELDS)[number];

const EMPTY: CheckoutInput = { fullName: '', address: '', city: '', postalCode: '', country: '', cardNumber: '' };

interface Outcome {
  readonly message: string;
  /** The field the message belongs to (it is described by the message and gets focus). */
  readonly field: Field | null;
  /** Where the customer can go next. */
  readonly link: 'cart' | 'orders' | null;
  /** The control to focus, if any. */
  readonly focus: Field | null;
}

interface Failure {
  /** null when nothing is shown here (a 401 redirects to login globally). */
  readonly outcome: Outcome | null;
  /** The cart may have changed on the server: reload the header count. */
  readonly refreshCount: boolean;
  readonly clearCard: boolean;
}

function failureFor(err: unknown): Failure {
  const show = (message: string, link: Outcome['link'], focus: Field | null = null): Outcome => ({
    message,
    field: null,
    link,
    focus,
  });
  if (isUnauthenticated(err)) {
    return { outcome: null, refreshCount: false, clearCard: false };
  }
  if (err instanceof ApiError) {
    // No response, or a success whose body could not be read: an order may exist.
    if (err.code === 'NETWORK_ERROR' || (err.status >= 200 && err.status < 300)) {
      return { outcome: show(UNCONFIRMED, 'orders'), refreshCount: true, clearCard: false };
    }
    if (err.status === 402) {
      return { outcome: show(DECLINED, null, 'cardNumber'), refreshCount: false, clearCard: true };
    }
    if (err.status === 409 && err.code === 'CHECKOUT_IN_PROGRESS') {
      return { outcome: show(IN_PROGRESS, 'orders'), refreshCount: false, clearCard: false };
    }
    if (err.status === 409 && CART_CONFLICTS.has(err.code)) {
      return { outcome: show(err.message, 'cart'), refreshCount: true, clearCard: false };
    }
  }
  const formError = formErrorFrom(err, FIELDS);
  return {
    outcome: { message: formError.message, field: formError.field, link: null, focus: formError.field },
    refreshCount: false,
    clearCard: false,
  };
}

function OrderSummary({ cart }: { readonly cart: Cart }) {
  return (
    <div className="order-summary">
      <table className="cart-table">
        <caption>Your order</caption>
        <thead>
          <tr>
            <th scope="col">Product</th>
            <th scope="col">Quantity</th>
            <th scope="col">Line total</th>
          </tr>
        </thead>
        <tbody>
          {cart.items.map((item) => (
            <tr key={item.id}>
              <th scope="row">{item.productName}</th>
              <td>{item.quantity}</td>
              <td>{formatCents(item.lineTotalCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{itemsLabel(cart.itemCount)}</p>
      <p className="price">Total: {formatCents(cart.totalCents)}</p>
    </div>
  );
}

function CheckoutForm() {
  const api = useApi();
  const auth = useAuth();
  const cartCount = useCartCount();
  const navigate = useNavigate();
  const alertId = useId();
  const countryId = useId();
  const [values, setValues] = useState<CheckoutInput>(EMPTY);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const pendingRef = useRef(false);
  const mounted = useRef(true);
  const fullNameRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const cityRef = useRef<HTMLInputElement>(null);
  const postalCodeRef = useRef<HTMLInputElement>(null);
  const countryRef = useRef<HTMLSelectElement>(null);
  const cardNumberRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const controls: Record<Field, RefObject<HTMLInputElement | HTMLSelectElement | null>> = {
      fullName: fullNameRef,
      address: addressRef,
      city: cityRef,
      postalCode: postalCodeRef,
      country: countryRef,
      cardNumber: cardNumberRef,
    };
    if (outcome?.focus != null) {
      controls[outcome.focus].current?.focus();
    }
  }, [outcome]);

  const setField =
    (field: Field) =>
    (value: string): void => {
      setValues((current) => ({ ...current, [field]: value }));
    };

  const submit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pendingRef.current) {
      return;
    }
    pendingRef.current = true;
    setPending(true);
    setOutcome(null);

    // Everything after the response belongs to the session that submitted.
    const startedIn = auth.currentEpoch();
    const sameSession = (): boolean => auth.currentEpoch() === startedIn;
    const applyCount = cartCount.capture();
    const refreshCount = (): void => {
      // Checked before the request, so no cart request is ever sent for a newer session;
      // applyCount checks again when the response arrives.
      if (sameSession()) {
        api.getCart().then(applyCount, () => {
          // Keep the last known count (§3.6.4).
        });
      }
    };

    let navigated = false;
    try {
      const order = await api.checkout(values);
      refreshCount();
      if (mounted.current && sameSession()) {
        // REPLACE: Back must not return to a form whose cart is already checked out.
        void navigate(`/orders/${String(order.id)}/confirmation`, { replace: true });
        navigated = true;
      }
    } catch (err) {
      const failure = failureFor(err);
      if (failure.refreshCount) {
        refreshCount();
      }
      if (mounted.current && sameSession() && failure.outcome !== null) {
        setOutcome(failure.outcome);
        if (failure.clearCard) {
          setValues((current) => ({ ...current, cardNumber: '' }));
        }
      }
    }
    if (!navigated) {
      pendingRef.current = false;
      if (mounted.current) {
        setPending(false);
      }
    }
  };

  const describedBy = (field: Field): string | undefined => (outcome?.field === field ? alertId : undefined);

  return (
    <form
      className="checkout-form"
      method="post"
      noValidate
      aria-label="Shipping and payment"
      onSubmit={(event) => void submit(event)}
    >
      <p role="status" className="status">
        {pending ? 'Placing your order…' : ''}
      </p>
      {outcome !== null && (
        <div id={alertId} role="alert" className="error">
          <p>{outcome.message}</p>
          {outcome.link === 'cart' && (
            <p>
              <Link to="/cart">Back to your cart</Link>
            </p>
          )}
          {outcome.link === 'orders' && (
            <p>
              <Link to="/orders">View your orders</Link>
            </p>
          )}
        </div>
      )}
      <fieldset>
        <legend>Shipping address</legend>
        <TextField
          ref={fullNameRef}
          label="Full name"
          name="fullName"
          type="text"
          autoComplete="name"
          value={values.fullName}
          onChange={setField('fullName')}
          errorId={describedBy('fullName')}
        />
        <TextField
          ref={addressRef}
          label="Address"
          name="address"
          type="text"
          autoComplete="street-address"
          value={values.address}
          onChange={setField('address')}
          errorId={describedBy('address')}
        />
        <TextField
          ref={cityRef}
          label="City"
          name="city"
          type="text"
          autoComplete="address-level2"
          value={values.city}
          onChange={setField('city')}
          errorId={describedBy('city')}
        />
        <TextField
          ref={postalCodeRef}
          label="Postal code"
          name="postalCode"
          type="text"
          autoComplete="postal-code"
          value={values.postalCode}
          onChange={setField('postalCode')}
          errorId={describedBy('postalCode')}
        />
        <div className="field">
          <label htmlFor={countryId}>Country</label>
          <select
            ref={countryRef}
            id={countryId}
            name="country"
            autoComplete="country"
            required
            value={values.country}
            aria-invalid={describedBy('country') !== undefined ? true : undefined}
            aria-describedby={describedBy('country')}
            onChange={(event) => {
              setField('country')(event.target.value);
            }}
          >
            <option value="">Select a country</option>
            {COUNTRIES.map((country) => (
              <option key={country.code} value={country.code}>
                {country.name}
              </option>
            ))}
          </select>
        </div>
      </fieldset>
      <fieldset>
        <legend>Payment</legend>
        <p className="muted">{SIMULATED}</p>
        <TextField
          ref={cardNumberRef}
          label="Card number"
          name="cardNumber"
          type="text"
          autoComplete="off"
          inputMode="numeric"
          value={values.cardNumber}
          onChange={setField('cardNumber')}
          errorId={describedBy('cardNumber')}
        />
      </fieldset>
      <button type="submit" disabled={pending}>
        {pending ? 'Placing order…' : 'Place order'}
      </button>
    </form>
  );
}

export function CheckoutPage() {
  useDocumentTitle('Checkout');
  const api = useApi();
  const cartCount = useCartCount();
  const loaded = useApiResource('checkout-cart', async (signal) => {
    const apply = cartCount.capture();
    const cart = await api.getCart(signal);
    apply(cart);
    return cart;
  });

  let content;
  if (loaded.status === 'loading') {
    content = <p role="status">Loading your order…</p>;
  } else if (loaded.status === 'error') {
    const inProgress = loaded.error instanceof ApiError && loaded.error.code === 'CHECKOUT_IN_PROGRESS';
    content = isUnauthenticated(loaded.error) ? null : (
      <div role="alert">
        <p>{inProgress ? IN_PROGRESS : errorMessage(loaded.error)}</p>
        {inProgress && (
          <p>
            <Link to="/orders">View your orders</Link>
          </p>
        )}
        <button type="button" onClick={loaded.reload}>
          Retry
        </button>
      </div>
    );
  } else if (loaded.data.items.length === 0) {
    content = (
      <p>
        Your cart is empty. <Link to="/">Continue shopping</Link>
      </p>
    );
  } else if (loaded.data.items.some((item) => !item.available)) {
    content = (
      <>
        <p className="error">{UNAVAILABLE_NOTICE}</p>
        <p>
          <Link to="/cart">Back to your cart</Link>
        </p>
      </>
    );
  } else {
    content = (
      <div className="checkout-layout">
        <OrderSummary cart={loaded.data} />
        <CheckoutForm />
      </div>
    );
  }

  return (
    <section>
      <h1>Checkout</h1>
      {content}
    </section>
  );
}
