import type { CustomerRecord } from '../domain/types.ts';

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
