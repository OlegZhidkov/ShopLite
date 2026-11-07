import { normalizeEmail, type CustomerRecord } from '../domain/types.ts';
import { conflict, unauthenticated } from '../http/http-error.ts';
import { toIsoTimestamp, type Clock } from '../lib/clock.ts';
import type { CustomerRepository } from '../repositories/customer-repository.ts';
import { hashPassword, verifyPassword } from '../security/password.ts';

export interface Registration {
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string;
  readonly password: string;
}

const emailTaken = () => conflict('EMAIL_ALREADY_REGISTERED', 'An account with this email address already exists.');
const invalidCredentials = () => unauthenticated('Invalid email or password.');

function isDuplicateEmail(err: unknown): boolean {
  return err instanceof Error && err.message.includes('UNIQUE constraint failed: customers.email_normalized');
}

export class AuthService {
  readonly #customers: CustomerRepository;
  readonly #clock: Clock;
  #dummyHash: Promise<string> | undefined;

  constructor(customers: CustomerRepository, clock: Clock) {
    this.#customers = customers;
    this.#clock = clock;
  }

  async register(registration: Registration): Promise<CustomerRecord> {
    const emailNormalized = normalizeEmail(registration.email);
    if (this.#customers.findByEmailNormalized(emailNormalized) !== undefined) {
      throw emailTaken();
    }
    const passwordHash = await hashPassword(registration.password);
    try {
      return this.#customers.insert({
        email: registration.email,
        emailNormalized,
        firstName: registration.firstName,
        lastName: registration.lastName,
        passwordHash,
        now: toIsoTimestamp(this.#clock.now()),
      });
    } catch (err) {
      // Another registration for the same email may have completed during the hash.
      if (isDuplicateEmail(err)) {
        throw emailTaken();
      }
      throw err;
    }
  }

  /** Same error for an unknown email and a wrong password; both run one scrypt verification. */
  async login(email: string, password: string): Promise<CustomerRecord> {
    const customer = this.#customers.findByEmailNormalized(normalizeEmail(email));
    if (customer === undefined) {
      await verifyPassword(password, await this.#dummy());
      throw invalidCredentials();
    }
    if (!(await verifyPassword(password, customer.passwordHash))) {
      throw invalidCredentials();
    }
    return customer;
  }

  #dummy(): Promise<string> {
    this.#dummyHash ??= hashPassword('shoplite-timing-equalizer');
    return this.#dummyHash;
  }
}
