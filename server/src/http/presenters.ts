import type { CustomerRecord, Product } from '../domain/types.ts';

/** Response objects (Build Specification §4.2). Internal fields are never returned. */

export interface CustomerResponse {
  readonly id: number;
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
}

export function presentCustomer(customer: CustomerRecord): CustomerResponse {
  return { id: customer.id, email: customer.email, firstName: customer.firstName, lastName: customer.lastName };
}

export interface ProductResponse {
  readonly id: number;
  readonly categoryId: number;
  readonly categoryName: string;
  readonly name: string;
  readonly description: string;
  readonly priceCents: number;
  readonly stock: number;
}

/** Only available products are ever presented, so the active flags are omitted. */
export function presentProduct(product: Product): ProductResponse {
  return {
    id: product.id,
    categoryId: product.categoryId,
    categoryName: product.categoryName,
    name: product.name,
    description: product.description,
    priceCents: product.priceCents,
    stock: product.stock,
  };
}
