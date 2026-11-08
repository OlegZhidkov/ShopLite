import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useApi } from '../api/ApiContext.tsx';
import { ApiError, errorMessage } from '../api/client.ts';
import type { Category, Product } from '../api/types.ts';
import { useDocumentTitle } from '../lib/document-title.ts';
import { formatCents } from '../lib/money.ts';
import { useApiResource } from '../lib/use-api-resource.ts';

/**
 * Product catalogue (Build Specification §3.2, §3.6.1). The URL query is the
 * only source of the search: the form only writes it, the list only reads it.
 */

function ProductCard({ product }: { readonly product: Product }) {
  return (
    <li>
      <article className="product-card" aria-labelledby={`product-${String(product.id)}`}>
        <h2 id={`product-${String(product.id)}`}>
          <Link to={`/products/${String(product.id)}`}>{product.name}</Link>
        </h2>
        <p className="muted">{product.categoryName}</p>
        <p className="price">{formatCents(product.priceCents)}</p>
        {product.stock === 0 && <p className="stock-out">Out of stock</p>}
      </article>
    </li>
  );
}

function SearchForm({
  search,
  categoryId,
  categories,
}: {
  readonly search: string;
  readonly categoryId: string;
  readonly categories: { readonly list: readonly Category[]; readonly failed: boolean };
}) {
  const navigate = useNavigate();
  // Initialised from the URL; the parent re-keys this form when the URL changes.
  const [term, setTerm] = useState(search);
  const [category, setCategory] = useState(categoryId);
  const knownCategory = categoryId === '' || categories.list.some((c) => String(c.id) === categoryId);

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const params = new URLSearchParams();
    if (term !== '') {
      params.set('search', term);
    }
    if (category !== '') {
      params.set('categoryId', category);
    }
    const qs = params.toString();
    void navigate(qs === '' ? '/' : `/?${qs}`);
  };

  return (
    <div>
      <form className="search-form" role="search" aria-label="Products" onSubmit={submit}>
        <div className="field">
          <label htmlFor="catalogue-search">Search products</label>
          <input
            id="catalogue-search"
            name="search"
            type="search"
            value={term}
            onChange={(event) => {
              setTerm(event.target.value);
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="catalogue-category">Category</label>
          <select
            id="catalogue-category"
            name="categoryId"
            value={category}
            onChange={(event) => {
              setCategory(event.target.value);
            }}
          >
            <option value="">All categories</option>
            {categories.list.map((category) => (
              <option key={category.id} value={String(category.id)}>
                {category.name}
              </option>
            ))}
            {!knownCategory && <option value={categoryId}>Unavailable category</option>}
          </select>
        </div>
        <button type="submit">Search</button>
        <Link to="/">Clear filters</Link>
      </form>
      {categories.failed && <p className="muted">Categories could not be loaded.</p>}
    </div>
  );
}

function Results({
  products,
  filtered,
}: {
  readonly products: ReturnType<typeof useApiResource<Product[]>>;
  readonly filtered: boolean;
}) {
  if (products.status === 'loading') {
    return <p role="status">Loading products…</p>;
  }
  if (products.status === 'error') {
    const validation = products.error instanceof ApiError && products.error.status === 400;
    return (
      <div role="alert">
        <p>{errorMessage(products.error)}</p>
        {!validation && (
          <button type="button" onClick={products.reload}>
            Retry
          </button>
        )}
      </div>
    );
  }
  const list = products.data;
  if (list.length === 0) {
    return <p role="status">{filtered ? 'No products match your search.' : 'No products are available.'}</p>;
  }
  return (
    <>
      <p role="status">{list.length === 1 ? '1 product' : `${String(list.length)} products`}</p>
      <ul className="product-grid" aria-label="Products">
        {list.map((product) => (
          <ProductCard key={product.id} product={product} />
        ))}
      </ul>
    </>
  );
}

export function CataloguePage() {
  useDocumentTitle('Products');
  const api = useApi();
  const [params] = useSearchParams();
  const search = params.get('search') ?? '';
  const categoryId = params.get('categoryId') ?? '';

  const products = useApiResource(`products?${new URLSearchParams({ search, categoryId }).toString()}`, (signal) =>
    api.listProducts({ search, categoryId }, signal),
  );
  const categories = useApiResource('categories', (signal) => api.listCategories(signal));

  return (
    <section>
      <h1>Products</h1>
      {/* Keyed by the URL so Back/Forward reset the fields to the URL's values. */}
      <SearchForm
        key={`${search}|${categoryId}`}
        search={search}
        categoryId={categoryId}
        categories={{
          list: categories.status === 'ready' ? categories.data : [],
          failed: categories.status === 'error',
        }}
      />
      <Results products={products} filtered={search !== '' || categoryId !== ''} />
    </section>
  );
}
