import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { num, str, type Row } from '../db/row.ts';
import type { CustomerRecord } from '../domain/types.ts';

const CUSTOMER_COLUMNS = `
  id, email, email_normalized, first_name, last_name, password_hash, created_at, updated_at
`;

function toCustomer(row: Row): CustomerRecord {
  return {
    id: num(row, 'id'),
    email: str(row, 'email'),
    emailNormalized: str(row, 'email_normalized'),
    firstName: str(row, 'first_name'),
    lastName: str(row, 'last_name'),
    passwordHash: str(row, 'password_hash'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}

export interface NewCustomer {
  readonly email: string;
  readonly emailNormalized: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly passwordHash: string;
  readonly now: string;
}

export class CustomerRepository {
  readonly #findById: StatementSync;
  readonly #findByEmail: StatementSync;
  readonly #insert: StatementSync;

  constructor(db: DatabaseSync) {
    this.#findById = db.prepare(`SELECT ${CUSTOMER_COLUMNS} FROM customers WHERE id = :id`);
    this.#findByEmail = db.prepare(
      `SELECT ${CUSTOMER_COLUMNS} FROM customers WHERE email_normalized = :emailNormalized`,
    );
    this.#insert = db.prepare(`
      INSERT INTO customers (email, email_normalized, first_name, last_name, password_hash, created_at, updated_at)
      VALUES (:email, :emailNormalized, :firstName, :lastName, :passwordHash, :now, :now)
      RETURNING ${CUSTOMER_COLUMNS}
    `);
  }

  findById(id: number): CustomerRecord | undefined {
    const row = this.#findById.get({ id });
    return row === undefined ? undefined : toCustomer(row);
  }

  findByEmailNormalized(emailNormalized: string): CustomerRecord | undefined {
    const row = this.#findByEmail.get({ emailNormalized });
    return row === undefined ? undefined : toCustomer(row);
  }

  /** Inserts a customer. Throws a UNIQUE constraint error for a duplicate normalized email. */
  insert(customer: NewCustomer): CustomerRecord {
    const row = this.#insert.get({ ...customer });
    if (row === undefined) {
      throw new Error('Customer insert returned no row.');
    }
    return toCustomer(row);
  }
}
