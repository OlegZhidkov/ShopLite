import { useId, useState, type SubmitEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useApi } from '../api/ApiContext.tsx';
import { ApiError, errorMessage, isUnauthenticated } from '../api/client.ts';
import type { Product } from '../api/types.ts';
import { useAuth } from '../auth/AuthProvider.tsx';
import { useCartCount } from '../cart/CartCountProvider.tsx';
import { useDocumentTitle } from '../lib/document-title.ts';
import { formErrorFrom, type FormError } from '../lib/form-errors.ts';
import { formatCents } from '../lib/money.ts';
import { loginPathFor } from '../lib/next-path.ts';
import { useApiResource } from '../lib/use-api-resource.ts';

/** Product details and Add to cart (Build Specification §3.3, §3.6.1, §3.6.4). */

const NO_LONGER_AVAILABLE = 'This product is no longer available.';

function AddToCart({ product }: { readonly product: Product }) {
  const api = useApi();
  const auth = useAuth();
  const cartCount = useCartCount();
  const navigate = useNavigate();
  const location = useLocation();
  const errorId = useId();
  const quantityId = useId();
  const [quantity, setQuantity] = useState('1');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<FormError<'quantity'> | null>(null);
  const [added, setAdded] = useState(false);

  const submit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pending) {
      return;
    }
    if (auth.status !== 'authenticated') {
      // Nothing is remembered: after login the visitor returns here and adds again.
      void navigate(loginPathFor(location));
      return;
    }
    setPending(true);
    setError(null);
    setAdded(false);
    const apply = cartCount.capture();
    try {
      // Sent as typed for the server to judge: empty is null; anything else is Number(value).
      const cart = await api.addCartItem({ productId: product.id, quantity: quantity === '' ? null : Number(quantity) });
      apply(cart);
      setAdded(true);
      setQuantity('1');
    } catch (err) {
      if (!isUnauthenticated(err)) {
        // A 401 redirects to login globally; no message is needed here.
        setError(
          err instanceof ApiError && err.status === 404
            ? { field: null, message: NO_LONGER_AVAILABLE }
            : formErrorFrom(err, ['quantity'] as const),
        );
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <form className="add-to-cart" noValidate onSubmit={(event) => void submit(event)}>
      {error !== null && (
        <p id={errorId} role="alert" className="error">
          {error.message}
        </p>
      )}
      {added && (
        <p role="status">
          Added to your cart. <Link to="/cart">View cart</Link>
        </p>
      )}
      <div className="field">
        <label htmlFor={quantityId}>Quantity</label>
        <input
          id={quantityId}
          name="quantity"
          type="number"
          inputMode="numeric"
          value={quantity}
          aria-invalid={error?.field === 'quantity' ? true : undefined}
          aria-describedby={error?.field === 'quantity' ? errorId : undefined}
          onChange={(event) => {
            setQuantity(event.target.value);
          }}
        />
      </div>
      <button type="submit" disabled={pending || auth.status === 'loading'}>
        Add to cart
      </button>
    </form>
  );
}

function ProductView({ product }: { readonly product: Product }) {
  useDocumentTitle(product.name);
  return (
    <article className="product-details">
      <h1>{product.name}</h1>
      <p className="muted">{product.categoryName}</p>
      <p>{product.description}</p>
      <p className="price">{formatCents(product.priceCents)}</p>
      <p>{product.stock === 0 ? 'Out of stock' : `In stock: ${String(product.stock)}`}</p>
      <AddToCart key={product.id} product={product} />
    </article>
  );
}

function ProductNotFound() {
  useDocumentTitle('Product not found');
  return (
    <section>
      <h1>Product not found</h1>
      <p>This product does not exist or is no longer available.</p>
      <Link to="/">Back to the catalogue</Link>
    </section>
  );
}

function ProductError({ error, retry }: { readonly error: unknown; readonly retry: () => void }) {
  useDocumentTitle('Product details');
  return (
    <section>
      <h1>Product details</h1>
      <div role="alert">
        <p>{errorMessage(error)}</p>
        <button type="button" onClick={retry}>
          Retry
        </button>
      </div>
    </section>
  );
}

export function ProductPage() {
  const api = useApi();
  const { id = '' } = useParams();
  const product = useApiResource(`product:${id}`, (signal) => api.getProduct(id, signal));

  if (product.status === 'loading') {
    return <p role="status">Loading product…</p>;
  }
  if (product.status === 'error') {
    return product.error instanceof ApiError && product.error.status === 404 ? (
      <ProductNotFound />
    ) : (
      <ProductError error={product.error} retry={product.reload} />
    );
  }
  return <ProductView product={product.data} />;
}
