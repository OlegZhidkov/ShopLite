import type { Category, Product } from '../domain/types.ts';
import { notFound } from '../http/http-error.ts';
import type { CategoryRepository } from '../repositories/category-repository.ts';
import type { ProductListFilter, ProductRepository } from '../repositories/product-repository.ts';

/** Public catalogue. Availability (§3.2.1) is enforced by the repository queries. */
export class CatalogService {
  readonly #products: ProductRepository;
  readonly #categories: CategoryRepository;

  constructor(products: ProductRepository, categories: CategoryRepository) {
    this.#products = products;
    this.#categories = categories;
  }

  listProducts(filter: ProductListFilter): Product[] {
    return this.#products.list(filter);
  }

  /** 404 for missing and unavailable products alike. */
  getProduct(id: number): Product {
    const product = this.#products.findActiveById(id);
    if (product === undefined) {
      throw notFound();
    }
    return product;
  }

  listCategories(): Category[] {
    return this.#categories.listActiveWithActiveProducts();
  }
}
